// Aydınlatma görselleştirme (Dalga 2d-L6) testleri: sahte renk eşlemesi, lejant, SOLID/IMAGE/PNG, 3B ağlar, alan saklama,
// LVK polar / kartezyen (SVG ve DXF nesneleri), koni diyagramı, fotometrik katı, izolüks yumuşatma ve etiketleri.
// Fotometri verileri sentetiktir (tests/photometry-fixtures.js); beklenen değerler elle türetilmiştir.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inflateSync, unzlibSync } from 'three/examples/jsm/libs/fflate.module.js';
import {
  PALETTES, colorAt, rgbInt, rgbHex, makeScale, rangeOf, legendTicks, fmtVal, cellRects, falseColorSolids, legendEntities, legendSvg,
  rasterRGBA, encodePng, falseColorImage, fieldMesh, surfaceGrid, evalSurface, surfaceMesh, wallSurfaces, signedArea, packField, unpackField, fromBase64, niceStep,
} from '../src/light/falsecolor.js';
import {
  unitFactor, polarData, cartesianData, polarSvg, cartesianSvg, polarEntities, cartesianEntities, dropAngle, coneDiagram, coneSvg,
  photometricSolid, solidColors, placeSolid, niceAxis, parsePairs, distributionFlux, pairValues,
} from '../src/light/photometry-plot.js';
import { chaikin, autoLevels, labelSpots, cutGaps, polyLength, readableAngle, contourEntities, pointAt } from '../src/light/isolux.js';
import { prepareInstance, localAngles, illuminanceAt, measureSpec, prepareScene } from '../src/light/illum.js';
import { parseLdt, gridField, isolines, luminousFlux } from '../src/photometry.js';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { ldtText, G19, C24 } from './photometry-fixtures.js';

const near = (a, b, tol = 1e-9, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} beklenen ${b}, bulunan ${a}`);
const D = Math.PI / 180;
/** izotrop: 100 cd/klm, Φ = 10 000 lm → I = 1000 cd */
const iso = () => parseLdt(ldtText({ Isym: 1, Mc: 24, Dc: 15, cAngles: C24, gAngles: G19, planes: [G19.map(() => 100)], flux: 10000 }));
/** kosinüs dağılımı (alt yarı): I = 300·cos γ cd/klm, γ > 90° → 0; Φ = 1000 lm */
const cosLdt = () => parseLdt(ldtText({ Isym: 1, Mc: 24, Dc: 15, cAngles: C24, gAngles: G19, planes: [G19.map((g) => (g <= 90 ? 300 * Math.cos(g * D) : 0))], flux: 1000 }));
/** C0–C180 düzlemine göre simetrik, C0 yönünde güçlü, C90 yönünde zayıf (Isym 2 → c0) */
const asym = () => {
  const cs = Array.from({ length: 13 }, (_, i) => i * 15); // 0…180
  return parseLdt(ldtText({ Isym: 2, Mc: 24, Dc: 15, cAngles: C24, gAngles: G19, planes: cs.map((c) => G19.map((g) => (g <= 90 ? (200 + 100 * Math.cos(c * D)) * Math.cos(g * D) : 0))), flux: 2000 }));
};
/** düzgün alan: değerler fn(i, j), maske isteğe bağlı */
function field(nx, ny, fn, { sx = 1, sy = 1, ox = 0.5, oy = 0.5, mask = null } = {}) {
  const values = new Float64Array(nx * ny), m = new Uint8Array(nx * ny);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const k = j * nx + i; m[k] = mask ? mask(i, j) : 1; values[k] = m[k] ? fn(i, j) : NaN; }
  return { nx, ny, sx, sy, ox, oy, mask: m, values };
}

// ---------------------------------------------------------------- renk eşleme

test('palet: uçlar kontrol noktalarıdır, ara değer doğrusal, aralık dışı kırpılır', () => {
  assert.deepEqual(colorAt('viridis', 0), PALETTES.viridis[0]);
  assert.deepEqual(colorAt('viridis', 1), PALETTES.viridis.at(-1));
  assert.deepEqual(colorAt('viridis', -3), PALETTES.viridis[0]);
  assert.deepEqual(colorAt('viridis', 7), PALETTES.viridis.at(-1));
  assert.deepEqual(colorAt('gri', 0.5), [128, 128, 128]); // (16 + 240)/2
  assert.equal(rgbInt([255, 0, 16]), 0xff0010);
  assert.equal(rgbHex([0, 128, 255]), '#0080ff');
  assert.deepEqual(colorAt('yok-boyle-palet', 0), PALETTES.viridis[0], 'bilinmeyen palet → viridis');
});

test('ölçek: doğrusal t, logaritmik t, kademe bantları ve açık düzey bantları', () => {
  const L = makeScale({ min: 0, max: 500, palette: 'gri' });
  near(L.t(250), 0.5); near(L.t(-10), 0); near(L.t(900), 1);
  assert.deepEqual(L.color(250), colorAt('gri', 0.5));
  const G = makeScale({ min: 10, max: 1000, mode: 'log' });
  near(G.t(100), 0.5, 1e-12); near(G.value(0.5), 100, 1e-9);
  // log ölçekte min ≤ 0 → max/1000
  near(makeScale({ min: 0, max: 500, mode: 'log' }).min, 0.5);
  const B = makeScale({ min: 0, max: 100, steps: 4, palette: 'gri' });
  assert.equal(B.band(0), 0); assert.equal(B.band(24.9), 0); assert.equal(B.band(25), 1); assert.equal(B.band(100), 3);
  assert.deepEqual(B.color(10), colorAt('gri', 0.125), 'bant ortası rengi');
  const V = makeScale({ min: 0, max: 600, levels: [300, 100, 500, 100], palette: 'gri' });
  assert.deepEqual(V.levels, [100, 300, 500]); assert.equal(V.steps, 4);
  assert.equal(V.band(50), 0); assert.equal(V.band(100), 1); assert.equal(V.band(499), 2); assert.equal(V.band(550), 3);
  // sürekli: 2B anahtar quant kademesi
  const C = makeScale({ min: 0, max: 1, quant: 10 });
  assert.equal(C.key(0.05), 0); assert.equal(C.key(0.95), 9); assert.equal(C.key(1), 9);
  assert.deepEqual(C.keyColor(9), colorAt('viridis', 0.95));
});

test('rangeOf ve lejant işaretleri (doğrusal yuvarlak adım, log 1–2–5, kademe sınırları)', () => {
  assert.deepEqual(rangeOf([NaN, 120, 480, 300]), { min: 0, max: 480 });
  assert.deepEqual(rangeOf([120, 480], { fromZero: false }), { min: 120, max: 480 });
  assert.deepEqual(rangeOf([0, 5, 500], { mode: 'log' }), { min: 5, max: 500 });
  assert.equal(niceStep(87), 100); assert.equal(niceStep(0.3), 0.5); assert.equal(niceStep(20), 20);
  const t1 = legendTicks(makeScale({ min: 0, max: 480 }));
  assert.deepEqual(t1.map((t) => t.v), [0, 100, 200, 300, 400]);
  const t2 = legendTicks(makeScale({ min: 10, max: 1000, mode: 'log' })).map((t) => t.v);
  assert.deepEqual(t2, [10, 20, 50, 100, 200, 500, 1000]);
  const t3 = legendTicks(makeScale({ min: 0, max: 100, steps: 4 })).map((t) => t.v);
  assert.deepEqual(t3, [0, 25, 50, 75, 100]);
  assert.equal(fmtVal(1234.4), '1234'); assert.equal(fmtVal(5.25), '5,3'); assert.equal(fmtVal(0.0123), '0,012');
});

// ---------------------------------------------------------------- 2B çizim nesneleri

test('SOLID hücreleri: tek renkli alan tek dikdörtgen, maskeli hücreler atlanır, kenarlar hücre sınırında', () => {
  const S = makeScale({ min: 0, max: 100, steps: 2, palette: 'gri' });
  const F = field(4, 3, () => 10, { sx: 2, sy: 1, ox: 1, oy: 0.5 });
  const r = cellRects(F, S);
  assert.equal(r.length, 1);
  assert.deepEqual(r[0], { i0: 0, i1: 3, j0: 0, j1: 2, key: 0 });
  const e = falseColorSolids(F, S)[0];
  assert.equal(e.type, 'SOLID'); assert.equal(e.layer, 'E-AYD-RENK');
  assert.equal(e.colorIndex, 257); assert.equal(e.color, rgbInt(colorAt('gri', 0.25)));
  assert.deepEqual([e.corner1.x, e.corner1.y, e.corner4.x, e.corner4.y], [0, 0, 8, 3]);
  assert.deepEqual([e.corner3.x, e.corner3.y, e.corner2.x, e.corner2.y], [0, 3, 8, 0]);
  // iki renk bandı (sol/sağ) + ortada maskeli sütun
  const F2 = field(5, 2, (i) => (i < 2 ? 10 : 90), { mask: (i) => (i === 2 ? 0 : 1) });
  const r2 = cellRects(F2, S);
  assert.equal(r2.length, 2);
  assert.deepEqual(r2.map((q) => [q.i0, q.i1, q.j0, q.j1, q.key]), [[0, 1, 0, 1, 0], [3, 4, 0, 1, 1]]);
  // satırdan satıra değişen alan: düşey birleştirme yalnız aynı sütun aralığında
  const F3 = field(3, 3, (i, j) => (j === 1 && i === 1 ? 90 : 10));
  const r3 = cellRects(F3, S);
  const area = r3.reduce((s, q) => s + (q.i1 - q.i0 + 1) * (q.j1 - q.j0 + 1), 0);
  assert.equal(area, 9, 'dikdörtgenler hücreleri tam ve örtüşmesiz kapsar');
  assert.equal(r3.filter((q) => q.key === 1).length, 1);
});

test('lejant nesneleri ve SVG: kademe başına renk çubuğu, işaret değerleri, başlık; SVG kaçışlı', () => {
  const S = makeScale({ min: 0, max: 400, steps: 4 });
  const ents = legendEntities(S, { at: [10, 0], width: 1, height: 4, textHeight: 0.2, title: 'Eh [lx]' });
  const sol = ents.filter((e) => e.type === 'SOLID');
  assert.equal(sol.length, 4);
  near(sol[0].corner1.y, 0); near(sol[3].corner4.y, 4);
  assert.equal(sol[1].color, rgbInt(colorAt('viridis', 0.375)));
  const txt = ents.filter((e) => e.type === 'TEXT').map((e) => e.text);
  assert.deepEqual(txt, ['0', '100', '200', '300', '400', 'Eh [lx]']);
  const svg = legendSvg(S, { title: 'E <lx> & "x"' });
  assert.match(svg, /^<svg /); assert.match(svg, /E &lt;lx&gt; &amp; &quot;x&quot;/);
  assert.equal((svg.match(/<rect /g) || []).length, 5, '4 bant + çerçeve');
});

test('raster: k×k piksel/hücre, alan dışı saydam, üst satır en büyük y; PNG imzası, IHDR ve IDAT geri açılır', () => {
  const S = makeScale({ min: 0, max: 1, palette: 'gri' });
  const F = field(2, 2, (i, j) => (j === 1 ? 1 : 0), { mask: (i, j) => (i === 1 && j === 0 ? 0 : 1) });
  const r = rasterRGBA(F, S, { k: 2, smooth: false });
  assert.equal(r.w, 4); assert.equal(r.h, 4);
  const px = (x, y) => Array.from(r.data.subarray((y * r.w + x) * 4, (y * r.w + x) * 4 + 4));
  assert.deepEqual(px(0, 0), [...colorAt('gri', 1), 255], 'üst sol = j=1 (değer 1)');
  assert.deepEqual(px(0, 3), [...colorAt('gri', 0), 255], 'alt sol = j=0 (değer 0)');
  assert.equal(px(3, 3)[3], 0, 'maskeli hücre saydam');
  const png = encodePng(r.w, r.h, r.data);
  assert.deepEqual(Array.from(png.subarray(0, 8)), [137, 80, 78, 71, 13, 10, 26, 10]);
  const dv = new DataView(png.buffer, png.byteOffset);
  assert.equal(String.fromCharCode(...png.subarray(12, 16)), 'IHDR');
  assert.equal(dv.getUint32(16), 4); assert.equal(dv.getUint32(20), 4); assert.equal(png[24], 8); assert.equal(png[25], 6);
  const idatLen = dv.getUint32(33);
  assert.equal(String.fromCharCode(...png.subarray(37, 41)), 'IDAT');
  const raw = unzlibSync(png.subarray(41, 41 + idatLen));
  assert.equal(raw.length, (4 * 4 + 1) * 4);
  assert.deepEqual(Array.from(raw.subarray(1, 5)), px(0, 0));
  assert.equal(String.fromCharCode(...png.subarray(png.length - 8, png.length - 4)), 'IEND');
  // çift doğrusal: iki düğüm arasında ara değer
  const F2 = field(2, 1, (i) => i * 100);
  const r2 = rasterRGBA(F2, makeScale({ min: 0, max: 100, palette: 'gri' }), { k: 4 });
  const mid = r2.data[(0 * r2.w + 3) * 4]; // x = 3.5/4 hücre → fi = 0,375
  assert.deepEqual([r2.data[(0 * r2.w + 3) * 4]], [colorAt('gri', 0.375)[0]]);
  assert.ok(mid > colorAt('gri', 0)[0] && mid < colorAt('gri', 1)[0]);
});

test('IMAGE nesnesi: veri URL’li PNG, sol alt hücre köşesi, piksel boyu = hücre/k', () => {
  const F = field(3, 2, (i) => i, { sx: 0.5, sy: 0.25, ox: 10.25, oy: 20.125 });
  const e = falseColorImage(F, makeScale({ min: 0, max: 2 }), { k: 2, opacity: 0.6 });
  assert.equal(e.type, 'IMAGE'); assert.match(e._src, /^data:image\/png;base64,/);
  assert.deepEqual([e.position.x, e.position.y], [10, 20]);
  near(e.uPixel.x, 0.25); near(e.vPixel.y, 0.125);
  assert.deepEqual(e.imageSize, { x: 6, y: 4 });
  const png = fromBase64(e._src.split(',')[1]);
  assert.equal(png[1], 80); assert.equal(e._opacity, 0.6);
});

test('SOLID + lejant + LVK nesneleri DXF 2004’e yazılır: gerçek renk (420), katmanlar, türler', () => {
  const doc = new CadDocument();
  doc.addLayer('E-AYD-RENK', '#808080'); doc.addLayer('E-AYD-LVK', '#ffffff');
  const S = makeScale({ min: 0, max: 100, steps: 3, palette: 'inferno' });
  const F = field(6, 4, (i) => i * 20);
  const P = polarData(iso(), {});
  doc.addEntities('t', [...falseColorSolids(F, S), ...legendEntities(S, { at: [8, 0] }), ...polarEntities(P, { center: [20, 0], radius: 3 })]);
  const dxf = writeDxf2004(doc);
  const rows = dxf.split(/\r?\n/).map((s) => s.trim());
  const count = (t) => rows.filter((s, i) => s === t && rows[i - 1] === '0').length;
  assert.ok(count('SOLID') >= 3 + 3, 'hücre ve lejant SOLID');
  assert.ok(count('CIRCLE') >= P.axis.rings.length);
  assert.ok(count('LWPOLYLINE') >= 2);
  const c = rgbInt(S.keyColor(0));
  assert.ok(rows.some((s, i) => s === '420' && +rows[i + 1] === c), 'SOLID gerçek renk grubu');
  assert.ok(rows.includes('E-AYD-LVK') && rows.includes('E-AYD-RENK'));
  assert.ok(rows.includes('cd/klm'));
});

// ---------------------------------------------------------------- 3B ağlar

test('ızgara ağı: düğüm başına köşe, tam hücre 2 üçgen, 3 köşeli hücre 1 üçgen; köşe renkleri 0…1', () => {
  const S = makeScale({ min: 0, max: 1, palette: 'gri' });
  const F = field(3, 2, () => 1, { mask: (i, j) => (i === 2 && j === 1 ? 0 : 1) });
  const m = fieldMesh(F, S, { z: 7, xf: (x, y) => [-y, x] });
  assert.equal(m.positions.length, 5 * 3);
  assert.equal(m.indices.length, 3 * 3, 'hücre (0,0) 2 üçgen + hücre (1,0) 1 üçgen');
  assert.deepEqual(Array.from(m.positions.subarray(0, 3)), [-0.5, 0.5, 7]);
  near(m.colors[0], 240 / 255, 1e-6);
});

test('yüzeyler: duvar normalleri içe bakar (saat yönü tersine ve saat yönünde halka); En hesabı izotrop kaynağa uyar', () => {
  const sq = [0, 0, 4, 0, 4, 4, 0, 4];
  assert.ok(signedArea(sq) > 0);
  const w = wallSurfaces(sq, { z1: 3, spacing: 1 });
  assert.equal(w.length, 4);
  assert.deepEqual(w[0].n.map((v) => Math.round(v * 1e9) / 1e9 + 0), [0, 1, 0], 'y = 0 duvarı +Y’ye (içe) bakar');
  assert.equal(w[0].nu, 4); assert.equal(w[0].nv, 3);
  const cw = [0, 0, 0, 4, 4, 4, 4, 0];
  const w2 = wallSurfaces(cw, { z1: 3 });
  assert.deepEqual(w2[0].n.map((v) => Math.round(v * 1e9) / 1e9 + 0), [1, 0, 0], 'x = 0 duvarı +X’e (içe) bakar');
  // odanın ortasında 2 m yükseklikte izotrop 1000 cd: duvar (y = 0) noktası (2, 0, 2) → En = I/d² = 1000/4
  const scene = prepareScene([{ x: 2, y: 2, z: 2, typeId: 'A' }], [{ id: 'A', ph: iso() }]);
  const vals = evalSurface(w[0], (p, n) => illuminanceAt(scene, p, measureSpec('En', { n })));
  const k = 2 * (w[0].nu + 1) + 2; // a = 2 (x = 2), b = 2 (z = 2)
  near(vals[k], 250, 1e-9);
  const s = surfaceGrid([0, 0, 0], [1, 0, 0], [0, 1, 0], { nu: 2, nv: 1 });
  assert.deepEqual(s.n, [0, 0, 1]);
  const m = surfaceMesh(s, Float64Array.from([0, 1, 2, 0, 1, 2]), makeScale({ min: 0, max: 2 }));
  assert.equal(m.positions.length, 18); assert.equal(m.indices.length, 2 * 2 * 3);
});

test('alan saklama: packField / unpackField gidiş-dönüş (Float32 duyarlılık, maske)', () => {
  const F = field(7, 5, (i, j) => 100 * i + j + 0.125, { mask: (i, j) => ((i + j) % 4 ? 1 : 0) });
  const p = packField(F);
  assert.equal(typeof p.v, 'string');
  const G = unpackField(JSON.parse(JSON.stringify(p)));
  assert.deepEqual([G.nx, G.ny, G.sx, G.ox], [7, 5, 1, 0.5]);
  for (let k = 0; k < 35; k++) {
    assert.equal(G.mask[k], F.mask[k]);
    if (F.mask[k]) near(G.values[k], F.values[k], 1e-4); else assert.ok(Number.isNaN(G.values[k]));
  }
  assert.throws(() => unpackField({ nx: 2, ny: 2, v: p.v }), /tutarsız/);
  assert.throws(() => unpackField(null), /geçersiz/);
});

// ---------------------------------------------------------------- LVK

test('birim: göreli fotometride cd/klm = I·1000/Φ_lamba; "cd" tip akı ölçeği; mutlakta dağılım akısı', () => {
  const ph = iso();
  const U = unitFactor(ph);
  near(U.f, 0.1); assert.equal(U.unit, 'cd/klm');
  near(pairValues(ph, [0, 180], { f: U.f })[0][1], 100, 1e-9, 'izotrop 100 cd/klm');
  near(unitFactor(ph, { unit: 'cd', type: { fluxScale: 2 } }).f, 2);
  // mutlak: Φ = 4π·I (izotrop) → cd/klm = 1000/(4π)
  const abs = { ...ph, absolute: true, phiLamp: null };
  near(distributionFlux(abs), 4 * Math.PI * 1000, 4 * Math.PI * 1000 * 1e-3);
  near(unitFactor(abs).f * 1000, 1000 / (4 * Math.PI), 1e-3);
  near(luminousFlux(ph), distributionFlux(ph), 20);
});

test('polar veri: γ = 0 aşağıda, ilk C sağda; izotropta eğri daire; eksen 1–2–5 adımlı', () => {
  const P = polarData(iso());
  assert.equal(P.curves.length, 2); assert.equal(P.curves[0].label, 'C0 – C180');
  assert.equal(P.Imax, 100); assert.equal(P.axis.max, 100); assert.deepEqual(P.axis.rings, [20, 40, 60, 80, 100]);
  for (const [x, y] of P.curves[0].pts) near(Math.hypot(x, y), 1, 1e-9);
  const pts = P.curves[0].pts, n = pts.length;
  near(pts[0][1], 1, 1e-12, 'başlangıç: sol yarı γ = 180 (yukarı)');
  const mid = pts[n / 2]; // ikinci yarının ilk noktası: C0, γ = 0 near(mid[0], 0, 1e-12); near(mid[1], -1, 1e-12);
  // asimetrik: sağ yarı (C0) sol yarıdan (C180) güçlü
  const A = polarData(asym());
  const v = A.curves[0].values.find((q) => q[0] === 30);
  near(v[1], 300 * Math.cos(30 * D), 2e-3, 'C0, γ = 30');
  near(v[2], 100 * Math.cos(30 * D), 2e-3, 'C180, γ = 30');
  const right = A.curves[0].pts.filter(([x]) => x > 1e-9), left = A.curves[0].pts.filter(([x]) => x < -1e-9);
  assert.ok(Math.max(...right.map(([x]) => x)) > Math.max(...left.map(([x]) => -x)));
  assert.deepEqual(niceAxis(870), { max: 1000, step: 200, rings: [200, 400, 600, 800, 1000] });
  assert.deepEqual(parsePairs('0-180; 90/270; 45'), [[0, 180], [90, 270], [45, 225]]);
  assert.deepEqual(parsePairs(''), [[0, 180], [90, 270]]);
});

test('polar SVG: iki eğri yolu, halkalar, birim, açıklama; dosyadan gelen başlık kaçışlı', () => {
  const P = polarData(cosLdt());
  const svg = polarSvg(P, { title: 'Armatür <"A&B">', subtitle: 'EULUMDAT' });
  assert.match(svg, /^<svg xmlns="http:\/\/www.w3.org\/2000\/svg"/); assert.match(svg, /<\/svg>$/);
  assert.equal((svg.match(/<path /g) || []).length, 2);
  assert.equal((svg.match(/<circle /g) || []).length, P.axis.rings.length);
  assert.match(svg, /cd\/klm/); assert.match(svg, /C0 – C180/); assert.match(svg, /C90 – C270/);
  assert.match(svg, /Armatür &lt;&quot;A&amp;B&quot;&gt;/);
  assert.doesNotMatch(svg, /<"A&B">/);
  assert.match(svg, /stroke-dasharray="6 4"/, 'ikinci eğri kesikli');
  assert.match(svg, />90°</);
});

test('kartezyen veri ve SVG: x = ±γ, ikinci C negatif yanda', () => {
  const P = cartesianData(asym(), { gMax: 90 });
  const c = P.curves[0];
  near(c.pts[0][0], -90); near(c.pts.at(-1)[0], 90);
  const at = (x) => c.pts.find((p) => Math.abs(p[0] - x) < 1e-9)[1];
  near(at(30), 300 * Math.cos(30 * D), 2e-3); near(at(-30), 100 * Math.cos(30 * D), 2e-3);
  const svg = cartesianSvg(P, { title: 'x' });
  assert.equal((svg.match(/<path /g) || []).length, 2);
  assert.match(svg, />90°</);
  const ents = cartesianEntities(P, { origin: [0, 0], width: 2, height: 1 });
  const pl = ents.filter((e) => e.type === 'LWPOLYLINE' && e.colorIndex !== 256);
  assert.equal(pl.length, 2);
  near(Math.min(...pl[0].vertices.map((v) => v.x)), 0); near(Math.max(...pl[0].vertices.map((v) => v.x)), 2);
});

test('polar çizim nesneleri: merkez ve yarıçap, halka CIRCLE’ları, eğri renkleri (1 kırmızı, 5 mavi), katman', () => {
  const P = polarData(iso());
  const ents = polarEntities(P, { center: [100, 50], radius: 10, title: 'A — test', lines: ['cd/klm'] });
  assert.ok(ents.every((e) => e.layer === 'E-AYD-LVK'));
  const circ = ents.filter((e) => e.type === 'CIRCLE');
  assert.deepEqual(circ.map((e) => e.radius), [2, 4, 6, 8, 10]);
  assert.ok(circ.every((e) => e.center.x === 100 && e.center.y === 50));
  const curves = ents.filter((e) => e.type === 'LWPOLYLINE');
  assert.deepEqual(curves.map((e) => e.colorIndex), [1, 5]);
  for (const v of curves[0].vertices) near(Math.hypot(v.x - 100, v.y - 50), 10, 1e-9);
  const texts = ents.filter((e) => e.type === 'TEXT').map((e) => e.text);
  for (const t of ['0°', '90°', '180°', 'cd/klm', 'A — test', '100']) assert.ok(texts.includes(t), t);
});

// ---------------------------------------------------------------- koni diyagramı

test('koni: I = I0·cos γ → γ½ = 60°, D = 2h·tan 60°, E(0) = I0/h²', () => {
  const ph = cosLdt(); // I0 = 300 cd/klm · 1 klm = 300 cd
  near(dropAngle(ph, 0), 60, 0.15, 'doğrusal enterpolasyon (10° ızgara) toleransı');
  const cd = coneDiagram(ph, { heights: [2, 4] });
  near(cd.I0, 300, 1e-9);
  near(cd.rows[0].E0, 75, 1e-9); near(cd.rows[1].E0, 18.75, 1e-9);
  near(cd.rows[0].D[0], 2 * 2 * Math.tan(cd.half[0].gHalf * D), 1e-12);
  near(cd.rows[0].D[0], 4 * Math.sqrt(3), 0.05);
  assert.equal(dropAngle(iso(), 0), null, 'izotropta düşmez');
  const svg = coneSvg(cd, { title: 'koni' });
  assert.match(svg, /D = 2·h·tan γ½/); assert.match(svg, /75/);
});

// ---------------------------------------------------------------- fotometrik katı

test('fotometrik katı: izotropta birim küre, nadir köşesi (0,0,−1); kosinüste γ = 90° yarıçap 0', () => {
  const S = photometricSolid(iso(), { dC: 30, dG: 30 });
  assert.equal(S.nC, 12); assert.equal(S.nG, 6);
  assert.equal(S.positions.length, 13 * 7 * 3); assert.equal(S.indices.length, 12 * 6 * 6);
  for (let k = 0; k < S.positions.length; k += 3) near(Math.hypot(S.positions[k], S.positions[k + 1], S.positions[k + 2]), 1, 1e-6);
  assert.deepEqual(Array.from(S.positions.subarray(0, 3)).map((v) => Math.round(v * 1e6) / 1e6 + 0), [0, 0, -1]);
  const C = photometricSolid(cosLdt(), { dC: 30, dG: 30 });
  const k90 = 3 * 13; // γ = 90° satırı, C = 0
  near(Math.hypot(C.positions[k90 * 3], C.positions[k90 * 3 + 1], C.positions[k90 * 3 + 2]), 0, 1e-6);
  const col = solidColors(C);
  assert.equal(col.length, C.values.length * 3);
  assert.ok(col.every((v) => v >= 0 && v <= 1));
});

test('fotometrik katı yerleşimi illum.js duruşuyla tutarlı: yerel (C, γ) → dünya → localAngles aynı açıları verir', () => {
  for (const [tilt, roll, rot, s] of [[0, 0, 0, 1], [20, 0, 30, 1], [0, 15, -40, 1], [10, 5, 60, -1]]) {
    const prep = prepareInstance({ x: 1, y: 2, z: 3, rotZ: rot * D, tilt: tilt * D, roll: roll * D, s }, { id: 'A', ph: iso() });
    const C = 40, g = 35;
    const loc = new Float32Array([Math.sin(g * D) * Math.cos(C * D), Math.sin(g * D) * Math.sin(C * D), -Math.cos(g * D)]);
    const w = placeSolid(loc, { R: prep.R, at: [1, 2, 3], scale: 2, s: prep.s });
    const a = localAngles(prep, w[0] - 1, w[1] - 2, w[2] - 3);
    near(a.C, C, 1e-4, `C (eğim ${tilt}, yanal ${roll}, s ${s})`); near(a.gamma, g, 1e-4, 'γ');
  }
});

// ---------------------------------------------------------------- izolüks

test('Chaikin: açık eğride uçlar korunur, kapalı kare köşeleri kesilir, nokta sayısı ikiye katlanır', () => {
  const open = chaikin([[0, 0], [1, 0], [1, 1]], false, 1);
  assert.deepEqual(open, [[0, 0], [0.25, 0], [0.75, 0], [1, 0.25], [1, 0.75], [1, 1]]);
  const sq = chaikin([[0, 0], [2, 0], [2, 2], [0, 2]], true, 1);
  assert.equal(sq.length, 8);
  assert.ok(!sq.some(([x, y]) => (x === 0 || x === 2) && (y === 0 || y === 2)), 'köşe noktası kalmaz');
  assert.ok(polyLength(sq, true) < 8);
  assert.equal(chaikin([[0, 0], [1, 1]], false, 3).length, 2, 'iki noktalı çizgi değişmez');
});

test('otomatik düzeyler: yuvarlak adımlar + Ē + 0,6·Ē; özel düzeye yakın yuvarlak düzey atılır', () => {
  const L = autoLevels({ Emin: 120, Emax: 620, Eavg: 400 });
  const kinds = Object.fromEntries(L.map((l) => [l.kind === 'nice' ? l.level : l.kind, l.level]));
  near(kinds.avg, 400); near(kinds.uni, 240);
  assert.ok(!L.some((l) => l.kind === 'nice' && l.level === 400), '400 yuvarlak düzeyi Ē ile çakışır');
  assert.ok(L.every((l, i) => i === 0 || l.level > L[i - 1].level));
  assert.ok(L.every((l) => l.level > 120 && l.level < 620));
  assert.equal(autoLevels({ Emin: 5, Emax: 5, Eavg: 5 }).length, 0);
  assert.ok(!autoLevels({ Emin: 300, Emax: 600, Eavg: 450 }).some((l) => l.kind === 'uni'), '0,6·Ē = 270 < Emin');
});

test('etiket yerleri ve boşluklar: okunur açı, toplam uzunluk = L − n·boşluk, kapalı eğride dikiş birleşir', () => {
  near(readableAngle(Math.PI), 0, 1e-12); near(readableAngle(-Math.PI / 2), Math.PI / 2, 1e-12); near(readableAngle(0.3), 0.3, 1e-12);
  const line = [[0, 0], [10, 0]];
  const sp = labelSpots(line, false, { spacing: 4, gap: 1 });
  assert.equal(sp.length, 2); near(sp[0].x, 2.5); near(sp[1].x, 7.5); near(sp[0].rot, 0);
  const rev = labelSpots([[10, 0], [0, 0]], false, { spacing: 20, gap: 1 });
  near(rev[0].rot, 0, 1e-12, 'ters yönlü çizgide yazı baş aşağı olmaz');
  const pieces = cutGaps(line, false, sp, 1);
  assert.equal(pieces.length, 3);
  near(pieces.reduce((s, p) => s + polyLength(p), 0), 8, 1e-9);
  const ring = [[0, 0], [4, 0], [4, 4], [0, 4]];
  const rs = labelSpots(ring, true, { spacing: 8, gap: 1 });
  assert.equal(rs.length, 2);
  const rp = cutGaps(ring, true, rs, 1);
  assert.equal(rp.length, 2, 'başlangıç noktasından geçen parça birleşti');
  near(rp.reduce((s, p) => s + polyLength(p), 0), 14, 1e-9);
  assert.deepEqual(labelSpots([[0, 0], [1, 0]], false, { gap: 1 }), [], 'kısa eğri etiketlenmez');
  const p = pointAt(ring, 5, true); near(p.x, 4); near(p.y, 1);
});

test('izolüks nesneleri: radyal alanda eş aydınlık daireleri, döndürülmüş etiketler, düzey rengi ve Ē kalınlığı', () => {
  // E = 1000 − 100·r (merkez (5,5)); 500 lx eğrisi r = 5 dairesi değil, 300 lx r = 7 sınır dışı; 700 → r = 3
  const ring = [0, 0, 10, 0, 10, 10, 0, 10];
  const F = gridField(ring, 0.25);
  for (let j = 0; j < F.ny; j++) for (let i = 0; i < F.nx; i++) F.values[j * F.nx + i] = 1000 - 100 * Math.hypot(F.ox + F.sx * i - 5, F.oy + F.sy * j - 5);
  const C = isolines(F, [700, 800]).map((c, i) => ({ ...c, kind: i === 0 ? 'avg' : 'nice' }));
  assert.equal(C[0].lines.length, 1); assert.ok(C[0].lines[0].closed);
  const S = makeScale({ min: 0, max: 1000, palette: 'inferno' });
  const ents = contourEntities(C, { textHeight: 0.2, smooth: 2, spacing: 5, colorOf: (v) => S.color(v) });
  const pl = ents.filter((e) => e.type === 'LWPOLYLINE'), tx = ents.filter((e) => e.type === 'TEXT');
  assert.ok(pl.length >= 2 && tx.length >= 2);
  assert.ok(tx.some((t) => t.text === '700') && tx.some((t) => t.text === '800'));
  assert.ok(tx.every((t) => t.rotation > -Math.PI / 2 - 1e-9 && t.rotation <= Math.PI / 2 + 1e-9));
  const p700 = pl.filter((e) => e.color === rgbInt(S.color(700)));
  assert.ok(p700.length >= 1 && p700.every((e) => e.lineweight === 50 && e.colorIndex === 257));
  // yumuşatılmış eğri noktaları r = 3 dairesine yakın (ızgara aralığı mertebesinde)
  for (const e of p700) for (const v of e.vertices) near(Math.hypot(v.x - 5, v.y - 5), 3, 0.08);
  // etiket noktası eğri üzerinde ve boşluk bırakılmış: etiket merkezine en yakın çizgi noktası ≥ boşluğun yarısının biraz altı
  const t = tx.find((q) => q.text === '700');
  near(Math.hypot(t.startPoint.x - 5, t.startPoint.y - 5), 3, 0.08);
  const dmin = Math.min(...p700.flatMap((e) => e.vertices.map((v) => Math.hypot(v.x - t.startPoint.x, v.y - t.startPoint.y))));
  assert.ok(dmin > 0.2, `etiket boşluğu (${dmin})`);
  // etiketsiz ve kesmesiz: kapalı tek çoklu çizgi
  const plain = contourEntities(C.slice(0, 1), { labels: false, smooth: 0 });
  assert.equal(plain.length, 1); assert.equal(plain[0].flag, 1); assert.equal(plain[0].colorIndex, 256);
});
