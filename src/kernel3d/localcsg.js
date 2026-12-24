// Katı çekirdeği (kernel3d) — yerel kesimli boolean (yerleşik çekirdeğin hızlı yolu). Saf mantık, DOM yok.
// BSP ağacı (csg.js) her üçgeni öteki katının bütün düzlemleriyle böler: iki eğri yüzeyde (küre – küre, simit – silindir) süre ve
// parça sayısı patlar. Burada yalnız gerçekten kesişen üçgenler bölünür:
//   1. Aday çiftler sınır kutusu ağacından bulunur, üçgen–üçgen kesişim parçası çıkarılır.
//   2. Kesişen üçgen, yalnız bu parçaların geçtiği dışbükey dilimlere ayrılır (eş düzlemli çiftte öteki üçgenin kenarlarıyla).
//   3. Dilimler ışın sayımıyla iç / dış / eş yüzey sınıfına ayrılır; kesişmeyen üçgenler komşuluk boyunca tek ışınla sınıflanır.
//   4. İşleme göre seçilen parçalar csg.js'in kaynak + T-kavşak + eş düzlemli birleştirme adımlarından geçer (çağıran yapar).
// Girdi kapalı ve dışa dönük olmalıdır. Belge: docs/features/kernel3d.md · Testler: tests/uc-boyut-boole.test.js

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** Üçgen listesi: köşeler, birim normal, düzlem sabiti; sıfır alanlılar atılır */
function facesOf(m, eps) {
  const P = m.pos, T = m.tri, out = [];
  for (let i = 0; i < T.length; i += 3) {
    const v = [0, 1, 2].map((k) => { const q = T[i + k] * 3; return [P[q], P[q + 1], P[q + 2]]; });
    const c = cross(sub(v[1], v[0]), sub(v[2], v[0])), l = Math.hypot(...c);
    if (!(l > eps * eps)) continue;
    const n = [c[0] / l, c[1] / l, c[2] / l];
    out.push({ v, n, w: (dot(n, v[0]) + dot(n, v[1]) + dot(n, v[2])) / 3, id: [T[i], T[i + 1], T[i + 2]] });
  }
  return out;
}

/** Sınır kutusu ağacı (ortadan bölme); düğüm = {b, l, r} ya da {b, f: [üçgen no]} */
function tree(F) {
  const B = F.map(({ v }) => [0, 1, 2].map((k) => Math.min(v[0][k], v[1][k], v[2][k])).concat([0, 1, 2].map((k) => Math.max(v[0][k], v[1][k], v[2][k]))));
  const make = (ids) => {
    const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    for (const i of ids) for (let k = 0; k < 3; k++) { if (B[i][k] < b[k]) b[k] = B[i][k]; if (B[i][k + 3] > b[k + 3]) b[k + 3] = B[i][k + 3]; }
    if (ids.length <= 4) return { b, f: ids };
    let k = 0;
    for (let q = 1; q < 3; q++) if (b[q + 3] - b[q] > b[k + 3] - b[k]) k = q;
    ids.sort((x, y) => B[x][k] + B[x][k + 3] - B[y][k] - B[y][k + 3]);
    const h = ids.length >> 1;
    return { b, l: make(ids.slice(0, h)), r: make(ids.slice(h)) };
  };
  return { B, root: F.length ? make(F.map((_, i) => i)) : null };
}
function overlapping(T, b, eps) {
  const out = [], st = T.root ? [T.root] : [];
  const hit = (q) => q[0] <= b[3] + eps && q[3] >= b[0] - eps && q[1] <= b[4] + eps && q[4] >= b[1] - eps && q[2] <= b[5] + eps && q[5] >= b[2] - eps;
  while (st.length) {
    const n = st.pop();
    if (!hit(n.b)) continue;
    if (n.f) { for (const i of n.f) if (hit(T.B[i])) out.push(i); } else st.push(n.l, n.r);
  }
  return out;
}

// ---------------------------------------------------------------- üçgen–üçgen kesişimi
/** p–q parçasının dışbükey C (düzlem normali n, yönü n'e göre CCW) içinde kalan bölümü; yoksa null */
function clipSeg(p, q, C, n, eps) {
  let t0 = 0, t1 = 1;
  const L = Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]);
  for (let i = 0; i < C.length; i++) {
    const a = C[i], e = sub(C[(i + 1) % C.length], a), m = cross(n, e), l = Math.hypot(...m);
    if (!(l > 0)) continue;
    const dp = dot(m, sub(p, a)) / l, dq = dot(m, sub(q, a)) / l; // içeride ≥ 0
    if (dp < -eps && dq < -eps) return null;
    if (dp >= -eps && dq >= -eps) continue;
    const t = dp / (dp - dq);
    if (dp < dq) t0 = Math.max(t0, t); else t1 = Math.min(t1, t);
    if ((t1 - t0) * L < -eps) return null;
  }
  return t1 >= t0 ? [lerp(p, q, t0), lerp(p, q, t1)] : [lerp(p, q, (t0 + t1) / 2), lerp(p, q, (t0 + t1) / 2)];
}
/**
 * F üçgeninin G ile teması. null: yok · {cuts: [{m, w, p, q}], on: bool}
 * m, w: F düzlemi içindeki kesim doğrusunun (F'ye dik) düzlemi; p–q kesişim parçası; on: eş düzlemli
 */
function contact(F, G, eps) {
  const d = G.v.map((p) => { const s = dot(F.n, p) - F.w; return Math.abs(s) <= eps ? 0 : s; });
  if ((d[0] > 0 && d[1] > 0 && d[2] > 0) || (d[0] < 0 && d[1] < 0 && d[2] < 0)) return null;
  const e = F.v.map((p) => { const s = dot(G.n, p) - G.w; return Math.abs(s) <= eps ? 0 : s; });
  if ((e[0] > 0 && e[1] > 0 && e[2] > 0) || (e[0] < 0 && e[1] < 0 && e[2] < 0)) return null;
  const flat = !d[0] && !d[1] && !d[2];
  const lines = [];
  if (flat || (!e[0] && !e[1] && !e[2])) for (let k = 0; k < 3; k++) lines.push([G.v[k], G.v[(k + 1) % 3], true]);
  else {
    const pt = [];
    for (let k = 0; k < 3; k++) {
      const a = d[k], b = d[(k + 1) % 3];
      if (a === 0) pt.push(G.v[k]);
      if ((a > 0 && b < 0) || (a < 0 && b > 0)) pt.push(lerp(G.v[k], G.v[(k + 1) % 3], a / (a - b)));
    }
    if (!pt.length) return null;
    lines.push([pt[0], pt[1] || pt[0], false]);
  }
  const cuts = [];
  let touch = false;
  for (const [p, q, edge] of lines) {
    const s = clipSeg(p, q, F.v, F.n, eps);
    if (!s) continue;
    touch = true;
    if (!(Math.hypot(...sub(s[1], s[0])) > eps)) continue;
    // kesim yönü: öteki yüzün normalinin F düzlemindeki izdüşümü (kısa parçada bile doğru); eş düzlemlide kenardan
    let m = null;
    if (!edge) { const k = dot(F.n, G.n), r = [G.n[0] - k * F.n[0], G.n[1] - k * F.n[1], G.n[2] - k * F.n[2]], l = Math.hypot(...r); if (l > 1e-6) m = [r[0] / l, r[1] / l, r[2] / l]; }
    if (!m) { const r = cross(F.n, sub(q, p)), l = Math.hypot(...r); if (!(l > 0)) continue; m = [r[0] / l, r[1] / l, r[2] / l]; }
    cuts.push({ m, w: (dot(m, p) + dot(m, q)) / 2, p: s[0], q: s[1] });
  }
  if (flat && !touch) { // F bütünüyle G'nin içinde olabilir (kenar teması yok)
    const c = [0, 1, 2].map((k) => (F.v[0][k] + F.v[1][k] + F.v[2][k]) / 3);
    touch = inTri(c, G, eps);
  }
  return touch ? { cuts, on: flat } : null;
}
/** Düzlemdeki nokta üçgenin içinde (ya da eps yakınında) mi */
function inTri(p, G, eps) {
  for (let k = 0; k < 3; k++) {
    const a = G.v[k], e = sub(G.v[(k + 1) % 3], a), m = cross(G.n, e), l = Math.hypot(...m);
    if (dot(m, sub(p, a)) < -eps * l) return false;
  }
  return true;
}

/** Dışbükey çokgeni m·x = w ile böler; bir yanda kalıyorsa null */
function splitPoly(C, m, w, eps) {
  const d = C.map((p) => { const s = dot(m, p) - w; return Math.abs(s) <= eps ? 0 : s; });
  if (!d.some((v) => v > 0) || !d.some((v) => v < 0)) return null;
  const f = [], b = [];
  for (let i = 0; i < C.length; i++) {
    const j = (i + 1) % C.length;
    if (d[i] >= 0) f.push(C[i]);
    if (d[i] <= 0) b.push(C[i]);
    if ((d[i] > 0 && d[j] < 0) || (d[i] < 0 && d[j] > 0)) { const x = lerp(C[i], C[j], d[i] / (d[i] - d[j])); f.push(x); b.push(x); }
  }
  return [f, b];
}

// ---------------------------------------------------------------- iç / dış
const DIRS = Array.from({ length: 10 }, (_, i) => { const z = 0.13 + 0.71 * ((i * 0.6180339887) % 1), a = 0.7 + i * 2.39996, r = Math.sqrt(1 - z * z); return [r * Math.cos(a), r * Math.sin(a), z]; });
/** Nokta kapalı ağın içinde mi: ışın sayımı; ışın kenara / köşeye yakın geçerse başka yön, son çare sarım sayısı (katı açı) */
function insideMesh(p, F, T) {
  next: for (const d of DIRS) {
    let n = 0;
    const st = [T.root];
    while (st.length) {
      const q = st.pop(), b = q.b;
      let t0 = 0, t1 = Infinity;
      for (let k = 0; k < 3; k++) { let a = (b[k] - p[k]) / d[k], c = (b[k + 3] - p[k]) / d[k]; if (a > c) [a, c] = [c, a]; const s = 1e-9 * (Math.abs(a) + Math.abs(c)); if (a - s > t0) t0 = a - s; if (c + s < t1) t1 = c + s; }
      if (t0 > t1) continue;
      if (!q.f) { st.push(q.l, q.r); continue; }
      for (const i of q.f) {
        const { v, n: N, w } = F[i], den = dot(N, d);
        const u0 = sub(v[0], p), u1 = sub(v[1], p), u2 = sub(v[2], p);
        const a = dot(cross(u0, u1), d), c = dot(cross(u1, u2), d), e = dot(cross(u2, u0), d), s = Math.abs(a) + Math.abs(c) + Math.abs(e);
        const lo = Math.min(a, c, e), hi = Math.max(a, c, e), tol = 1e-9 * s;
        if (lo < -tol && hi > tol) continue;             // ışın doğrusu üçgenin dışından geçiyor
        const t = Math.abs(den) > 1e-12 ? (w - dot(N, p)) / den : NaN;
        if (t < 0) continue;
        if (Math.min(Math.abs(a), Math.abs(c), Math.abs(e)) <= tol || !(Math.abs(den) > 1e-9)) continue next;
        n += den > 0 ? 1 : -1;
      }
    }
    return n > 0;
  }
  let sum = 0;
  for (const { v } of F) {
    const a = sub(v[0], p), b = sub(v[1], p), c = sub(v[2], p), la = Math.hypot(...a), lb = Math.hypot(...b), lc = Math.hypot(...c);
    sum += 2 * Math.atan2(dot(a, cross(b, c)), la * lb * lc + dot(a, b) * lc + dot(b, c) * la + dot(c, a) * lb);
  }
  return sum > 2 * Math.PI;
}

/** Dilimin en büyük üçgeninin ağırlık merkezi ve genişliği (2·alan / en uzun kenar) */
function probe(C, n) {
  let best = -1, at = null, A = 0, L = 0;
  for (let i = 1; i + 1 < C.length; i++) {
    const a = dot(cross(sub(C[i], C[0]), sub(C[i + 1], C[0])), n);
    A += a;
    if (a > best) { best = a; at = [0, 1, 2].map((k) => (C[0][k] + C[i][k] + C[i + 1][k]) / 3); }
  }
  for (let i = 0; i < C.length; i++) L = Math.max(L, Math.hypot(...sub(C[(i + 1) % C.length], C[i])));
  return { at, width: L > 0 ? A / L : 0 };
}

/**
 * F'nin yüzlerini G katısına göre parçalar. Dönüş: [{v, n, k}] — k: 'in' | 'out' | 'same' | 'opp' (eş yüzey, aynı / ters yön)
 */
function classify(F, G, TG, eps) {
  const nF = F.length, TF = tree(F), out = [], touched = new Array(nF).fill(null);
  for (let i = 0; i < nF; i++) for (const j of overlapping(TG, TF.B[i], eps)) { const c = contact(F[i], G[j], eps); if (c) (touched[i] ||= []).push({ ...c, g: G[j] }); }
  // temassız yüzler: ortak kenar boyunca aynı sınıf
  const edge = new Map(), key = (a, b) => (a < b ? `${a},${b}` : `${b},${a}`);
  for (let i = 0; i < nF; i++) if (!touched[i]) for (let k = 0; k < 3; k++) { const q = key(F[i].id[k], F[i].id[(k + 1) % 3]), L = edge.get(q); if (L) L.push(i); else edge.set(q, [i]); }
  const cls = new Array(nF).fill(null);
  for (let s = 0; s < nF; s++) {
    if (touched[s] || cls[s]) continue;
    const { v, n } = F[s], k = insideMesh(probe(v, n).at, G, TG) ? 'in' : 'out', st = [s];
    cls[s] = k;
    while (st.length) { const i = st.pop(); for (let q = 0; q < 3; q++) for (const j of edge.get(key(F[i].id[q], F[i].id[(q + 1) % 3]))) if (!cls[j]) { cls[j] = k; st.push(j); } }
  }
  for (let i = 0; i < nF; i++) {
    const { v, n } = F[i];
    if (!touched[i]) { out.push({ v, n, k: cls[i] }); continue; }
    let parts = [v];
    for (const c of touched[i]) for (const { m, w, p, q } of c.cuts) {
      const nx = [];
      for (const C of parts) {
        const r = splitPoly(C, m, w, eps), s = r && clipSeg(p, q, C, n, eps);
        if (s && Math.hypot(...sub(s[1], s[0])) > eps) nx.push(...r); else nx.push(C);
      }
      parts = nx;
    }
    const on = touched[i].filter((c) => c.on);
    for (const C of parts) {
      if (C.length < 3) continue;
      const { at, width } = probe(C, n);
      if (!(width > eps)) continue; // tolerans altı şerit: kaynak kapatır
      const c = on.find((o) => inTri(at, o.g, eps));
      out.push({ v: C, n, k: c ? (dot(c.g.n, n) > 0 ? 'same' : 'opp') : insideMesh(at, G, TG) ? 'in' : 'out' });
    }
  }
  return out;
}

/**
 * İki kapalı ağın boolean parçaları (düzlemsel dışbükey çokgenler, dışa dönük): [{v: [[x,y,z]…], n}]
 * @param {'union'|'subtract'|'intersect'} kind
 */
export function localBoolean(kind, a, b, eps) {
  const FA = facesOf(a, eps), FB = facesOf(b, eps), TA = tree(FA), TB = tree(FB);
  if (!FA.length || !FB.length) return kind === 'intersect' ? [] : kind === 'subtract' || !FB.length ? FA : FB;
  const A = classify(FA, FB, TB, eps), Q = classify(FB, FA, TA, eps);
  const keepA = { union: ['out', 'same'], intersect: ['in', 'same'], subtract: ['out', 'opp'] }[kind];
  const keepB = kind === 'union' ? 'out' : 'in';
  const out = A.filter((p) => keepA.includes(p.k));
  for (const p of Q) if (p.k === keepB) out.push(kind === 'subtract' ? { v: p.v.slice().reverse(), n: p.n.map((x) => -x) } : p);
  return out;
}

// ---------------------------------------------------------------- manifold olmayan kenarların ayrılması
/**
 * İkiden çok yüzün buluştuğu kenarlarda (ör. bir çizgide değen iki gövde) her gövde kendi köşelerini alır: yüzler kenar çevresinde
 * açı sırasına dizilir, aralarında malzeme olan komşular eşlenir. Değme parçasının iki ucunda da gövdeler zaten bitişikse uç köşeler
 * ayrılamaz: kenar, her eş için ayrı bir orta köşeyle bölünür. Yönlü kenarları dengeli olmayan (açık) ağ olduğu gibi döner.
 */
export function separateSheets(m) {
  const P = m.pos, T = m.tri, nT = T.length / 3, nV = P.length / 3, E = new Map();
  for (let c = 0; c < T.length; c++) { const t = c - (c % 3), a = T[c], b = T[t + ((c + 1) % 3)], k = a * nV + b, L = E.get(k); if (L) L.push(c); else E.set(k, [c]); }
  let multi = false;
  for (const [k, L] of E) { const a = Math.floor(k / nV), b = k % nV, R = E.get(b * nV + a); if (!R || R.length !== L.length) return m; if (L.length > 1) multi = true; }
  if (!multi) return m;
  const up = Array.from({ length: nT * 3 }, (_, i) => i);
  const find = (x) => { while (up[x] !== x) { up[x] = up[up[x]]; x = up[x]; } return x; };
  const join = (x, y) => { up[find(x)] = find(y); };
  const many = []; // [a→b köşesi, eşi] — yalnız çok yüzlü kenarlar
  const V = (i) => [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]], nextC = (c) => c - (c % 3) + ((c + 1) % 3), prevC = (c) => c - (c % 3) + ((c + 2) % 3);
  for (const [k, L] of E) {
    const a = Math.floor(k / nV), b = k % nV;
    if (a > b) continue;
    const R = E.get(b * nV + a);
    const pair = (c, r) => { join(c, nextC(r)); join(nextC(c), r); };
    if (L.length === 1) { pair(L[0], R[0]); continue; }
    const o = V(a), d = sub(V(b), o), l = Math.hypot(...d), ax = d.map((v) => v / l);
    const dir = (c) => { const q = sub(V(T[prevC(c)]), o), h = dot(q, ax); return [q[0] - h * ax[0], q[1] - h * ax[1], q[2] - h * ax[2]]; };
    const free = R.map((r) => ({ r, f: dir(r) }));
    for (const c of L) { // malzeme, a→b yönlü yüzün normalinin tersindedir: ekseni eksi yönde dönünce ilk karşı yüz eştir
      const f = dir(c), g = cross(ax, f);
      let best = -1, ba = Infinity;
      free.forEach((x, i) => { if (!x) return; let t = -Math.atan2(dot(x.f, g), dot(x.f, f)); if (t < 1e-9) t += 2 * Math.PI; if (t < ba) { ba = t; best = i; } });
      pair(c, free[best].r); many.push([c, free[best].r]); free[best] = null;
    }
  }
  const id = new Map(), pos = [], tri = new Uint32Array(T.length);
  for (let c = 0; c < T.length; c++) { const r = find(c); let v = id.get(r); if (v === undefined) { v = pos.length / 3; id.set(r, v); pos.push(...V(T[c])); } tri[c] = v; }
  const seen = new Set(), cut = new Map(); // köşe → o köşeden başlayan kenarın orta köşesi
  for (const [c, r] of many) {
    const a = tri[c], b = tri[nextC(c)], k = a < b ? `${a},${b}` : `${b},${a}`;
    if (!seen.has(k)) { seen.add(k); continue; }
    cut.set(c, pos.length / 3); cut.set(r, pos.length / 3);
    for (let i = 0; i < 3; i++) pos.push((pos[a * 3 + i] + pos[b * 3 + i]) / 2);
  }
  if (!cut.size) return { pos: Float64Array.from(pos), tri };
  const out = [];
  for (let t = 0; t < tri.length; t += 3) {
    const k = [0, 1, 2].findIndex((i) => cut.has(t + i));
    if (k < 0) { out.push(tri[t], tri[t + 1], tri[t + 2]); continue; }
    const c0 = t + k, c1 = nextC(c0), c2 = nextC(c1), m = cut.get(c0), m1 = cut.get(c1), m2 = cut.get(c2);
    if (m1 === undefined) out.push(m, tri[c1], tri[c2]); else out.push(m, tri[c1], m1, m, m1, tri[c2]);
    if (m2 === undefined) out.push(m, tri[c2], tri[c0]); else out.push(m, tri[c2], m2, m, m2, tri[c0]);
  }
  return { pos: Float64Array.from(pos), tri: Uint32Array.from(out) };
}
