// r6: desen taramasının çıktısı (PDF, SVG, R12 DXF), EXPLODE ve çok büyük / çok sık desenin ekranda çizimi
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inflateSync } from 'node:zlib';
import { CadDocument } from '../src/document.js';
import { familySegments, hatchFields, BUILTIN_PATTERNS, findPattern } from '../src/hatchpat.js';
import { LIBRARY_PATTERNS } from '../src/hatchlib.js';
import { plotHatchSegments } from '../src/hatchplot.js';
import { drawHatchSegments } from '../src/hatchdraw.js';
import { explodeEntity } from '../src/modify.js';
import { exportSvg } from '../src/exporters.js';
import { plotPdf } from '../src/pdf.js';
import { writeDxf } from '../src/dxfwriter.js';

const sq = (x, y, w, h = w) => [x, y, x + w, y, x + w, y + h, x, y + h];
const fam = (step, dashes = [], angle = 0) => ({ angle, base: { x: 0, y: 0 }, offset: { x: -Math.sin(angle) * step, y: Math.cos(angle) * step }, dashes });
const len = (S) => S.reduce((s, [a, b, c, d]) => s + Math.hypot(c - a, d - b), 0);
const near = (a, b, tol) => assert.ok(Math.abs(a - b) <= tol, `${a} ≠ ${b}`);
const hatch = (w, h, name, scale = 1, o = {}) => ({ layer: '0', colorIndex: 256, ...hatchFields({ paths: [{ boundaryPathTypeFlag: 3, vertices: [[0, 0], [w, 0], [w, h], [0, h]].map(([x, y]) => ({ x, y, bulge: 0 })) }], kind: 'pattern', pattern: findPattern(name, new Map(), LIBRARY_PATTERNS), scale, angle: 0, ...o }) });
const doc = (...e) => { const d = new CadDocument(); d.addEntities('x', e); return d; };

test('pencereyle kırpılan parçalar = tüm parçaların penceredeki bölümü (aynı evre)', () => {
  const rings = [sq(0, 0, 100), sq(30, 30, 20)], win = [20.3, 11.7, 61.2, 47.9];
  for (const a of [0, Math.PI / 4, 1.1, Math.PI / 2]) for (const d of [[], [3, -1.5, 0, -1.5]]) {
    const L = fam(1.7, d, a), all = familySegments(rings, L, {}).segs, cl = familySegments(rings, L, { clip: win }).segs;
    let s = 0, dots = 0;
    for (const [x0, y0, x1, y1] of all) { // Liang–Barsky
      if (x0 === x1 && y0 === y1) { if (x0 >= win[0] && x0 <= win[2] && y0 >= win[1] && y0 <= win[3]) dots++; continue; }
      let t0 = 0, t1 = 1; const dx = x1 - x0, dy = y1 - y0;
      for (const [p, q] of [[-dx, x0 - win[0]], [dx, win[2] - x0], [-dy, y0 - win[1]], [dy, win[3] - y0]]) { if (p === 0) { if (q < 0) t1 = -1; } else if (p < 0) t0 = Math.max(t0, q / p); else t1 = Math.min(t1, q / p); }
      if (t1 > t0) s += (t1 - t0) * Math.hypot(dx, dy);
    }
    near(len(cl), s, 1e-6 * s);
    assert.equal(cl.filter((g) => g[0] === g[2] && g[1] === g[3]).length, dots);
  }
});

test('çıktı taraması yarım kalmaz: bütçe aşılınca bütün alan seyrek çizgilerle dolar', () => {
  const p = { rings: [sq(0, 0, 1000)], lines: [fam(1, [0.5, -0.5])] };
  const r = plotHatchSegments(p, { maxSegs: 1000 });
  assert.ok(r.thinned && r.segs.length <= 1000);
  assert.ok(Math.max(...r.segs.map((s) => s[1])) > 990 && Math.min(...r.segs.map((s) => s[1])) < 10);
  // kâğıtta 0,05 mm'den sık desen kaybolmaz; 0,2 mm aralığa seyrelir
  const q = plotHatchSegments({ rings: [sq(0, 0, 1000)], lines: [fam(1)] }, { k: 0.01 });
  assert.equal(q.segs.length, 50);
});

test('uzak orijin ve aşırı boyuna kayma: çizgi ve kesik sayaçları takılmaz, eksik desen patlatılmaz', () => {
  const rings = [sq(0, 0, 10)];
  const far = { ...fam(1), base: { x: 0, y: -1e16 } };
  assert.equal(familySegments(rings, far).skipped, 'precision');
  const shifted = { ...fam(10, [0.01, -0.01]), offset: { x: 1e15, y: 10 } };
  const shiftedRings = [sq(0, 10, 10)];
  assert.equal(familySegments(shiftedRings, shifted).truncated, true);
  const r = plotHatchSegments({ rings: shiftedRings, lines: [shifted] }, { minPeriod: 0 });
  assert.equal(r.thinned, true);
  near(len(r.segs), 10, 1e-9);
  const h = hatch(10, 10, 'ANSI31');
  h.definitionLines = [far];
  assert.equal(explodeEntity(doc(), h), null);
});

test('küçük ve büyük ölçekte çizgiler: sınır içindeki uzunluk ve parça bütçesi', () => {
  for (const s of [1e-14, 1e12]) {
    const r = familySegments([sq(0, 0, 10 * s)], fam(s));
    assert.equal(r.segs.length, 10);
    near(len(r.segs) / s, 100, 1e-8);
  }
  const r = familySegments([sq(0, 0, 10)], fam(20, [1, -1]), { maxSegs: 3 });
  assert.equal(r.truncated, true);
  assert.ok(r.segs.length <= 3);
});

test('PDF: çok büyük alanda ince desen tam basılır; pafta penceresinde yalnız görünen kısım', async () => {
  // sıkıştırmasız içerik: sayfa akışındaki çizgi parçaları (pt)
  const segs = async (d, o) => {
    const { bytes } = await plotPdf(d, { paper: 'A3', landscape: true, mono: true, lineMm: 0.18, useLw: false, title: null, noFrame: true, margin: 0, ...o });
    const t = Buffer.from(bytes).toString('latin1'), out = [];
    for (const m of t.matchAll(/stream\r?\n/g)) {
      const e = t.indexOf('endstream', m.index), raw = Buffer.from(t.slice(m.index + m[0].length, e).replace(/\r?\n$/, ''), 'latin1');
      let c; try { c = inflateSync(raw).toString('latin1'); } catch { c = raw.toString('latin1'); }
      for (const q of c.matchAll(/([-\d.]+) ([-\d.]+) m ([-\d.]+) ([-\d.]+) l/g)) out.push(q.slice(1).map(Number));
      for (const q of c.matchAll(/([-\d.]+ [-\d.]+ m (?:[-\d.]+ [-\d.]+ l )+)h f\*/g)) (out.fills ||= []).push([...q[1].matchAll(/([-\d.]+) ([-\d.]+) [ml]/g)].map((v) => [+v[1], +v[2]]));
    }
    return out;
  };
  // 420 m × 297 m alan 1:1000 → bütün A3; 3,175 mm aralık kâğıtta 0,003 mm: eskiden hiç basılmıyordu
  const S = await segs(doc(hatch(420000, 297000, 'ANSI31')), { window: [0, 0, 420000, 297000], scaleN: 1000 });
  // birleşim: kâğıtta birleşen çizgiler dolu alan basılır (r5-plot); alan yine bütün sayfayı kaplar
  assert.equal(S.fills?.length, 1);
  const mm = (v) => (v * 25.4) / 72, xs = S.fills[0].map((q) => mm(q[0])), ys = S.fills[0].map((q) => mm(q[1]));
  near(Math.min(...xs), 0, 1); near(Math.max(...xs), 420, 1); near(Math.min(...ys), 0, 1); near(Math.max(...ys), 297, 1);
  // 1 km'lik taramanın ortasına 1:10 pencere: yalnız penceredeki çizgiler, tam yoğunlukta (dik aralık 3,175)
  const W = await segs(doc(hatch(1e6, 1e6, 'ANSI31')), { window: [500000, 500000, 504200, 502970], scaleN: 10 });
  assert.equal(W.fills, undefined);
  near(W.length, (4200 + 2970) * Math.SQRT1_2 / 3.175, 60);
});

test('ekran: 1 km\'lik taramada yakınlaşınca desen çizilir, evre uzak görünümdekiyle aynıdır', () => {
  const p = { rings: [sq(0, 0, 1e6)], lines: [fam(3, [], Math.PI / 4)] };
  const mk = () => ({ canvas: { width: 1000, height: 800 }, n: 0, pts: [], beginPath() {}, moveTo(x, y) { this.pts.push([x, y]); }, lineTo() { this.n++; }, stroke() {}, save() {}, restore() {}, setLineDash() {} });
  const s = 10, cx = 543210, cy = 234567, X = (x) => 500 + (x - cx) * s, Y = (y) => 400 - (y - cy) * s;
  const c = mk();
  const t0 = performance.now();
  assert.equal(drawHatchSegments(c, p, '#fff', X, Y, s), true);
  assert.ok(performance.now() - t0 < 500);
  assert.ok(c.n > 20 && c.n < 400, String(c.n));
  for (const [x, y] of c.pts) { const wx = cx + (x - 500) / s, wy = cy - (y - 400) / s, k = (-wx + wy) * Math.SQRT1_2 / 3; near(k, Math.round(k), 1e-4); }
  // uzaktan: ayırt edilemez → dolgu tonu
  assert.equal(drawHatchSegments(mk(), p, '#fff', (x) => x * 1e-3, (y) => -y * 1e-3, 1e-3), false);
});

test('EXPLODE: desen çizgilere, nokta kesikler noktaya ayrılır; dolu tarama sınırına', () => {
  const d = doc();
  const h = hatch(100, 50, 'ANSI31', 1, { origin: { x: 1, y: 2 } }), out = explodeEntity(d, { ...h, layer: 'T', colorIndex: 3 });
  assert.ok(out.length > 10 && out.every((e) => e.type === 'LINE' && e.layer === 'T' && e.colorIndex === 3));
  const step = Math.hypot(...['x', 'y'].map((k) => h.definitionLines[0].offset[k])); // dik aralık ≤ |ofset|
  near(out.reduce((s, e) => s + Math.hypot(e.endPoint.x - e.startPoint.x, e.endPoint.y - e.startPoint.y), 0) * step, 5000, 150);
  assert.ok(explodeEntity(d, hatch(100, 50, 'DOTS', 1)).some((e) => e.type === 'POINT'));
  const s = explodeEntity(d, { ...h, ...hatchFields({ paths: h.boundaryPaths, kind: 'solid' }), layer: '0' });
  assert.deepEqual(s.map((e) => e.type), ['LWPOLYLINE']);
  assert.equal(explodeEntity(d, hatch(1e6, 1e6, 'ANSI31', 0.5)), null); // milyonlarca parça: olduğu gibi kalır
});

test('SVG: desen çizgileri ve gradyan yazılır', () => {
  const s = exportSvg(doc(hatch(100, 50, 'ANSI31', 1)));
  assert.match(s, /<path d="(M[-\d.]+ [-\d.]+L[-\d.]+ [-\d.]+){10,}" stroke=/);
  assert.doesNotMatch(s, /fill-opacity="0.15"/);
  const g = exportSvg(doc({ layer: '0', colorIndex: 256, ...hatchFields({ paths: hatch(100, 50, 'ANSI31').boundaryPaths, kind: 'gradient', gradient: { name: 'LINEAR', angle: 0, centered: true, one: false, color1: '#ff0000', color2: '#0000ff' } }) }));
  assert.match(g, /<linearGradient id="vcg0"/); assert.match(g, /fill="url\(#vcg0\)"/);
});

test('R12 DXF: metre biriminde sık desen de çizgi olarak yazılır', () => {
  const t = writeDxf(doc(hatch(10, 5, 'ANSI31', 0.01)));
  assert.ok((t.match(/\n\s*0\r?\nLINE\r?\n/g) || []).length > 50);
});
