// Yaylı sınır geometrisi: iki parça arasındaki tam uzaklık, binanın parsel içinde olup olmadığı ve kenar kenar yaklaşma denetimi.
// Parça: {a, b, arc: {cx, cy, r, a0, sw}|null}; yay köşelere bölünmez. Saf modül, birim metre. Belge: docs/features/harita-vaziyet.md
import { arcGeom } from '../offset2d.js';
import { loopArea, loopSelfIntersects, regionWinding, reverseLoop, subtractAll, unionAll } from '../region.js';

/** m: bu kadarlık fark ölçüm değil yuvarlamadır */
export const TOL = 1e-6;
/** Bir denetimde karşılaştırılacak parça çifti sınırı */
export const MAX_PAIRS = 5e5;
const TAU = 2 * Math.PI;
const gap = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);

/** {points, bulges?} → region.js halkası [{x, y, b}]; o: çıkarılacak başlangıç noktası */
export const toLoop = ({ points, bulges }, o = [0, 0]) => points.map((p, i) => ({ x: p[0] - o[0], y: p[1] - o[1], b: bulges?.[i] || 0 }));
/** Halkanın parçaları; i. parça i. köşeden başlar */
export const loopSegs = (loop) => loop.map((p, i) => {
  const q = loop[(i + 1) % loop.length], a = [p.x, p.y], b = [q.x, q.y];
  return { a, b, arc: Math.abs(p.b) * gap(a, b) / 2 > TOL / 1000 ? arcGeom(p.x, p.y, q.x, q.y, p.b) : null }; // sehimi 1 nm'den küçük yay doğrudur
});
export const segLength = (s) => (s.arc ? s.arc.r * Math.abs(s.arc.sw) : gap(s.a, s.b));
/** Parçanın u (0…1) oranındaki noktası */
export function segPoint(s, u) {
  if (!s.arc) return [s.a[0] + u * (s.b[0] - s.a[0]), s.a[1] + u * (s.b[1] - s.a[1])];
  const { cx, cy, r, a0, sw } = s.arc;
  return [cx + r * Math.cos(a0 + u * sw), cy + r * Math.sin(a0 + u * sw)];
}
/** p'ye en yakın yerin oranı */
function paramAt(s, p) {
  if (!s.arc) {
    const dx = s.b[0] - s.a[0], dy = s.b[1] - s.a[1], l2 = dx * dx + dy * dy;
    return l2 ? Math.max(0, Math.min(1, ((p[0] - s.a[0]) * dx + (p[1] - s.a[1]) * dy) / l2)) : 0;
  }
  const { cx, cy, a0, sw } = s.arc, turn = (((Math.atan2(p[1] - cy, p[0] - cx) - a0) * Math.sign(sw)) % TAU + TAU) % TAU;
  if (turn <= Math.abs(sw)) return turn / Math.abs(sw);
  return gap(p, s.a) <= gap(p, s.b) ? 0 : 1;
}
const nearest = (s, p) => { const u = paramAt(s, p); return u === 0 ? s.a : u === 1 ? s.b : segPoint(s, u); };

/** Taşıyan doğru ve çemberlerin kesiştiği noktalar (parçanın dışında kalabilir) */
function crossings(s, t) {
  if (!s.arc && !t.arc) {
    const r = [s.b[0] - s.a[0], s.b[1] - s.a[1]], q = [t.b[0] - t.a[0], t.b[1] - t.a[1]], den = r[0] * q[1] - r[1] * q[0];
    if (Math.abs(den) <= 1e-12 * Math.hypot(...r) * Math.hypot(...q)) return [];
    const u = ((t.a[0] - s.a[0]) * q[1] - (t.a[1] - s.a[1]) * q[0]) / den;
    return [[s.a[0] + u * r[0], s.a[1] + u * r[1]]];
  }
  if (!s.arc) return crossings(t, s);
  const { cx, cy, r } = s.arc;
  let d, foot, h2; // foot: merkezden kirişe dikme ayağı, d: kirişin yönü
  if (!t.arc) {
    const L = gap(t.a, t.b);
    if (!L) return [];
    d = [(t.b[0] - t.a[0]) / L, (t.b[1] - t.a[1]) / L];
    const k = (cx - t.a[0]) * d[0] + (cy - t.a[1]) * d[1];
    foot = [t.a[0] + k * d[0], t.a[1] + k * d[1]];
    h2 = r * r - (foot[0] - cx) ** 2 - (foot[1] - cy) ** 2;
  } else {
    const o = t.arc, D = Math.hypot(o.cx - cx, o.cy - cy);
    if (D <= 1e-12 * r) return [];
    const e = [(o.cx - cx) / D, (o.cy - cy) / D], k = (D * D + r * r - o.r * o.r) / (2 * D);
    d = [-e[1], e[0]]; foot = [cx + k * e[0], cy + k * e[1]]; h2 = r * r - k * k;
  }
  if (h2 < -2 * r * TOL) return [];
  const h = Math.sqrt(Math.max(0, h2));
  return [[foot[0] + h * d[0], foot[1] + h * d[1]], [foot[0] - h * d[0], foot[1] - h * d[1]]];
}
/** Uzaklığın iç kritik noktaları: merkezden doğruya dikme ve merkezler doğrusu */
function feet(s, t) {
  if (!s.arc && !t.arc) return [];
  if (!s.arc) return feet(t, s);
  const c = [s.arc.cx, s.arc.cy], list = [];
  let to;
  if (t.arc) to = [t.arc.cx, t.arc.cy];
  else {
    const L = gap(t.a, t.b);
    if (!L) return [];
    const d = [(t.b[0] - t.a[0]) / L, (t.b[1] - t.a[1]) / L], k = (c[0] - t.a[0]) * d[0] + (c[1] - t.a[1]) * d[1];
    to = [t.a[0] + k * d[0], t.a[1] + k * d[1]];
    if (gap(to, c) < 1e-9) to = [c[0] - d[1], c[1] + d[0]];
  }
  const D = gap(to, c);
  if (D < 1e-9) return []; // eş merkezli: uçlar yeter
  const e = [(to[0] - c[0]) / D, (to[1] - c[1]) / D];
  for (const k of [1, -1]) {
    list.push([c[0] + k * s.arc.r * e[0], c[1] + k * s.arc.r * e[1]]);
    if (t.arc) list.push([to[0] + k * t.arc.r * e[0], to[1] + k * t.arc.r * e[1]]);
  }
  return list;
}
/** İki parça arasındaki en kısa uzaklık ve yerleri */
export function segDistance(s, t) {
  let best = { d: Infinity, from: null, at: null };
  const offer = (from, at) => { const d = gap(from, at); if (d < best.d) best = { d, from, at }; };
  for (const p of [s.a, s.b]) offer(p, nearest(t, p));
  for (const p of [t.a, t.b]) offer(nearest(s, p), p);
  for (const p of [...crossings(s, t), ...feet(s, t)]) { // aday iki parçanın üstünde olmayabilir: önce yerine çekilir
    const a = nearest(s, p); offer(a, nearest(t, a));
    const b = nearest(t, p); offer(nearest(s, b), b);
  }
  return best;
}

const dist = (segs, p) => segs.reduce((m, s) => Math.min(m, gap(p, nearest(s, p))), Infinity);
/** Halkaların (tek-çift) içinde: 1, sınırda (TOL): 0, dışında: −1 */
function sideOf(loops, segs, p) {
  if (dist(segs, p) <= TOL) return 0;
  return loops.reduce((q, l) => (regionWinding([l], p[0], p[1]) ? !q : q), false) ? 1 : -1;
}
/** s parçasının, others ile kesiştiği ve değdiği yerlerde bölünmüş aralıkları; her aralığın yeri where ile sınanır */
function pieces(s, others, where) {
  const L = segLength(s), cut = [0, 1];
  for (const o of others) for (const p of [...crossings(s, o), o.a, o.b]) {
    const u = paramAt(s, p), q = segPoint(s, u);
    if (gap(q, p) <= TOL * 10 && gap(q, nearest(o, q)) <= TOL * 10) cut.push(u);
  }
  cut.sort((a, b) => a - b);
  const out = [];
  for (let i = 1; i < cut.length; i++) {
    const a = cut[i - 1], b = cut[i];
    if ((b - a) * L <= TOL) continue;
    const at = [0.5, 0.31, 0.77].map((k) => where(segPoint(s, a + k * (b - a))));
    out.push({ ends: [segPoint(s, a), segPoint(s, b)], at: at.find((v) => v !== 0) ?? 0, out: at.includes(-1), in: at.includes(1) });
  }
  return out;
}

/** Bina çevresi alan oluşturuyor ve kendini kesmiyor mu */
export const outlineOk = (outline) => { const l = toLoop(outline, outline.points[0]); return l.length > 1 && Math.abs(loopArea(l)) > TOL && !loopSelfIntersects(l); };

/**
 * Binanın parselin her kenarına uzaklığı; kararı istenen uzaklık ve içeride olma birlikte verir.
 * @param {{points, hole, bulges?}[]} rings parsel (grid m)
 * @param {{points, bulges?}} outline bina çevresi (grid m)
 * @param {(number|null)[][]} required required[halka][kenar] (m);  boş: o kenar kontrol edilemedi
 * @returns {{where: 'inside'|'crosses'|'outside'|null, ok: true|false|null, why: 'outline'|'size'|'missing'|'across'|null, rows: {ring, side, distance, from, at, required, missing, crossed, across, ok}[]}}
 *   missing: eksik uzaklık (m);  crossed: bina bu kenardan taşıyor;  across: en kısa çizgi parselin dışından geçiyor, sonuç verilmez
 */
export function buildingCheck(rings, outline, required) {
  const none = (why) => ({ where: null, ok: null, why, rows: [] });
  const count = rings.reduce((n, r) => n + r.points.length, 0);
  if (!(outline.points.length * count <= MAX_PAIRS)) return none('size');
  if (!outlineOk(outline)) return none('outline');
  const o = rings[0].points[0], back = (p) => [p[0] + o[0], p[1] + o[1]];
  const loops = rings.map((r) => toLoop(r, o)), sides = loops.flatMap((l, ring) => loopSegs(l).map((seg, side) => ({ ring, side, seg }))).filter((s) => segLength(s.seg) > 0);
  const edge = sides.map((s) => s.seg), home = toLoop(outline, o), walls = loopSegs(home).filter((s) => segLength(s) > 0);
  const inParcel = (p) => sideOf(loops, edge, p), inHouse = (p) => sideOf([home], walls, p);
  const crossed = new Set();
  let out = false, within = false;
  for (const w of walls) for (const p of pieces(w, edge, inParcel)) {
    if (p.in) within = true;
    if (!p.out) continue;
    out = true;
    for (const s of sides) if (p.ends.some((q) => gap(q, nearest(s.seg, q)) <= TOL * 10)) crossed.add(s);
  }
  for (const s of sides) if (pieces(s.seg, walls, inHouse).some((p) => p.in)) { out = within = true; crossed.add(s); }
  if (!out && !within) { // bütün duvarlar sınırın üstünde: bina parselin ya da bir deliğin tam kendisidir, içinden bir nokta bakılır
    const seen = walls.flatMap((w) => { const m = segPoint(w, 0.5), q = segPoint(w, 0.501), L = gap(m, q) || 1, n = [(m[1] - q[1]) / L * 1e-4, (q[0] - m[0]) / L * 1e-4]; return [1, -1].map((k) => [m[0] + k * n[0], m[1] + k * n[1]]); }).filter((p) => inHouse(p) > 0).map(inParcel);
    out = !seen.length || seen.includes(-1);
  }
  const where = !out ? 'inside' : within ? 'crosses' : 'outside';
  const rows = sides.map((s) => {
    let best = { d: Infinity };
    for (const w of walls) { const q = segDistance(w, s.seg); if (q.d < best.d) best = q; }
    const need = required?.[s.ring]?.[s.side], req = typeof need === 'number' && Number.isFinite(need) && need >= 0 ? need : null, over = where !== 'outside' && crossed.has(s), d = over || best.d <= TOL ? 0 : best.d;
    const short = req !== null && d < req - TOL, across = short && !over && where === 'inside' && d > 0 && pieces({ a: best.from, b: best.at, arc: null }, edge, inParcel).some((p) => p.out);
    return { ring: s.ring, side: s.side, distance: d, from: back(best.from), at: back(best.at), required: req, missing: short ? req - d : 0, crossed: over, across,
      ok: where === 'outside' ? null : over ? false : req === null || across ? null : !short };
  });
  const ok = where !== 'inside' || rows.some((r) => r.ok === false) ? false : rows.length && rows.every((r) => r.ok === true) ? true : null;
  return { where, ok, why: ok !== null ? null : rows.some((r) => r.required === null) ? 'missing' : 'across', rows };
}

/**
 * Taban alanı katsayısı (TAKS): binaların birleşik alanı / parsel alanı. Üst üste binen yer bir kez sayılır.
 * @param {({points, bulges?}|null)[]} outlines bina çevreleri;  null ya da bozuk çevre varsa alan verilmez
 * @param {number} area hesaplanan parsel alanı (m²)
 * @param {{deedArea?: number|null, permitted?: number|null, inside?: boolean}} o permitted: kullanıcının girdiği sınır, yoksa karar verilmez;
 *   inside: bütün binalar parselin içinde
 * @returns {{footprint: number|null, area, ratio: number|null, deedArea, deedRatio: number|null, permitted, ok: true|false|null, why: 'differ'|'outside'|null}}
 */
export function coverage(outlines, area, { deedArea = null, permitted = null, inside = true } = {}) {
  const res = { footprint: null, area, ratio: null, deedArea, deedRatio: null, permitted, ok: null, why: null };
  if (!outlines.length || !(area > 0) || !outlines.every((v) => v && outlineOk(v))) return res;
  const o = outlines[0].points[0], info = { check: true }, loops = outlines.map((v) => { const l = toLoop(v, o); return loopArea(l) < 0 ? reverseLoop(l) : l; }); // ters yönde çizilmiş kopya da birleşsin
  const footprint = loops.length === 1 ? Math.abs(loopArea(loops[0])) : Math.abs(unionAll(loops.map((l) => [l]), info).reduce((s, l) => s + loopArea(l), 0));
  if (!(footprint > 0) || info.bad || info.tiny) return res;
  Object.assign(res, { footprint, ratio: footprint / area, deedRatio: deedArea ? footprint / deedArea : null });
  if (permitted === null) return res;
  const fits = [res.ratio, res.deedRatio].filter((v) => v !== null).map((v) => v <= permitted + 1e-9);
  res.ok = fits.every(Boolean) ? true : fits.some(Boolean) ? null : false;
  if (res.ok === null) res.why = 'differ';
  else if (res.ok && !inside) { res.ok = null; res.why = 'outside'; }
  return res;
}

// ------------------------------------------------------------------ yaylı parsel
export const isCurved = (rings) => rings.some((r) => r.bulges);
/** Köşe sayısı sınırı: parçalar birbiriyle karşılaştırılır */
const MAX_VERTICES = 2000;
export const ringSegs = (ring) => loopSegs(toLoop(ring));
/** Yayın eksen yönlerindeki uçları (kutu için) */
export function extremes(s) {
  if (!s.arc) return [];
  const { cx, cy, r } = s.arc;
  return [[1, 0], [0, 1], [-1, 0], [0, -1]].map(([x, y]) => [cx + r * x, cy + r * y]).filter((p) => gap(p, nearest(s, p)) <= 1e-9 * (1 + r));
}
/** İç içelik yoklamaları için 3°'lik kirişlerle çokgen; ölçü verilmez */
export const flatten = (ring) => ringSegs(ring).flatMap((s) => { const n = s.arc ? Math.ceil(Math.abs(s.arc.sw) / (Math.PI / 60)) : 1; return Array.from({ length: n }, (_, k) => (k ? segPoint(s, k / n) : s.a)); });
/** Yaylı sınırlar kendini ve birbirini kesmiyor, her delik bir dış sınırın içinde */
export function curvedOk(rings) {
  if (rings.reduce((n, r) => n + r.points.length, 0) > MAX_VERTICES || !rings.every(outlineOk)) return false;
  const o = rings[0].points[0], loops = rings.map((r) => toLoop(r, o)), segs = loops.map((l) => loopSegs(l).filter((s) => segLength(s) > 0));
  const seen = (a, b) => segs[a].flatMap((s) => pieces(s, segs[b], (p) => sideOf([loops[b]], segs[b], p)));
  const inside = (a, b) => { const l = seen(a, b); return l.some((p) => p.in) && !l.some((p) => p.out); }, apart = (a, b) => !seen(a, b).some((p) => p.in) && !seen(b, a).some((p) => p.in);
  return rings.every((r, i) => (r.hole ? rings.some((q, j) => !q.hole && inside(i, j)) : true) && rings.every((q, j) => j <= i || q.hole !== r.hole || apart(i, j)));
}
/** Parselin alanı (m²): yaylar daire kesmesiyle */
export const curvedArea = (rings) => rings.reduce((s, r) => s + (r.hole ? -1 : 1) * Math.abs(loopArea(toLoop(r, r.points[0]))), 0);
/** Kenarların uzunluğu, ortası, dışa bakan dikmesi ve yarıçapı */
export function curvedSides(ring) {
  const left = (loopArea(toLoop(ring, ring.points[0])) > 0) !== !!ring.hole;
  return ringSegs(ring).map((s) => { const L = gap(s.a, s.b) || 1, w = left ? 1 : -1; return { length: segLength(s), mid: segPoint(s, 0.5), out: [w * (s.b[1] - s.a[1]) / L, -w * (s.b[0] - s.a[0]) / L], radius: s.arc?.r ?? null }; });
}

/** Kenara d'den yakın yer: [halka, …] bölgeleri (birleşimi) */
function near(s, d) {
  const at = (p, b = 0) => ({ x: p[0], y: p[1], b }), disc = (c) => [at([c[0] - d, c[1]], 1), at([c[0] + d, c[1]], 1)];
  if (!s.arc) {
    const L = gap(s.a, s.b), n = [-(s.b[1] - s.a[1]) / L * d, (s.b[0] - s.a[0]) / L * d], off = (p, k) => [p[0] + k * n[0], p[1] + k * n[1]];
    return [[at(off(s.a, -1)), at(off(s.b, -1), 1), at(off(s.b, 1)), at(off(s.a, 1), 1)]];
  }
  const { cx, cy, r, a0, sw } = s.arc, c = [cx, cy], on = (R, a) => [cx + R * Math.cos(a), cy + R * Math.sin(a)], w = Math.sign(sw), b = Math.tan(sw / 4);
  if (r - d > 1e-4) {
    const band = [at(on(r + d, a0), b), at(on(r + d, a0 + sw), w), at(on(r - d, a0 + sw), -b), at(on(r - d, a0), w)];
    if (!loopSelfIntersects(band)) return [band];
    return [[at(on(r + d, a0), b), at(on(r + d, a0 + sw)), at(on(r - d, a0 + sw), -b), at(on(r - d, a0))], disc(s.a), disc(s.b)];
  }
  return [[at(c), at(on(r + d, a0), b), at(on(r + d, a0 + sw))], disc(s.a), disc(s.b)];
}
/**
 * Yaylı parselde yaklaşma alanı: parsel içinde, her kenara (d > 0) en az d uzaktaki yer. Köşeler yuvarlaktır.
 * @returns {{points, bulges, hole}[][]|null} parçalar büyükten küçüğe, ilk halka dış sınır;  null: sonuç denetimden geçmedi
 */
export function curvedSetback(rings, distances) {
  const o = rings[0].points[0], loops = rings.map((r) => toLoop(r, o)), sides = loops.flatMap((l, i) => loopSegs(l).map((seg, j) => ({ seg, d: distances[i][j] }))).filter((s) => segLength(s.seg) > 0);
  const info = { check: true }, bans = sides.filter((s) => s.d > 0).flatMap((s) => near(s.seg, s.d).map((l) => [l]));
  const rest = subtractAll([loops], bans, info).filter((l) => Math.abs(loopArea(l)) > 1e-4); // 1 cm² altı: yuvarlama artığı
  if (info.bad || info.tiny) return null;
  const edge = sides.map((s) => s.seg);
  // Sonucun bağımsız denetimi: sınırındaki her yer parselde ve her kenara yeterince uzak
  for (const l of rest) for (const s of loopSegs(l)) for (const u of [0, 0.25, 0.5, 0.75]) {
    const p = segPoint(s, u);
    if (sideOf(loops, edge, p) < 0 && dist(edge, p) > 1e-5 || sides.some((q) => q.d > 0 && gap(p, nearest(q.seg, p)) < q.d - 1e-5)) return null;
  }
  const ring = (l) => ({ points: l.map((p) => [p.x + o[0], p.y + o[1]]), bulges: l.map((p) => p.b || 0), hole: loopArea(l) < 0 });
  const outer = rest.filter((l) => loopArea(l) > 0).sort((a, b) => loopArea(b) - loopArea(a)), pieces = outer.map((l) => [l]);
  for (const h of rest.filter((l) => loopArea(l) < 0)) {
    const home = pieces.findLast(([l]) => loopArea(l) > -loopArea(h) && regionWinding([l], ...segPoint(loopSegs(h)[0], 0.5)));
    if (!home) return null;
    home.push(h);
  }
  return pieces.map((p) => p.map(ring));
}
