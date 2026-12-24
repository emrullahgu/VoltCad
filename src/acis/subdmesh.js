// MESH (AcDbSubDMesh, AutoCAD 2010+ ağ nesnesi) — saf mantık, DOM yok. Ham DXF gruplarından denetim ağı okunur, nesnenin
// yumuşatma düzeyi kadar Catmull–Clark bölümlemesi uygulanır (kıvrım değerli ve sınır kenarları keskin kural alır).
// DXF başvurusu (MESH): 91 düzey · 92 köşe sayısı, 10/20/30 · 93 yüz listesi boyu, 90: [köşe sayısı, köşeler…] · 94 kenar sayısı,
// 90 çiftleri · 95 kıvrım sayısı, 140 (−1: her düzeyde keskin). Belge: docs/features/acis3d.md
const int = (v) => { const x = parseInt(v, 10); return Number.isFinite(x) ? x : 0; };
const num = (v) => { const x = parseFloat(v); return Number.isFinite(x) ? x : 0; };
/** Bölümlemeden sonra en çok yüz; düzey bu sınırı aşmayacak kadar uygulanır */
export const MAX_FACES = 200000;

/** Ham gruplar → {level, V: [[x,y,z]], F: [[…]], crease: Map('a,b' → değer)} | null */
export function readSubd(raw) {
  if (!Array.isArray(raw)) return null;
  const i0 = raw.findIndex((g) => g?.[0] === 100 && String(g[1]).trim() === 'AcDbSubDMesh');
  if (i0 < 0) return null;
  let level = 0, st = '', left = 0;
  const V = [], list = [], E = [], C = [];
  for (let k = i0 + 1; k < raw.length; k++) {
    const [c, v] = raw[k];
    if (c === 100) break;
    if (st === 'end') continue;
    if (c === 91 && !st) level = int(v);
    else if (c === 92) { st = 'v'; left = int(v); } else if (c === 93) { st = 'f'; left = int(v); }
    else if (c === 94) { st = 'e'; left = int(v) * 2; } else if (c === 95) { st = 'c'; left = int(v); if (!left) st = 'end'; }
    else if (st === 'v' && c === 10) V.push([num(v), 0, 0]);
    else if (st === 'v' && c === 20 && V.length) V.at(-1)[1] = num(v);
    else if (st === 'v' && c === 30 && V.length) V.at(-1)[2] = num(v);
    else if (c === 90 && left > 0) { if (st === 'f') list.push(int(v)); else if (st === 'e') E.push(int(v)); left--; }
    else if (st === 'c' && c === 140) { C.push(num(v)); if (!--left) st = 'end'; }
  }
  const F = [], ok = (i) => i >= 0 && i < V.length;
  for (let k = 0; k < list.length;) { const n = list[k++], f = list.slice(k, k + n); k += Math.max(0, n); if (n >= 3 && f.length === n && f.every(ok)) F.push(f); }
  if (!V.length || !F.length) return null;
  const crease = new Map();
  for (let k = 0; k * 2 + 1 < E.length; k++) if (C[k]) crease.set(key(E[k * 2], E[k * 2 + 1]), C[k] < 0 ? Infinity : C[k]);
  return { level: Math.max(0, Math.min(8, level)), V, F, crease };
}
const key = (a, b) => (a < b ? `${a},${b}` : `${b},${a}`);
const avg = (L) => { const s = [0, 0, 0]; for (const p of L) for (let k = 0; k < 3; k++) s[k] += p[k] / L.length; return s; };

/** Bir Catmull–Clark adımı */
export function subdivide({ V, F, crease }) {
  const edges = new Map(), vf = V.map(() => []), ve = V.map(() => []), fp = F.map((f) => avg(f.map((i) => V[i])));
  F.forEach((f, j) => f.forEach((a, q) => {
    const b = f[(q + 1) % f.length], k = key(a, b);
    let e = edges.get(k);
    if (!e) { e = { a, b, f: [], s: crease.get(k) || 0 }; edges.set(k, e); ve[a].push(e); ve[b].push(e); }
    e.f.push(j); vf[a].push(j);
  }));
  const out = V.map((p) => p.slice()), nc = new Map();
  const nF = V.length; F.forEach((_, j) => out.push(fp[j]));
  for (const e of edges.values()) {
    if (e.f.length !== 2) e.s = Infinity; // sınır: keskin
    const mid = avg([V[e.a], V[e.b]]);
    e.id = out.length;
    if (e.s >= 1) out.push(mid);
    else { const sm = avg([V[e.a], V[e.b], fp[e.f[0]], fp[e.f[1]]]); out.push(sm.map((v, k) => v + (mid[k] - v) * e.s)); }
    if (e.s > 1) { nc.set(key(e.a, e.id), e.s - 1); nc.set(key(e.id, e.b), e.s - 1); }
  }
  V.forEach((p, i) => {
    const es = ve[i], n = es.length;
    if (!n) return;
    const sharp = es.filter((e) => e.s > 0), w = Math.min(1, sharp.reduce((s, e) => s + Math.min(1, e.s), 0) / Math.max(1, sharp.length));
    const Q = avg(vf[i].map((j) => fp[j])), R = avg(es.map((e) => avg([V[e.a], V[e.b]])));
    const smooth = p.map((v, k) => (Q[k] + 2 * R[k] + (n - 3) * v) / n);
    if (sharp.length < 2) { out[i] = smooth; return; }
    const c = sharp.length === 2 ? p.map((v, k) => 0.75 * v + 0.125 * sharp.reduce((s, e) => s + V[e.a === i ? e.b : e.a][k], 0)) : p;
    out[i] = smooth.map((v, k) => v + (c[k] - v) * w);
  });
  const G = [];
  F.forEach((f, j) => f.forEach((a, q) => G.push([a, edges.get(key(a, f[(q + 1) % f.length])).id, nF + j, edges.get(key(f[(q + f.length - 1) % f.length], a)).id])));
  return { V: out, F: G, crease: nc };
}

/** Ham MESH → polyMeshFromRaw ile aynı biçim: {kind: 'subd', pos, tri, edges, faces, invisible, level} | null */
export function subdMeshFromRaw(raw) {
  let m = readSubd(raw);
  if (!m) return null;
  const level = m.level;
  let done = 0;
  while (done < level && m.F.reduce((s, f) => s + f.length, 0) <= MAX_FACES) { m = subdivide(m); done++; }
  const tri = [], edges = [], seen = new Set();
  for (const f of m.F) {
    for (let k = 1; k + 1 < f.length; k++) if (f[0] !== f[k] && f[k] !== f[k + 1] && f[0] !== f[k + 1]) tri.push(f[0], f[k], f[k + 1]);
    f.forEach((a, k) => { const b = f[(k + 1) % f.length], q = key(a, b); if (a !== b && !seen.has(q)) { seen.add(q); edges.push(a, b); } });
  }
  return { kind: 'subd', pos: m.V.flat(), tri, edges, faces: m.F.length, invisible: 0, level: done };
}
