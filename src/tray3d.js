// 3B kablo tavası ağı (Dalga 3C sweeptray) — saf mantık, DOM yok. Arayüz: src/ext/sweeptray.js · Kurallar: src/rules/tray3d.js
// Belge: docs/features/sweeptray.md · Testler: tests/sweeptray*.test.js
//
// Tava parçası: çizimde `_tray` etiketli LINE / LWPOLYLINE / 2B POLYLINE / POLYLINE3D / ARC. Çizgi tava TABANININ
// eksenidir (yükseklik = taban kotu). Etiket {w, h (mm, iç ölçü), kind, name, fill (bu tava için doluluk sınırı, kesir)}.
// Ağ (buildTrayNetwork): uç / köşe noktaları tol içinde kaynaklanır; bir parçanın ucu başka parçanın içine düşerse o parça
// bölünür (T bağlantı). Düğüm türü derece ve açıdan çıkar: uç, düz ek, yatay / düşey dirsek, T, haç.
// Güzergâh (routeBetween): başlangıç ve bitiş noktası ağın en yakın parçalarına "iniş" ile bağlanır; ağ üzerinde Dijkstra
// (ikili yığın). İniş boyu: 'ortho' |Δz| + yatay uzaklık (varsayılan), 'direct' 3B uzaklık.
// Doluluk (trayFill): her ağ kenarında Σ(π·d²/4 · n) / (w · h · faydalı oran). Sınır proje girdisi (varsayılan uyarı %40,
// sınır %50 — "yaygın uygulama %40–50, doğrulanmalı"; IEC 61537 tava taşıma/deney standardıdır, doluluk sınırı vermez).
import { wcsPoint } from './ocs.js';
import { pathOfEntity } from './model3d.js';
import { collectCircuits, symbolPts, circuitKey, getAttr, symbolInfo, markHand } from './electrical.js';
import { parseCableText, parsePairs } from './cabletext.js';
import { t, tc } from './i18n.js';

export const TRAY_KEY = '_tray';
export const TRAY_KINDS = { tava: t('Delikli tava'), merdiven: t('Merdiven tava'), tel: t('Tel tava'), kanal: t('Kapalı kanal') };
export const TRAY_DEFAULT = { w: 300, h: 60, kind: 'tava', name: '', fill: null };
/** Proje ayarları (uzunluklar metre, doluluk kesir) */
export const TRAY_SETTINGS = {
  fillWarn: 0.4, fillMax: 0.5, usable: 1, reserve: 0, extra: 0, dropMode: 'ortho', maxDrop: 15, panelH: 0, loadH: 0, tolMm: 1,
};
export const FITTING_TR = { uc: tc('tava parçası', 'Uç'), duz: t('Düz ek'), 'dirsek-yatay': t('Yatay dirsek'), 'dirsek-dusey': t('Düşey dirsek'), T: t('T'), hac: t('Haç'), dugum: t('Çoklu düğüm'), kavis: t('Kavisli parça') };

const num = (v) => { if (typeof v === 'number') return v; const s = String(v ?? '').trim().replace(',', '.'); return s === '' ? NaN : Number(s); };
const r1 = (v) => Math.round(v * 10) / 10;

// ---------------------------------------------------------------- etiket ve ayarlar

/** Tava etiketini doğrular / sınırlar; geçersizse null */
export function normTray(t) {
  if (!t || typeof t !== 'object') return null;
  const w = num(t.w), h = num(t.h);
  if (!(w > 0 && w <= 5000 && h > 0 && h <= 2000)) return null;
  const o = { w, h, kind: TRAY_KINDS[t.kind] ? t.kind : 'tava', name: String(t.name ?? '').slice(0, 40) };
  const f = num(t.fill);
  o.fill = f > 0 && f <= 1 ? f : null;
  return o;
}
/** DXF XDATA dizgisi: "w=300;h=60;k=tava;n=T1;f=0.5" */
export function encodeTrayTag(t) {
  const o = normTray(t);
  if (!o) return '';
  const esc = (s) => s.replace(/[;=]/g, ' ');
  return `w=${o.w};h=${o.h};k=${o.kind}${o.name ? `;n=${esc(o.name)}` : ''}${o.fill ? `;f=${o.fill}` : ''}`;
}
export function decodeTrayTag(s) {
  if (typeof s !== 'string' || !s.includes('=')) return null;
  const m = {};
  for (const part of s.split(';')) { const i = part.indexOf('='); if (i > 0) m[part.slice(0, i).trim()] = part.slice(i + 1).trim(); }
  return normTray({ w: m.w, h: m.h, kind: m.k, name: m.n, fill: m.f });
}
/** Ayarları doğrular (eksik / geçersiz alan varsayılana döner) */
export function normSettings(s = {}) {
  const o = { ...TRAY_SETTINGS };
  const pos = (k, lo, hi) => { const v = num(s?.[k]); if (Number.isFinite(v) && v >= lo && v <= hi) o[k] = v; };
  pos('fillWarn', 0.01, 1); pos('fillMax', 0.01, 1); pos('usable', 0.05, 1); pos('reserve', 0, 100); pos('extra', 0, 1000);
  pos('maxDrop', 0, 1e4); pos('panelH', -100, 100); pos('loadH', -100, 100); pos('tolMm', 0.001, 1000);
  if (s?.dropMode === 'direct' || s?.dropMode === 'ortho') o.dropMode = s.dropMode;
  if (o.fillWarn > o.fillMax) o.fillWarn = o.fillMax;
  return o;
}
/** Belge durumu (src/ext/sweeptray.js .vcad'de saklar): {settings, sel: {anahtar: {on, od?}}, unitMm} */
export function trayStateOf(doc) {
  const s = doc?._tray3d;
  return s && typeof s === 'object' ? s : { settings: { ...TRAY_SETTINGS }, sel: {}, unitMm: 1 };
}

// ---------------------------------------------------------------- tava parçaları

/** Tava parçası olabilecek nesne türleri */
export const isTrayPathType = (e) => !!e && ['LINE', 'LWPOLYLINE', 'POLYLINE2D', 'POLYLINE3D', 'ARC'].includes(e.type);
/** Nesnenin tava etiketi (geçerliyse) */
export const trayOf = (e) => (isTrayPathType(e) ? normTray(e?.[TRAY_KEY]) : null);

/** Çizimdeki tava parçaları: [{id, uid, layer, pts, tray}] (model alanı, sıra korunur) */
export function trayEntities(doc, { segments = 32 } = {}) {
  const out = [];
  for (const id of doc?.order || []) {
    const e = doc.items.get(id)?.e;
    const t = trayOf(e);
    if (!t) continue;
    const p = pathOfEntity(e, { segments });
    if (!p || p.pts.length < 2) continue;
    const pts = p.closed ? [...p.pts, p.pts[0]] : p.pts;
    const o = { id, uid: e.uid || null, layer: e.layer || '0', pts, tray: t };
    if (p.smooth?.length) o.smooth = p.smooth;
    out.push(o);
  }
  return out;
}

// ---------------------------------------------------------------- vektör
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len3 = (a) => Math.hypot(a[0], a[1], a[2]);
const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const P3 = (p) => (Array.isArray(p) ? [+p[0] || 0, +p[1] || 0, +p[2] || 0] : [+p?.x || 0, +p?.y || 0, +p?.z || 0]);
/** p'nin [a,b] parçasındaki en yakın noktası: {t, q, d} */
function closestOnSeg(p, a, b) {
  const ab = sub(b, a), L2 = dot(ab, ab);
  const t = L2 > 0 ? Math.max(0, Math.min(1, dot(sub(p, a), ab) / L2)) : 0;
  const q = lerp(a, b, t);
  return { t, q, d: len3(sub(p, q)) };
}

// ---------------------------------------------------------------- ağ

/**
 * Tava ağı. segs: [{id, uid?, pts: [[x,y,z]…], tray, smooth?: number[]}] (trayEntities çıktısı; smooth: yay örnek iç noktaları).
 * @param {{tol?: number}} o  tol: kaynak toleransı (çizim birimi)
 * @returns {{nodes: [{p, edges: number[], kind, deg, angle, reducer}], edges: [{a, b, len, seg, segId, tray}], segs,
 *   fittings: {[tür]: sayı}, components: number, tol}}
 */
export function buildTrayNetwork(segs, { tol = 1 } = {}) {
  const T = Math.max(1e-12, +tol || 0);
  const nodes = [], grid = new Map();
  const cell = (v) => Math.floor(v / T);
  const nodeAt = (p) => {
    const cx = cell(p[0]), cy = cell(p[1]), cz = cell(p[2]);
    let best = -1, bd = Infinity;
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) {
      const L = grid.get(`${cx + i},${cy + j},${cz + k}`);
      if (!L) continue;
      for (const n of L) { const d = len3(sub(nodes[n].p, p)); if (d <= T && d < bd) { bd = d; best = n; } }
    }
    if (best >= 0) return best;
    const id = nodes.length;
    nodes.push({ p: [...p], edges: [] });
    const key = `${cx},${cy},${cz}`;
    (grid.get(key) || grid.set(key, []).get(key)).push(id);
    return id;
  };
  // ham parçalar
  // yay örneklemesinin iç noktaları (smooth) düğümde işaretlenir: dirsek sayılmaz; her kesintisiz yay aralığı bir 'kavis'
  const raw = [], smoothNodes = new Set();
  let arcSpans = 0;
  segs.forEach((s, si) => {
    const pts = s.pts.map(P3);
    const sm = new Set(Array.isArray(s.smooth) ? s.smooth : []);
    const ids = pts.map((p) => nodeAt(p));
    // yay örnek noktasındaki kiriş dönüş açısı (°): yay ucundaki kiriş gerçek teğetten bunun yarısı kadar sapar
    const stepAt = (i) => {
      if (!sm.has(i) || i <= 0 || i >= pts.length - 1) return 0;
      const u = sub(pts[i], pts[i - 1]), w = sub(pts[i + 1], pts[i]), lu = len3(u), lw = len3(w);
      return lu > 0 && lw > 0 ? Math.acos(Math.max(-1, Math.min(1, dot(u, w) / (lu * lw)))) * 180 / Math.PI : 0;
    };
    for (let i = 1; i < pts.length; i++) {
      const a = ids[i - 1], b = ids[i];
      if (a !== b) raw.push({ a, b, seg: si, dev: Math.max(stepAt(i - 1), stepAt(i)) / 2 });
    }
    for (let i = 0; i < pts.length; i++) {
      if (!sm.has(i)) continue;
      smoothNodes.add(ids[i]);
      if (!sm.has(i - 1)) arcSpans++;
    }
  });
  // T bağlantı: parça içine düşen düğümlerde böl
  const edges = [];
  for (const r of raw) {
    const A = nodes[r.a].p, B = nodes[r.b].p;
    const lo = [Math.min(A[0], B[0]) - T, Math.min(A[1], B[1]) - T, Math.min(A[2], B[2]) - T];
    const hi = [Math.max(A[0], B[0]) + T, Math.max(A[1], B[1]) + T, Math.max(A[2], B[2]) + T];
    const cuts = [];
    for (let n = 0; n < nodes.length; n++) {
      if (n === r.a || n === r.b) continue;
      const p = nodes[n].p;
      if (p[0] < lo[0] || p[0] > hi[0] || p[1] < lo[1] || p[1] > hi[1] || p[2] < lo[2] || p[2] > hi[2]) continue;
      const c = closestOnSeg(p, A, B);
      if (c.d <= T && c.t > 0 && c.t < 1) cuts.push({ n, t: c.t });
    }
    cuts.sort((x, y) => x.t - y.t || x.n - y.n);
    const chain = [r.a, ...cuts.map((c) => c.n), r.b];
    for (let i = 1; i < chain.length; i++) {
      const a = chain[i - 1], b = chain[i];
      if (a === b) continue;
      const s = segs[r.seg];
      const ed = { a, b, len: len3(sub(nodes[b].p, nodes[a].p)), seg: r.seg, segId: s.id, tray: s.tray };
      if (r.dev > 0) ed.dev = r.dev;
      edges.push(ed);
    }
  }
  edges.forEach((e, i) => { nodes[e.a].edges.push(i); nodes[e.b].edges.push(i); });
  // bağlantı parçaları (fitting) sınıflandırması
  const fittings = {};
  for (const [i, n] of nodes.entries()) {
    const deg = n.edges.length;
    n.deg = deg; n.angle = 0; n.reducer = false;
    if (!deg) { n.kind = null; continue; }
    const dirs = n.edges.map((k) => { const e = edges[k], o = e.a === i ? e.b : e.a; const v = sub(nodes[o].p, n.p), l = len3(v) || 1; return [v[0] / l, v[1] / l, v[2] / l]; });
    const ws = new Set(n.edges.map((k) => `${edges[k].tray.w}x${edges[k].tray.h}`));
    n.reducer = ws.size > 1;
    if (deg === 1) n.kind = 'uc';
    else if (deg === 2) {
      const turn = Math.acos(Math.max(-1, Math.min(1, -dot(dirs[0], dirs[1])))) * 180 / Math.PI;
      n.angle = turn;
      if (smoothNodes.has(i) && edges[n.edges[0]].seg === edges[n.edges[1]].seg) { n.kind = 'egri'; continue; } // yay içi
      // yaya teğet geçiş: kiriş sapması (dev) toleransa eklenir
      if (turn < 1 + (edges[n.edges[0]].dev || 0) + (edges[n.edges[1]].dev || 0)) n.kind = 'duz';
      else n.kind = Math.abs(dirs[0][2]) > 0.1 || Math.abs(dirs[1][2]) > 0.1 ? 'dirsek-dusey' : 'dirsek-yatay';
    } else n.kind = deg === 3 ? 'T' : deg === 4 ? 'hac' : 'dugum';
    fittings[n.kind] = (fittings[n.kind] || 0) + 1;
  }
  if (arcSpans) fittings.kavis = arcSpans;
  // bileşenler (birleşim-bul)
  const par = nodes.map((_, i) => i);
  const find = (x) => { while (par[x] !== x) { par[x] = par[par[x]]; x = par[x]; } return x; };
  for (const e of edges) { const a = find(e.a), b = find(e.b); if (a !== b) par[a] = b; }
  const roots = new Set();
  nodes.forEach((n, i) => { if (n.deg) roots.add(find(i)); });
  return { nodes, edges, segs, fittings, components: roots.size, tol: T };
}

/** Ağ özeti: toplam boy, parça / düğüm / bağlantı parçası sayıları */
export function networkSummary(net) {
  const total = net.edges.reduce((s, e) => s + e.len, 0);
  return { segments: net.segs.length, edges: net.edges.length, nodes: net.nodes.filter((n) => n.deg).length, total, fittings: { ...net.fittings }, components: net.components, reducers: net.nodes.filter((n) => n.reducer).length };
}

// ---------------------------------------------------------------- güzergâh

/** İniş boyu: 'ortho' |Δz| + yatay uzaklık · 'direct' 3B uzaklık */
export function dropLength(p, q, mode = 'ortho') {
  const dx = p[0] - q[0], dy = p[1] - q[1], dz = p[2] - q[2];
  return mode === 'direct' ? Math.hypot(dx, dy, dz) : Math.abs(dz) + Math.hypot(dx, dy);
}

/**
 * Noktanın ağa bağlanma adayları: kablo EN YAKIN tavaya iner (en kısa iniş; tol içinde eşit olanlar da aday — ör. iki
 * kenarın ortak düğümü). Daha uzak bir tavaya inip ağ dışından kestirme yapılmaz. maxDrop üstü elenir; en çok k aday.
 */
export function attachCandidates(net, p, { mode = 'ortho', maxDrop = Infinity, k = 4 } = {}) {
  const P = P3(p), out = [];
  net.edges.forEach((e, i) => {
    const c = closestOnSeg(P, net.nodes[e.a].p, net.nodes[e.b].p);
    out.push({ edge: i, t: c.t, q: c.q, drop: dropLength(P, c.q, mode) });
  });
  out.sort((a, b) => a.drop - b.drop || a.edge - b.edge);
  if (!out.length || out[0].drop > maxDrop + 1e-9) return [];
  const lim = out[0].drop + (net.tol || 1e-9);
  return out.filter((c) => c.drop <= lim).slice(0, Math.max(1, k));
}

/** İkili yığın (en küçük maliyet önce; eşitlikte küçük düğüm no — belirlenimli) */
class Heap {
  constructor() { this.a = []; }
  get size() { return this.a.length; }
  push(c, v) {
    const a = this.a; a.push([c, v]);
    let i = a.length - 1;
    while (i > 0) { const p = (i - 1) >> 1; if (Heap.lt(a[i], a[p])) { [a[i], a[p]] = [a[p], a[i]]; i = p; } else break; }
  }
  pop() {
    const a = this.a, top = a[0], last = a.pop();
    if (a.length) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < a.length && Heap.lt(a[l], a[m])) m = l;
        if (r < a.length && Heap.lt(a[r], a[m])) m = r;
        if (m === i) break;
        [a[i], a[m]] = [a[m], a[i]]; i = m;
      }
    }
    return top;
  }
  static lt(x, y) { return x[0] < y[0] || (x[0] === y[0] && x[1] < y[1]); }
}

/**
 * İki nokta arası tava güzergâhı (Dijkstra). Uç noktalar attachCandidates ile ağa iner.
 * @returns {{ok: boolean, reason?: string, length, trayLength, dropA, dropB, pieces: [{edge, t0, t1, len}], points: number[][]}}
 */
export function routeBetween(net, pA, pB, { mode = 'ortho', maxDrop = Infinity, k = 4 } = {}) {
  const A = P3(pA), B = P3(pB);
  if (!net.edges.length) return { ok: false, reason: t('Tava ağı boş') };
  const ca = attachCandidates(net, A, { mode, maxDrop, k }), cb = attachCandidates(net, B, { mode, maxDrop, k });
  if (!ca.length) return { ok: false, reason: t('Başlangıç noktası tava ağına en çok iniş boyundan uzak') };
  if (!cb.length) return { ok: false, reason: t('Bitiş noktası tava ağına en çok iniş boyundan uzak') };
  const N = net.nodes.length, S = N, Tn = N + 1;
  const dist = new Float64Array(N + 2).fill(Infinity), prev = new Array(N + 2).fill(null), done = new Uint8Array(N + 2);
  const H = new Heap();
  const relax = (v, c, from) => { if (c < dist[v] - 1e-12 || (Math.abs(c - dist[v]) <= 1e-12 && prev[v] && from.u < prev[v].u)) { dist[v] = c; prev[v] = from; H.push(c, v); } };
  dist[S] = 0;
  // kaynak bağları
  for (const c of ca) {
    const e = net.edges[c.edge];
    relax(e.a, c.drop + c.t * e.len, { u: S, cand: c, toA: true });
    relax(e.b, c.drop + (1 - c.t) * e.len, { u: S, cand: c, toA: false });
    for (const d of cb) if (d.edge === c.edge) relax(Tn, c.drop + Math.abs(c.t - d.t) * e.len + d.drop, { u: S, cand: c, direct: d });
  }
  const tLinks = new Map();
  for (const d of cb) {
    const e = net.edges[d.edge];
    (tLinks.get(e.a) || tLinks.set(e.a, []).get(e.a)).push({ d, cost: d.t * e.len + d.drop, fromA: true });
    (tLinks.get(e.b) || tLinks.set(e.b, []).get(e.b)).push({ d, cost: (1 - d.t) * e.len + d.drop, fromA: false });
  }
  while (H.size) {
    const [c, v] = H.pop();
    if (done[v] || c > dist[v] + 1e-12) continue;
    done[v] = 1;
    if (v === Tn) break;
    if (v >= N) continue;
    for (const ei of net.nodes[v].edges) {
      const e = net.edges[ei], o = e.a === v ? e.b : e.a;
      if (!done[o]) relax(o, c + e.len, { u: v, edge: ei });
    }
    for (const l of tLinks.get(v) || []) relax(Tn, c + l.cost, { u: v, tl: l });
  }
  if (!Number.isFinite(dist[Tn])) return { ok: false, reason: t('Başlangıç ve bitiş tava ağının bağlantısız parçalarında') };
  // geri izleme
  const pieces = [], pts = [B];
  let v = Tn, dropA = 0, dropB = 0;
  const np = (i) => net.nodes[i].p;
  while (v !== S) {
    const f = prev[v];
    if (f.direct) {
      const d = f.direct, c = f.cand, e = net.edges[c.edge];
      dropB = d.drop; dropA = c.drop;
      pts.push(d.q, c.q);
      pieces.push({ edge: c.edge, t0: c.t, t1: d.t, len: Math.abs(c.t - d.t) * e.len });
    } else if (f.tl) {
      const { d, fromA } = f.tl, e = net.edges[d.edge];
      dropB = d.drop;
      pts.push(d.q, np(f.u));
      pieces.push({ edge: d.edge, t0: fromA ? 0 : 1, t1: d.t, len: (fromA ? d.t : 1 - d.t) * e.len });
    } else if (f.edge != null) {
      const e = net.edges[f.edge];
      pts.push(np(f.u));
      pieces.push({ edge: f.edge, t0: e.a === f.u ? 0 : 1, t1: e.a === f.u ? 1 : 0, len: e.len });
    } else {
      const c = f.cand, e = net.edges[c.edge];
      dropA = c.drop;
      pts.push(c.q);
      pieces.push({ edge: c.edge, t0: c.t, t1: f.toA ? 0 : 1, len: (f.toA ? c.t : 1 - c.t) * e.len });
    }
    v = f.u;
  }
  pts.push(A);
  pieces.reverse(); pts.reverse();
  const tolP = (net.tol || 1e-9) * 1e-6;
  for (let i = pieces.length - 1; i >= 0; i--) if (!(pieces[i].len > tolP)) pieces.splice(i, 1); // ağa düğümde inişte sıfır boylu parça
  const clean = [];
  for (const p of pts) if (!clean.length || len3(sub(p, clean[clean.length - 1])) > 1e-12) clean.push(p);
  const trayLength = pieces.reduce((s, p) => s + p.len, 0);
  return { ok: true, length: dist[Tn], trayLength, dropA, dropB, pieces, points: clean };
}

// ---------------------------------------------------------------- kablo çapı

/**
 * Kablo adı → damar sayısı ve kesit. "NYY 4x16", "NYM 3x2,5", "N2XH 4x25+16" (ek damar), "NYY 3x95/50",
 * "4x(1x240)" (paralel tek damarlı: parallel = 4, cores = 1). Ek damar birden çoksa ("3x2,5+2x1,5") extra dizidir.
 * @returns {{cores, S, extra?: number|number[], parallel: number}|null}
 */
export function parseCable(name) {
  const p = parseCableText(name);
  if (!p) { const q = parsePairs(name); return q && { cores: q.n, S: q.S, parallel: 1 }; }
  const ek = p.parts.slice(1).flatMap((x) => Array(x.n).fill(x.S));
  return { cores: p.single ? 1 : p.cores, S: p.S, parallel: p.single ? p.cores * p.n : p.n, ...(ek.length ? { extra: ek.length > 1 ? ek : ek[0] } : {}) };
}

/**
 * Kablo dış çapı TAHMİNİ (mm) — üretici verisi yoksa doluluk için kaba kabul (yukarı yuvarlar).
 * İletken d_c = 1,08·√(4S/π) (örgülü iletken boşluk payı, kabul), yalıtım t_i ≈ 0,7 + 0,1·√S mm (PVC/XLPE 0,6/1 kV
 * için yaklaşım; IEC 60502-1 yalıtım kalınlığı tablosuyla doğrulanmalı), damar demeti çevre çember katsayısı
 * k_n (1: 1; 2: 2; 3: 2,155; 4: 2,414; 5: 2,701; 6–7: 3 — eş çemberlerin en sıkı çevre çemberi geometrisi), ara dolgu
 * 0,8 mm (çok damarlı), dış kılıf t_s = max(1,8; 0,035·D + 1,0) mm (IEC 60502-1 kılıf formülü yaklaşımı, doğrulanmalı).
 * @returns {{od, estimated: true}|null}
 */
export function estimateCableOd({ cores, S, extra } = {}) {
  const n = Math.max(1, Math.round(+cores || 0)), s = +S;
  if (!(s > 0)) return null;
  const core = (q) => 1.08 * Math.sqrt((4 * q) / Math.PI) + 2 * (0.7 + 0.1 * Math.sqrt(q));
  const K = [1, 1, 2, 2.155, 2.414, 2.701, 3, 3];
  // ek (küçük) damar varsa (3x95+50): n + 1 damar, ortalama damar çapıyla
  const ek = [extra ?? []].flat().filter((q) => q > 0), m = n + ek.length;
  const dc = ek.reduce((d, q) => d + core(+q), n * core(s)) / m;
  // 7'den çok damar (kumanda kablosu): demet alanı ≈ m·dc² / 0,75 doluluk (kabul) → D = dc·√(m / 0,75)
  let D = m <= 7 ? K[m] * dc : dc * Math.sqrt(m / 0.75);
  if (m > 1) D += 1.6;
  const ts = Math.max(1.8, 0.035 * D + 1.0);
  return { od: Math.round((D + 2 * ts) * 10) / 10, estimated: true };
}

/**
 * Kablonun doluluğa giren kesit alanı (mm²) ve kullanılan çap. c: {od?, cable?, S?, cores?, n? (paralel)}
 * @returns {{area, od, estimated, count}}
 */
export function cableArea(c = {}) {
  const pc = parseCable(c.cable), p = parseCableText(c.cable);
  const nPar = Math.max(1, Math.round(+c.n || 1), p?.n || 1) * (p?.single ? p.cores : 1); // paralel sayısı adda ve alanda birlikte yazılıysa bir kez
  let od = +c.od > 0 ? +c.od : null, estimated = false;
  if (!od) {
    const est = estimateCableOd({ cores: pc?.cores ?? c.cores ?? 3, S: pc?.S ?? c.S, extra: pc?.extra });
    if (est) { od = est.od; estimated = true; }
  }
  if (!od) return { area: 0, od: null, estimated: false, count: nPar };
  let area = nPar * Math.PI * od * od / 4, count = nPar;
  for (const q of p?.sep || []) { // yanında ayrı çekilen koruma iletkeni / nötr: "3x(1x240)+1x120"
    const k = (q.n * nPar) / (p.single ? p.cores : 1), d = estimateCableOd({ cores: 1, S: q.S }).od;
    area += k * Math.PI * d * d / 4; count += k; estimated = true;
  }
  return { area, od, estimated, count };
}

// ---------------------------------------------------------------- devreler / beslemeler

/** Pano sembolünün 3B yeri (PANO özniteliği eşleşen pano kategorisi ekleme) ya da null */
export function panelPoint(doc, name) {
  for (const id of doc?.order || []) {
    const e = doc.items.get(id)?.e;
    if (e?.type === 'INSERT' && symbolInfo(e.name)?.cat === 'pano' && getAttr(e, 'PANO') === name) return P3(wcsPoint(e, e.insertionPoint));
  }
  return null;
}

export const feederKey = (name) => `besleme:${name}`;

/**
 * Güzergâhlanabilir kablolar: her devre (pano → devrenin yükleri) ve her tali pano beslemesi (üst pano → pano).
 * @param {{unitMm?: number, settings?: object}} o  panelH / loadH (m) noktalara eklenir
 * @returns {[{key, kind: 'circuit'|'feeder', panel, no, from, targets, cable, S, n, row?, pn}]}
 */
export function cableRuns(doc, project, { unitMm = 1, settings = TRAY_SETTINGS } = {}) {
  const st = normSettings(settings);
  const toU = 1000 / (+unitMm > 0 ? +unitMm : 1);
  const list = Array.isArray(project?.list) ? project.list : [];
  const out = [];
  const lift = (p, hM) => (p ? [p[0], p[1], p[2] + hM * toU] : null);
  let circuits = new Map();
  try { circuits = collectCircuits(doc).circuits; } catch { circuits = new Map(); }
  for (const pn of list) {
    if (!pn?.name) continue;
    const from = lift(panelPoint(doc, pn.name), st.panelH);
    for (const row of pn.circuits || []) {
      if (row.busway) continue; // bara kanalı tavada gitmez: atamadan önceki kablo doluluğa sayılmaz
      const key = circuitKey(pn.name, row.no);
      const c = circuits.get(key);
      const targets = (c?.ids || []).map((id) => doc.items.get(id)?.e).filter(Boolean).flatMap((e) => { const p = P3(wcsPoint(e, e.insertionPoint)), at = symbolPts(e); return at.map(([x, y]) => lift([p[0] + x - at[0][0], p[1] + y - at[0][1], p[2]], st.loadH)); });
      out.push({ key, kind: 'circuit', panel: pn.name, no: String(row.no), from, targets, cable: row.cable || '', S: +row.S || null, n: +row.n || 1, phase: row.phase, row, pn });
    }
    if (pn.parent && !pn.feeder?.busway) {
      const par = list.find((p) => p?.name === pn.parent);
      const f = pn.feeder || {};
      out.push({ key: feederKey(pn.name), kind: 'feeder', panel: pn.name, no: null, from: par ? lift(panelPoint(doc, par.name), st.panelH) : null, targets: from ? [from] : [], cable: f.cable || '', S: +f.S || null, n: +f.n || 1, pn });
    }
  }
  return out;
}

/** Çizim birimi → metre, rezerv (%) ve ek boy (m) ile; 0,1 m'ye yuvarlanır (syncPanel ile aynı) */
export function lengthToMeters(lenUnits, unitMm, { reserve = 0, extra = 0 } = {}) {
  return r1(lenUnits * (+unitMm > 0 ? +unitMm : 1) / 1000 * (1 + (+reserve || 0) / 100) + (+extra || 0));
}

/**
 * Tek kablonun güzergâhı: from → her hedef; en uzun (en uzak yük, yük sonda toplu kabulü) boy esas alınır.
 * @returns {{ok, reason?, length, route, far: number, failed: number}}
 */
export function routeRun(net, run, { mode = 'ortho', maxDrop = Infinity } = {}) {
  if (!run.from) return { ok: false, reason: run.kind === 'feeder' ? t('Üst pano sembolü çizimde yok') : t('Pano sembolü çizimde yok'), failed: 0 };
  if (!run.targets?.length) return { ok: false, reason: run.kind === 'feeder' ? t('Pano sembolü çizimde yok') : t('Devrenin çizimde yükü yok'), failed: 0 };
  // tek kaynaklı Dijkstra (panodan bir kez) → her yükün boyu; tam güzergâh yalnız en uzak yük için routeBetween ile çıkarılır
  const D = distancesFrom(net, run.from, { mode, maxDrop });
  let best = -1, bestL = -Infinity, failed = 0, reason = '';
  run.targets.forEach((t, i) => {
    const r = D.ok ? D.costTo(t) : D;
    if (!r.ok) { failed++; reason = r.reason; return; }
    if (best < 0 || r.length > bestL + 1e-9) { best = i; bestL = r.length; }
  });
  if (best < 0) return { ok: false, reason, failed };
  const route = routeBetween(net, run.from, run.targets[best], { mode, maxDrop });
  if (!route.ok) return { ok: false, reason: route.reason, failed: failed + 1 };
  return { ok: true, length: route.length, route, far: best, failed, ...(failed ? { reason } : {}) };
}

/**
 * Tek kaynaklı Dijkstra: pA'dan ağın tüm düğümlerine uzaklık. costTo(pB) routeBetween(net, pA, pB).length ile aynı toplama
 * sırasıyla hesaplanır (aynı sonuç), ama güzergâh parçalarını üretmez — çok yüklü devrede yük başına ayrı Dijkstra yerine.
 * @returns {{ok, reason?, dist?: Float64Array, costTo?: (p) => {ok, reason?, length}}}
 */
export function distancesFrom(net, pA, { mode = 'ortho', maxDrop = Infinity, k = 4 } = {}) {
  const A = P3(pA);
  if (!net.edges.length) return { ok: false, reason: t('Tava ağı boş') };
  const ca = attachCandidates(net, A, { mode, maxDrop, k });
  if (!ca.length) return { ok: false, reason: t('Başlangıç noktası tava ağına en çok iniş boyundan uzak') };
  const N = net.nodes.length;
  const dist = new Float64Array(N).fill(Infinity), done = new Uint8Array(N);
  const H = new Heap();
  const relax = (v, c) => { if (c < dist[v]) { dist[v] = c; H.push(c, v); } };
  for (const c of ca) {
    const e = net.edges[c.edge];
    relax(e.a, c.drop + c.t * e.len);
    relax(e.b, c.drop + (1 - c.t) * e.len);
  }
  while (H.size) {
    const [c, v] = H.pop();
    if (done[v] || c > dist[v] + 1e-12) continue;
    done[v] = 1;
    for (const ei of net.nodes[v].edges) {
      const e = net.edges[ei], o = e.a === v ? e.b : e.a;
      if (!done[o]) relax(o, c + e.len);
    }
  }
  const costTo = (pB) => {
    const cb = attachCandidates(net, P3(pB), { mode, maxDrop, k });
    if (!cb.length) return { ok: false, reason: t('Bitiş noktası tava ağına en çok iniş boyundan uzak') };
    let L = Infinity;
    for (const d of cb) {
      const e = net.edges[d.edge];
      L = Math.min(L, dist[e.a] + (d.t * e.len + d.drop), dist[e.b] + ((1 - d.t) * e.len + d.drop));
      for (const c of ca) if (c.edge === d.edge) L = Math.min(L, c.drop + Math.abs(c.t - d.t) * e.len + d.drop);
    }
    return Number.isFinite(L) ? { ok: true, length: L } : { ok: false, reason: t('Başlangıç ve bitiş tava ağının bağlantısız parçalarında') };
  };
  return { ok: true, dist, costTo };
}

/**
 * Listeleme için kablolar (güzergâh hesabı YOK — TAVA3B tablosu her çizimde bunu kullanır):
 * [{key, kind, panel, no, cable, oldL, run}]
 */
export function listRuns(doc, project, { unitMm = 1, settings = TRAY_SETTINGS } = {}) {
  return cableRuns(doc, project, { unitMm, settings }).map((run) => ({
    key: run.key, kind: run.kind, panel: run.panel, no: run.no, cable: run.cable, oldL: run.kind === 'feeder' ? +run.pn?.feeder?.L || 0 : +run.row?.L || 0, run,
  }));
}

/** Güzergâhı (ya da bir yükünün güzergâhı) bulunamayan kablolar: hangi tavadan geçeceği bilinmez, doluluğa girmez */
export const unroutedOf = (results) => (results || []).filter((r) => !r.ok || r.failed > 0);

/**
 * Doluluk: kenar başına kablo alanları. results: [{key, ok, route, cable: cableArea sonucu}]
 * @returns {[{edge, segId, tray, keys, area, usableArea, fill, warn, limit, unknown: string[], status: 'ok'|'warn'|'unk'|'over'}]} (unk: boyutu bilinmeyen ya da ağa bağlanamayan kablo var, fill alt sınırdır; yalnız kablo geçen kenarlar)
 */
export function trayFill(net, results, { fillWarn = TRAY_SETTINGS.fillWarn, fillMax = TRAY_SETTINGS.fillMax, usable = 1 } = {}) {
  const acc = new Map();
  const tolL = (net.tol || 1e-9) * 1e-3, eksik = unroutedOf(results).length > 0; // bağlanamayan kablo her tavadan geçebilir
  for (const r of results) {
    if (!r.ok || !r.route) continue;
    const seen = new Set();
    for (const p of r.route.pieces) {
      if (!(p.len > tolL) || seen.has(p.edge)) continue;
      seen.add(p.edge);
      const a = acc.get(p.edge) || acc.set(p.edge, { keys: [], area: 0, unknown: [] }).get(p.edge);
      a.keys.push(r.key); a.area += r.cable?.area || 0;
      if (!(r.cable?.area > 0)) a.unknown.push(r.key); // çapı da kesiti de bilinmeyen kablo 0 mm² sayılıp "uygun" vermez
    }
  }
  const out = [];
  for (const [ei, a] of [...acc.entries()].sort((x, y) => x[0] - y[0])) {
    const e = net.edges[ei];
    const usableArea = e.tray.w * e.tray.h * usable;
    const limit = e.tray.fill || fillMax, warn = Math.min(fillWarn, limit);
    const fill = usableArea > 0 ? a.area / usableArea : Infinity;
    out.push({ edge: ei, segId: e.segId, tray: e.tray, keys: a.keys, area: a.area, unknown: a.unknown, usableArea, fill, warn, limit, status: fill > limit + 1e-9 ? 'over' : a.unknown.length || eksik ? 'unk' : fill > warn + 1e-9 ? 'warn' : 'ok' });
  }
  return out;
}

/** Kenar dolulukları → tava parçası (nesne) başına en kötü değer: Map(segId → {fill, status, limit, edge, keys}) */
export function segmentFill(fills) {
  const rank = { ok: 0, warn: 1, unk: 2, over: 3 };
  const m = new Map();
  for (const f of fills) {
    const c = m.get(f.segId);
    if (!c || rank[f.status] > rank[c.status] || (rank[f.status] === rank[c.status] && f.fill > c.fill)) m.set(f.segId, { fill: f.fill, status: f.status, limit: f.limit, edge: f.edge, keys: f.keys, n: f.keys.length });
  }
  return m;
}

/**
 * Tam çözümleme (TAVA3B / TAVADOLULUK / kural paketi): ağ + seçili kabloların güzergâhı + doluluk.
 * @param {{unitMm?, settings?, sel?: {anahtar: {on, od?}}, all?: boolean}} o  all: seçime bakmadan tüm kablolar
 * @returns {{net, summary, settings, results: [{key, kind, panel, no, ok, reason?, length, Lm, oldL, route, cable, run}], fills, segFill}}
 */
export function analyzeTrays(doc, project, o = {}) {
  const unitMm = +o.unitMm > 0 ? +o.unitMm : 1;
  const settings = normSettings(o.settings);
  const toU = 1000 / unitMm;
  const segs = trayEntities(doc);
  const net = buildTrayNetwork(segs, { tol: settings.tolMm / unitMm });
  const sel = o.sel || {};
  const runs = cableRuns(doc, project, { unitMm, settings }).filter((r) => o.all || sel[r.key]?.on);
  const results = runs.map((run) => {
    const s = sel[run.key] || {};
    const cable = cableArea({ od: s.od, cable: run.cable, S: run.S, cores: run.phase === '3F' || run.kind === 'feeder' ? 5 : 3, n: run.n });
    const r = routeRun(net, run, { mode: settings.dropMode, maxDrop: settings.maxDrop > 0 ? settings.maxDrop * toU : Infinity });
    const oldL = run.kind === 'feeder' ? +run.pn?.feeder?.L || 0 : +run.row?.L || 0;
    return {
      key: run.key, kind: run.kind, panel: run.panel, no: run.no, ok: r.ok, reason: r.reason, length: r.length || 0, failed: r.failed || 0, far: r.far ?? null,
      Lm: r.ok ? lengthToMeters(r.length, unitMm, settings) : null, oldL, route: r.route || null, cable, run,
    };
  });
  const fills = trayFill(net, results, settings);
  return { net, summary: networkSummary(net), settings, unitMm, results, fills, segFill: segmentFill(fills) };
}

/**
 * Hesaplanan 3B boyları pano cetveline yazar (devre satırı L, tali pano beslemesi feeder.L). Proje DEĞİŞİR.
 * @returns {[{panel, no: string|null, from, to}]} değişiklikler (geri alma için)
 */
export function applyLengths(project, results) {
  const list = Array.isArray(project?.list) ? project.list : [];
  const changes = [];
  for (const r of results) {
    if (!r.ok || r.Lm == null || r.failed) continue; // bağlanamayan yük daha uzak olabilir: kısmi boy cetvele yazılmaz
    const pn = list.find((p) => p?.name === r.panel);
    if (!pn) continue;
    if (r.kind === 'feeder') {
      pn.feeder = pn.feeder || {};
      const from = pn.feeder.L;
      if (+from !== r.Lm) { pn.feeder.L = r.Lm; changes.push({ panel: pn.name, no: null, from, to: r.Lm }); }
    } else {
      const row = (pn.circuits || []).find((x) => String(x.no) === String(r.no));
      if (!row) continue;
      const from = row.L;
      if (+from !== r.Lm) { row.L = r.Lm; changes.push({ panel: pn.name, no: String(row.no), from, to: r.Lm }); } else if (row._ciz) markHand(row, 'L'); // boy tavadan da doğrulandı: silinen güzergâhın boyu sayılmaz
    }
  }
  return changes;
}

/** applyLengths değişikliklerini geri alır ('undo') ya da yeniden uygular ('redo'); yalnız değeri değişmemiş alanlara dokunur */
export function replayLengths(project, changes, dir) {
  const list = Array.isArray(project?.list) ? project.list : [];
  for (const c of changes) {
    const pn = list.find((p) => p?.name === c.panel);
    if (!pn) continue;
    const [cur, to] = dir === 'undo' ? [c.to, c.from] : [c.from, c.to];
    const tgt = c.no == null ? (pn.feeder = pn.feeder || {}) : (pn.circuits || []).find((x) => String(x.no) === c.no);
    if (!tgt || tgt.L !== cur) continue;
    if (to === undefined) delete tgt.L; else tgt.L = to;
  }
}
