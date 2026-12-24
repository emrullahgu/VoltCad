// Ü3.4 — Birleştirme geometrisi (saf): JOIN spline / elips yayı / 3B polyline, PEDIT Çoklu Birleştir (tolerans ve birleştirme türü).
// Belge: docs/features/duzenleme-secenekleri.md
import { isTilted } from './ocs.js';
import { piecesOf, joinProps, elevationOf } from './modify.js';
import { curveOf, nurbsOf, insertKnot } from './curves.js';
import { pieceStart, pieceEnd, reversePieces, polyFromPieces, widePieces } from './editgeom.js';

const TAU = Math.PI * 2;
const clone = (o) => structuredClone(o);
const norm = (a) => ((a % TAU) + TAU) % TAU;
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
export const JOIN_TYPES = ['LINE', 'ARC', 'LWPOLYLINE', 'POLYLINE2D', 'POLYLINE3D', 'ELLIPSE', 'SPLINE'];

/** Açık eğrinin iki ucu [[x,y], [x,y]]; kapalı ya da uygunsuzsa null */
export function endsOf(e) {
  const P = piecesOf(e);
  if (P) return P.closed || !P.pieces.length ? null : [pieceStart(P.pieces[0]), pieceEnd(P.pieces.at(-1))];
  if (e.type === 'POLYLINE3D') { const v = e.vertices || []; return (e.flag & 1) || v.length < 2 ? null : [[v[0].x, v[0].y], [v.at(-1).x, v.at(-1).y]]; }
  const C = isTilted(e.type === 'ELLIPSE' ? e.extrusionDirection : null) ? null : curveOf(e);
  return !C || C.closed ? null : [C.ev(C.t0), C.ev(C.t1)];
}

// ---------------------------------------------------------------- homojen Bezier parçaları: [[x·w, y·w, w], …]
/** Birim çemberin [a, b] yayı → 90°'yi aşmayan rasyonel ikinci derece parçalar; f: [x, y] → düzlem */
function conicBeziers(a, b, f) {
  const n = Math.max(1, Math.ceil(Math.abs(b - a) / (Math.PI / 2) - 1e-9)), h = (b - a) / n, w = Math.cos(h / 2), out = [];
  for (let i = 0; i < n; i++) {
    const s = a + h * i, m = s + h / 2, P = f([Math.cos(s), Math.sin(s)]), M = f([Math.cos(m) / w, Math.sin(m) / w]), Q = f([Math.cos(s + h), Math.sin(s + h)]);
    out.push([[...P, 1], [M[0] * w, M[1] * w, w], [...Q, 1]]);
  }
  return out;
}
/** Nesne → sıralı Bezier parçaları (kesin geometri); nokta: [x·w, y·w, w, z·w] */
export function beziersOf(e) {
  const z = elevationOf(e), lift = (B) => B.map((b) => b.map((h) => [h[0], h[1], h[2], z * h[2]]));
  if (e.type === 'LINE') { const { startPoint: a, endPoint: b } = e; return [[[a.x, a.y, 1, a.z || 0], [b.x, b.y, 1, b.z || 0]]]; }
  const P = piecesOf(e);
  if (P) return lift(P.pieces.flatMap((pc) => (pc.k === 'L' ? [[[...pc.a, 1], [...pc.b, 1]]] : conicBeziers(pc.a0, pc.a0 + pc.sw, ([x, y]) => [pc.c[0] + pc.r * x, pc.c[1] + pc.r * y]))));
  if (e.type === 'ELLIPSE') {
    if (isTilted(e.extrusionDirection)) return null; // birleşim düz SPLINE olur: eğik elips yassılırdı
    const C = curveOf(e), c = [e.center.x, e.center.y], M = C.ev(0), N = C.ev(Math.PI / 2);
    return lift(conicBeziers(C.t0, C.t1, ([x, y]) => [c[0] + (M[0] - c[0]) * x + (N[0] - c[0]) * y, c[1] + (M[1] - c[1]) * x + (N[1] - c[1]) * y]));
  }
  const S = nurbsOf(e);
  if (!S) return null;
  const p = S.deg, u0 = S.knots[p], u1 = S.knots[S.ctrl.length];
  let H = S.ctrl.map((q, i) => [q.x * S.w[i], q.y * S.w[i], S.w[i], (q.z || 0) * S.w[i]]), U = [...S.knots];
  const uniq = [...new Set(U)].filter((u) => u >= u0 && u <= u1);
  for (const u of uniq) for (let m = U.filter((x) => x === u).length; m < p; m++) [H, U] = insertKnot(H, U, p, u);
  const out = [];
  for (let i = 0; i + 1 < uniq.length; i++) { const k = U.lastIndexOf(uniq[i]); out.push(H.slice(k - p, k + 1)); } // [u_i, u_i+1] açıklığının p + 1 noktası
  return out;
}
const lerpH = (a, b, t) => a.map((v, i) => v * (1 - t) + b[i] * t);
/** Derece yükseltme p → q (biçim aynı) */
export function elevate(H, q) {
  while (H.length - 1 < q) { const p = H.length - 1; H = [H[0], ...Array.from({ length: p }, (_, i) => lerpH(H[i + 1], H[i], (i + 1) / (p + 1))), H[p]]; }
  return H;
}
/** Uç uca Bezier parçaları → SPLINE (birleşimlerde konum sürekliliği; düğüm aralığı kiriş uzunluğu) */
export function splineOf(bez, base, closed) {
  const deg = Math.max(...bez.map((b) => b.length - 1)), ctrl = [], knots = [];
  let w = null, u = 0;
  bez.forEach((b0, i) => {
    let b = elevate(b0, deg);
    if (w != null) { const k = w / b[0][2]; b = b.map((h) => h.map((v) => v * k)); } // ağırlıklar birleşimde aynı
    w = b[deg][2];
    if (!i) { ctrl.push(b[0]); knots.push(...Array(deg + 1).fill(0)); } else knots.push(...Array(deg).fill(u));
    ctrl.push(...b.slice(1));
    let L = 0; for (let j = 0; j < deg; j++) L += Math.hypot(b[j + 1][0] / b[j + 1][2] - b[j][0] / b[j][2], b[j + 1][1] / b[j + 1][2] - b[j][1] / b[j][2]);
    u += L || 1;
  });
  knots.push(...Array(deg + 1).fill(u));
  const rational = ctrl.some((h) => Math.abs(h[2] - ctrl[0][2]) > 1e-12 * Math.abs(ctrl[0][2]));
  return { type: 'SPLINE', ...base, flag: 8 | (rational ? 4 : 0) | (closed ? 1 : 0), degree: deg, knots, controlPoints: ctrl.map((h) => ({ x: h[0] / h[2], y: h[1] / h[2], z: h[3] / h[2] })), weights: ctrl.map((h) => (rational ? h[2] / ctrl[0][2] : 1)), fitPoints: [], numberOfFitPoints: 0 };
}
const revBez = (B) => B.slice().reverse().map((b) => b.slice().reverse());

/** Ortak zincirleme: items[{a, b, v, i}] — ilk öğeden başlayarak uçları eşleşenler; join(v1, v2), rev(v) */
function chainFrom(items, eq, join, rev) {
  let c = items[0], rest = items.slice(1);
  const used = [c.i];
  for (let go = true; go && rest.length;) {
    go = false;
    for (let k = 0; k < rest.length; k++) {
      const s = rest[k];
      if (eq(c.b, s.a)) c = { a: c.a, b: s.b, v: join(c.v, s.v) };
      else if (eq(c.b, s.b)) c = { a: c.a, b: s.a, v: join(c.v, rev(s.v)) };
      else if (eq(c.a, s.b)) c = { a: s.a, b: c.b, v: join(s.v, c.v) };
      else if (eq(c.a, s.a)) c = { a: s.b, b: c.b, v: join(rev(s.v), c.v) };
      else continue;
      used.push(s.i); rest.splice(k, 1); go = true; break;
    }
  }
  return { ...c, used, closed: used.length > 1 && eq(c.a, c.b) };
}

/** Aynı elips üzerindeki yaylar → tek elips yayı (kaynaktan saat yönünün tersine; tam tur → tam elips). Aynı değilse null */
function joinEllipses(ents, tol) {
  const s = ents[0], M = s.majorAxisEndPoint, L = Math.hypot(M.x, M.y), flip = (e) => (e.extrusionDirection?.z < -0.5 ? -1 : 1);
  const arcs = [];
  if (ents.some((e) => isTilted(e.extrusionDirection))) return null;
  for (const e of ents) {
    const N = e.majorAxisEndPoint, k = N.x * M.x + N.y * M.y > 0 ? 1 : -1;
    if (Math.hypot(e.center.x - s.center.x, e.center.y - s.center.y) > tol || Math.hypot(N.x - k * M.x, N.y - k * M.y) > tol || Math.abs(e.axisRatio - s.axisRatio) * L > tol || flip(e) !== flip(s)) return null;
    const C = curveOf(e), o = k > 0 ? 0 : Math.PI;
    arcs.push([C.t0 + o, C.t1 - C.t0]);
  }
  const a0 = arcs[0][0];
  let sw = 0;
  for (const [a, w] of arcs) sw = Math.max(sw, norm(a - a0 + 1e-12) - 1e-12 + w);
  const e = clone(s); delete e.handle;
  if (sw >= TAU - 1e-9) { e.startAngle = 0; e.endAngle = TAU; } else { e.startAngle = norm(a0); e.endAngle = norm(a0 + sw); }
  return e;
}

/**
 * JOIN: içinde SPLINE, ELLIPSE ya da POLYLINE3D bulunan küme. Kaynak ilk nesnedir. Aynı elipsin yayları tek elips yayı,
 * 3B polyline ve çizgiler 3B polyline, uç uca eğriler tek SPLINE olur (yay ve elipsler rasyonel, geometri kesindir).
 * @returns {{entity, used:number[], leftover:number}|null}
 */
export function joinCurves(ents, tol = 1e-6) {
  const res = (entity, used) => ({ entity, used, leftover: ents.length - used.length });
  if (ents.every((e) => e.type === 'ELLIPSE' && !curveOf(e)?.closed)) { const e = joinEllipses(ents, tol); if (e) return res(e, ents.map((_, i) => i)); }
  const chain = (items, eq, join, rev) => { if (items[0]?.i !== 0) return null; const c = chainFrom(items, eq, join, rev); return c.used.length > 1 ? c : null; };
  if (ents.some((e) => e.type === 'POLYLINE3D')) {
    const P = (p) => ({ x: p.x, y: p.y, z: p.z || 0 }), items = [];
    ents.forEach((e, i) => {
      const v = e.type === 'LINE' ? [P(e.startPoint), P(e.endPoint)] : e.type === 'POLYLINE3D' && !(e.flag & 1) ? (e.vertices || []).map(P) : null;
      if (v?.length > 1) items.push({ i, v, a: v[0], b: v.at(-1) });
    });
    const c = chain(items, (p, q) => Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z) <= tol, (p, q) => [...p, ...q.slice(1)], (v) => v.slice().reverse());
    if (!c) return null;
    return res({ type: 'POLYLINE3D', ...joinProps(ents[0]), flag: 8 | (c.closed ? 1 : 0), vertices: c.closed ? c.v.slice(0, -1) : c.v }, c.used);
  }
  const items = [];
  ents.forEach((e, i) => { const E = endsOf(e), v = E && beziersOf(e); const at = (h) => [h[0] / h[2], h[1] / h[2], h[3] / h[2]]; if (v?.length) items.push({ i, v, a: at(v[0][0]), b: at(v.at(-1).at(-1)) }); });
  const c = chain(items, (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) <= tol, (p, q) => [...p, ...q], revBez);
  if (!c) return null;
  // birleşim noktaları tolerans içinde kaymışsa ikinci parçanın ucu birincinin ucuna oturur
  for (let i = 0; i < c.v.length; i++) { const p = c.v[(i + c.v.length - 1) % c.v.length].at(-1), h = c.v[i][0]; if (i || c.closed) { h[0] = (p[0] / p[2]) * h[2]; h[1] = (p[1] / p[2]) * h[2]; h[3] = (p[3] / p[2]) * h[2]; } }
  return res(splineOf(c.v, joinProps(ents[0]), c.closed), c.used);
}

/**
 * Birlikte seçilen nesnelerde spline, elips yayı ve 3B polyline içeren gruplar (seçim sırasından bağımsız): önce aynı elipsin
 * yayları, sonra uç uca zincirler. Dönüş: [{entity, used}]; içinde böyle nesne bulunmayan gruplar joinGroups'undur.
 */
export function joinCurveGroups(ents, tol = 1e-6) {
  const left = new Set(ents.keys()), out = [], take = (list) => {
    const r = list.length > 1 && joinCurves(list.map((i) => ents[i]), tol);
    if (!r) return false;
    const used = r.used.map((k) => list[k]);
    used.forEach((i) => left.delete(i)); out.push({ entity: r.entity, used }); return true;
  };
  const of = (re) => [...left].filter((i) => re.test(ents[i].type)), same = (a, b) => joinCurves([ents[a], ents[b]], tol)?.entity.type === 'ELLIPSE';
  for (const i of of(/^ELLIPSE$/)) if (left.has(i)) take([i, ...of(/^ELLIPSE$/).filter((j) => j !== i && same(i, j))]);
  for (const i of of(/^POLYLINE3D$/)) if (left.has(i)) take([i, ...of(/^(LINE|POLYLINE3D)$/).filter((j) => j !== i)]);
  for (const i of of(/^(SPLINE|ELLIPSE)$/)) if (left.has(i)) take([i, ...[...left].filter((j) => j !== i && ents[j].type !== 'POLYLINE3D')]);
  return out;
}

// ---------------------------------------------------------------- PEDIT Çoklu Birleştir
/** İki parçanın taşıyıcı kesişimleri: a parçasının ucundan, b parçasının başından ulaşılabilenler; uçlara en yakını */
function meet(a, b, reach) {
  const A = pieceEnd(a), B = pieceStart(b), cand = [];
  const line = (pc) => { const L = dist(pc.a, pc.b); return { p: pc.a, u: [(pc.b[0] - pc.a[0]) / L, (pc.b[1] - pc.a[1]) / L] }; };
  const LC = (l, q) => { const w = [q.c[0] - l.p[0], q.c[1] - l.p[1]], t = w[0] * l.u[0] + w[1] * l.u[1], h = Math.abs(l.u[0] * w[1] - l.u[1] * w[0]); if (h > q.r) return; const s = Math.sqrt(q.r * q.r - h * h); for (const k of [t - s, t + s]) cand.push([l.p[0] + l.u[0] * k, l.p[1] + l.u[1] * k]); };
  if (a.k === 'L' && b.k === 'L') {
    const p = line(a), q = line(b), den = p.u[0] * q.u[1] - p.u[1] * q.u[0];
    if (Math.abs(den) > 1e-9) { const t = ((q.p[0] - p.p[0]) * q.u[1] - (q.p[1] - p.p[1]) * q.u[0]) / den; cand.push([p.p[0] + p.u[0] * t, p.p[1] + p.u[1] * t]); }
  } else if (a.k === 'L') LC(line(a), b); else if (b.k === 'L') LC(line(b), a);
  else {
    const dx = b.c[0] - a.c[0], dy = b.c[1] - a.c[1], d = Math.hypot(dx, dy);
    if (d > 1e-12 && d <= a.r + b.r && d >= Math.abs(a.r - b.r)) { const m = (a.r * a.r - b.r * b.r + d * d) / (2 * d), h = Math.sqrt(Math.max(0, a.r * a.r - m * m)); for (const s of [1, -1]) cand.push([a.c[0] + (m * dx - s * h * dy) / d, a.c[1] + (m * dy + s * h * dx) / d]); }
  }
  let best = null;
  for (const X of cand) { const k = Math.max(dist(X, A), dist(X, B)); if (k <= reach && (!best || k < best.k)) best = { k, X }; }
  return best?.X || null;
}
/** Parçanın bitişini (yay kendi çemberinde) X'e taşır; doğruda ya da çember üzerinde değilse uç kaydırılır. Ters dönerse null */
function moveEnd(pc, X) {
  if (pc.k === 'L') {
    const d = [pc.b[0] - pc.a[0], pc.b[1] - pc.a[1]], n = [X[0] - pc.a[0], X[1] - pc.a[1]];
    return d[0] * n[0] + d[1] * n[1] > 0 ? { ...pc, b: X } : null;
  }
  const s = Math.sign(pc.sw), sw = norm(s * (Math.atan2(X[1] - pc.c[1], X[0] - pc.c[0]) - pc.a0));
  return sw > 1e-9 ? { ...pc, sw: s * sw } : null;
}
/**
 * PEDIT Çoklu → Birleştir: aralarındaki boşluk fuzz'ı aşmayan uçlar birleşir (en yakın çift önce). type: 'extend' uçları
 * kesişime uzatır/kırpar (kesişmiyorsa doğru uçları kaydırır), 'add' araya doğru ekler, 'both' önce uzatır, olmazsa ekler.
 * @returns {{groups:[{entity, used:number[]}], added:number}} yalnız en az iki nesnenin birleştiği ya da kapanan gruplar
 */
export function joinFuzz(ents, fuzz = 0, type = 'extend', tol = 1e-9) {
  const reach = Math.max(fuzz, 0), lim = Math.max(tol, reach);
  let paths = [];
  ents.forEach((e, i) => { const P = piecesOf(e); if (P && !P.closed && P.pieces.length) paths.push({ v: widePieces(e, P), used: [i] }); });
  const S = (q) => pieceStart(q.v[0]), E = (q) => pieceEnd(q.v.at(-1));
  /** a'nın sonu ile b'nin başını bağlar (closing: aynı yolun iki ucu, en az iki parça) → parça dizisi | null */
  const connect = (a, b, closing) => {
    const A = a.at(-1), B = b[0], p = pieceEnd(A), q = pieceStart(B), gap = dist(p, q);
    const wrap = (a2, mid, b2) => (closing ? [b2, ...a.slice(1, -1), a2, ...mid] : [...a.slice(0, -1), a2, ...mid, b2, ...b.slice(1)]);
    if (closing && a.length < 2) return null;
    if (gap <= tol) return wrap(A, [], B);
    const shift = () => { // kesişim yoksa: doğru parçasının ucu ötekinin ucuna gider
      if (A.k === 'L') { const n = moveEnd(A, q); return n && wrap(n, [], B); }
      if (B.k === 'L') { const n = moveEnd(reversePieces([B])[0], p); return n && wrap(A, [], reversePieces([n])[0]); }
      return null;
    };
    const ext = () => { const X = meet(A, B, 4 * reach), m = X && moveEnd(A, X), n = X && moveEnd(reversePieces([B])[0], X); return m && n ? wrap(m, [], reversePieces([n])[0]) : null; };
    const add = () => wrap(A, [{ k: 'L', a: p, b: q, ...(A.w || B.w ? { w: [A.w?.[1] || 0, B.w?.[0] || 0] } : {}) }], B);
    return type === 'add' ? add() : type === 'both' ? ext() || add() : ext() || shift();
  };
  const dead = new Set();
  while (paths.length > 1) {
    let best = null;
    for (let i = 0; i < paths.length; i++) for (let j = i + 1; j < paths.length; j++) {
      for (const [ra, rb] of [[0, 0], [0, 1], [1, 0], [1, 1]]) { // ra: birincinin başı bağlanır; rb: ikincinin sonu bağlanır
        const d = dist(ra ? S(paths[i]) : E(paths[i]), rb ? E(paths[j]) : S(paths[j]));
        if (d <= lim && (!best || d < best.d - 1e-12) && !dead.has(`${paths[i].used}|${paths[j].used}|${ra}${rb}`)) best = { i, j, ra, rb, d };
      }
    }
    if (!best) break;
    const { i, j, ra, rb } = best, a = paths[i], b = paths[j];
    let v = connect(ra ? reversePieces(a.v) : a.v, rb ? reversePieces(b.v) : b.v, false);
    if (!v) { dead.add(`${a.used}|${b.used}|${ra}${rb}`); continue; }
    if (ra) v = reversePieces(v); // ilk nesnenin yönü korunur
    paths = paths.filter((_, k) => k !== i && k !== j); paths.unshift({ v, used: [...a.used, ...b.used] });
  }
  const groups = [];
  for (const p of paths) {
    let closed = false;
    if (p.v.length > 1 && dist(S(p), E(p)) <= lim) { const v = connect(p.v, p.v, true); if (v) { p.v = v; closed = true; } }
    if (p.used.length > 1 || closed) groups.push({ entity: polyFromPieces(p.v, ents[Math.min(...p.used)], closed), used: p.used });
  }
  return { groups: groups.sort((a, b) => Math.min(...a.used) - Math.min(...b.used)), added: groups.reduce((n, g) => n + g.used.length - 1, 0) };
}
