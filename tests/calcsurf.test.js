// Hesap yüzeyleri + EN 12464-1 ızgarası + görev alanı / yakın çevre / arka plan (src/light/calcsurf.js) testleri.
// Beklenen değerler elle türetilmiştir (bkz. docs/features/calcsurf.md); fotometri verisi sentetiktir.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  gridSpacingEN12464, gridCounts, surfaceGrid, horizontalSurface, verticalSurface, inclinedSurface, evalSurface, surfaceStats,
  deriveSurroundings, surroundRequirement, taskRequirements, checkStats, validateRules, normalizeRules, DEFAULT_RULES, DEFAULT_RULES_JSON,
  sanitizeSurfDef, encodeSurfDef, decodeSurfDef, surfaceFromDef, taskSurfaces, pointInLoops, distToLoops, loopsArea, flattenLoop, flatArea,
  surfaceMeasure, toWorld, toLocal, growLoops,
} from '../src/light/calcsurf.js';
import { prepareInstance, illuminanceAt, measureSpec } from '../src/light/illum.js';
import { loopArea } from '../src/region.js';

const near = (a, b, tol = 1e-9, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} beklenen ${b}, bulunan ${a}`);
const rect = (x0, y0, x1, y1) => [x0, y0, x1, y0, x1, y1, x0, y1];
const rectB = (x0, y0, x1, y1) => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
/** İzotrop I [cd] fotometri (mutlak) */
const isoPh = (I) => ({ format: 'test', sym: 'rot', planes: [{ a: 0, v: [I, I] }], pa: [0], gAngles: [0, 180], absolute: true, info: {}, warnings: [] });
const lum = (x, y, z, I = 1000) => prepareInstance({ x, y, z }, { id: 'T', ph: isoPh(I) });

// ---------------------------------------------------------------- ızgara formülü

test('EN 12464-1 p = 0,2·5^log10(d): d = 5 / 10 / 25 / 50 / 100 m kontrol değerleri ve 10 m üst sınırı', () => {
  // elle: 5^log10(d) = d^log10(5) = d^0,69897
  near(gridSpacingEN12464(5), 0.2 * 5 ** 0.69897000433, 1e-9, 'd=5');
  near(gridSpacingEN12464(5), 0.616, 0.001);
  near(gridSpacingEN12464(10), 1.0, 1e-12);
  near(gridSpacingEN12464(25), 1.897, 0.001);
  near(gridSpacingEN12464(50), 3.080, 0.001);
  near(gridSpacingEN12464(100), 5.0, 1e-9);
  near(gridSpacingEN12464(1), 0.2, 1e-12);
  near(gridSpacingEN12464(0.1), 0.04, 1e-12);
  // d = 1000 → 25 m hesaplanır, üst sınır 10 m
  near(gridSpacingEN12464(1000), 10, 1e-12);
  assert.throws(() => gridSpacingEN12464(0), /d > 0/);
  assert.throws(() => gridSpacingEN12464(NaN), /d > 0/);
  // kural tablosundan katsayılar
  const R = normalizeRules({ izgara: { katsayi: 0.1, p_ust_sinir_m: 2 } });
  near(gridSpacingEN12464(10, R), 0.5, 1e-12);
  near(gridSpacingEN12464(1000, R), 2, 1e-12);
});

test('hücre sayısı: n = ⌈L/p⌉, hücre ≤ p; en/boy oranı ≤ 2 için büyük hücreli yön sıklaştırılır', () => {
  let g = gridCounts(9, 4, 0.9290025);
  assert.deepEqual([g.nu, g.nv], [10, 5]);
  near(g.su, 0.9, 1e-12); near(g.sv, 0.8, 1e-12);
  // ince şerit: 10 × 0,4, p = 1 → nv = 1 (0,4), nu = 10 (1,0) oran 2,5 > 2 → nu = ⌈10/0,8⌉ = 13
  g = gridCounts(10, 0.4, 1);
  assert.deepEqual([g.nu, g.nv], [13, 1]);
  assert.ok(g.ratio <= 2 + 1e-12 && g.su <= 1 && g.sv <= 1);
  // tam bölünme: 10 m, p = 1 → 10 hücre (kayan nokta ⌈10.000000001⌉ = 11 olmamalı)
  g = gridCounts(10, 10, 1);
  assert.deepEqual([g.nu, g.nv], [10, 10]);
  // oran kuralı tablodan
  g = gridCounts(10, 0.4, 1, { maxRatio: 3 });
  assert.deepEqual([g.nu, g.nv], [10, 1]);
  assert.throws(() => gridCounts(0, 1, 1), /sıfır/);
});

test('10 × 5 m mahal, 0,5 m kenar bandı: d = 9 m, p = 0,929 m, 10 × 5 hücre (0,9 × 0,8), ilk nokta (0,95; 0,90)', () => {
  const s = horizontalSurface({ loops: [rect(0, 0, 10, 5)], z: 0.8, edgeBand: 0.5 });
  const g = surfaceGrid(s);
  near(g.d, 9, 1e-12); near(g.pEN, 0.2 * 5 ** Math.log10(9), 1e-12);
  assert.deepEqual([g.nu, g.nv], [10, 5]);
  assert.equal(g.pts.length, 50);
  near(g.pts[0].x, 0.95, 1e-12); near(g.pts[0].y, 0.9, 1e-12); near(g.pts[0].z, 0.8, 1e-12);
  for (const p of g.pts) assert.ok(p.x >= 0.5 && p.x <= 9.5 && p.y >= 0.5 && p.y <= 4.5);
  assert.equal(g.auto, true); assert.equal(g.exceeds, false); assert.ok(g.ratio <= 2);
  // kullanıcı aralığı p'yi aşarsa işaretlenir
  const g2 = surfaceGrid(s, { spacing: 2 });
  assert.equal(g2.exceeds, true); assert.equal(g2.auto, false);
  assert.deepEqual([g2.nu, g2.nv], [5, 2]);
  // bant alandan genişse hata
  assert.throws(() => surfaceGrid(horizontalSurface({ loops: [rect(0, 0, 1, 0.8)], edgeBand: 0.5 })), /Kenar bandı/);
});

test('görev alanı 2 × 1 m (bant yok): p = 0,2·5^log10(2) = 0,3247 → 7 × 4 hücre', () => {
  const s = horizontalSurface({ loops: [rect(3, 2, 5, 3)], z: 0.75, role: 'task' });
  const g = surfaceGrid(s);
  near(g.pEN, 0.2 * 5 ** Math.log10(2), 1e-12);
  assert.deepEqual([g.nu, g.nv], [7, 4]);
  assert.equal(g.pts.length, 28);
  near(g.su, 2 / 7, 1e-12); near(g.sv, 0.25, 1e-12);
});

test('L biçimli çokgende yalnız içteki hücre merkezleri; bant çokgen sınırına göre', () => {
  const L = [0, 0, 6, 0, 6, 2, 2, 2, 2, 6, 0, 6];
  const s = horizontalSurface({ loops: [L], align: 0 });
  const g = surfaceGrid(s, { spacing: 1 });
  assert.equal(g.pts.length, 6 * 2 + 2 * 4); // 12 + 8 = 20 hücre (alan 20 m²)
  near(loopsArea(s.loops), 20, 1e-9);
  const gb = surfaceGrid(s, { spacing: 0.5, edgeBand: 0.5 });
  for (const p of gb.pts) assert.ok(distToLoops(p.u, p.v, s.loops) >= 0.5 - 1e-9);
  assert.ok(gb.pts.some((p) => p.x > 4 && p.y < 2)); // kol içinde nokta kalır
});

test('armatürler ızgara noktalarına denk gelirse hücre sayısı artırılır (↔)', () => {
  const s = horizontalSurface({ loops: [rect(0, 0, 4, 4)], align: 0 });
  const g0 = surfaceGrid(s, { avoidLum: false });
  assert.deepEqual([g0.nu, g0.nv], [8, 8]); // p = 0,527 → 0,5 m hücre, noktalar 0,25 + k·0,5
  const lumPts = [[0.75, 0.75, 3], [2.75, 0.75, 3], [0.75, 2.75, 3], [2.75, 2.75, 3]];
  const g = surfaceGrid(s, { lumPts });
  assert.equal(g.shifted, true);
  assert.deepEqual([g.nu, g.nv], [9, 9]);
  assert.ok(g.su <= g.pEN);
  // armatür noktalar arasındaysa kaydırma yok
  const g2 = surfaceGrid(s, { lumPts: [[1, 1, 3], [3, 1, 3], [1, 3, 3], [3, 3, 3]] });
  assert.equal(g2.shifted, false);
});

// ---------------------------------------------------------------- yüzey türleri

test('düşey yüzey: (0,0)→(4,0) doğrusu, 0…3 m; normal sağ taraf (−y); Eperp elle hesapla aynı', () => {
  const s = verticalSurface({ p0: [0, 0], p1: [4, 0], z0: 0, z1: 3 });
  assert.deepEqual(s.N.map((v) => +v.toFixed(12)), [0, -1, 0]);
  near(loopsArea(s.loops), 12, 1e-9);
  const L = lum(2, -1, 2.5);
  const r = evalSurface(s, [L]);
  assert.equal(r.measure, 'Eperp');
  const g = r.grid;
  near(g.d, 4, 1e-12);
  // nokta değeri: E = I·cos θ / d², cos θ = (1 m) / d (normal −y, armatür y = −1'de)
  g.pts.forEach((p, k) => {
    near(p.y, 0, 1e-12); assert.ok(p.z > 0 && p.z < 3);
    const d2 = (p.x - 2) ** 2 + 1 + (p.z - 2.5) ** 2;
    near(r.values[k], (1000 * (1 / Math.sqrt(d2))) / d2, 1e-9);
  });
  // ters yüz: armatür arkada → 0
  const sf = verticalSurface({ p0: [0, 0], p1: [4, 0], z0: 0, z1: 3, flip: true });
  assert.equal(evalSurface(sf, [L]).stats.Emax, 0);
  assert.throws(() => verticalSurface({ p0: [0, 0], p1: [0, 0] }), /uzunluğu sıfır/);
  assert.throws(() => verticalSurface({ p0: [0, 0], p1: [1, 0], z0: 2, z1: 1 }), /üst kot/);
});

test('eğik yüzey: 30° eğim, gerçek alan = plan alanı / cos 30°, normal (−sin30, 0, cos30)', () => {
  const s = inclinedSurface({ loops: [rect(0, 0, 4, 2)], z0: 1, slope: 30, az: 0 });
  near(loopsArea(s.loops), 8 / Math.cos(Math.PI / 6), 1e-9);
  near(s.N[0], -0.5, 1e-12); near(s.N[1], 0, 1e-12); near(s.N[2], Math.cos(Math.PI / 6), 1e-12);
  const g = surfaceGrid(s);
  for (const p of g.pts) near(p.z, 1 + Math.tan(Math.PI / 6) * p.x, 1e-9);
  // ölçü: yüzeye dik; tek nokta elle
  const L = lum(2, 1, 5);
  const r = evalSurface(s, [L], { grid: g });
  const p = g.pts[0];
  const w = [2 - p.x, 1 - p.y, 5 - p.z], d = Math.hypot(...w);
  near(r.values[0], (1000 * Math.max(0, (w[0] * s.N[0] + w[1] * s.N[1] + w[2] * s.N[2]) / d)) / (d * d), 1e-9);
  // eğim 0 → yatay ile aynı
  const s0 = inclinedSurface({ loops: [rect(0, 0, 4, 2)], z0: 1, slope: 0 });
  near(s0.N[2], 1, 1e-12);
  assert.throws(() => inclinedSurface({ loops: [rect(0, 0, 4, 2)], slope: 90 }), /89,9/);
});

test('yatay yüzey: tavana bakan (aşağı) Eh↓; yerel ↔ dünya dönüşümü; döndürülmüş oda ızgarası kenara hizalı', () => {
  const dn = horizontalSurface({ loops: [rect(0, 0, 2, 2)], z: 3, facing: 'down' });
  assert.equal(surfaceMeasure(dn).label, 'Eh↓');
  const up = horizontalSurface({ loops: [rect(0, 0, 2, 2)], z: 0 });
  assert.equal(surfaceMeasure(up).label, 'Eh');
  // 30° döndürülmüş 6 × 3 m dikdörtgen: ızgara kenarlara hizalı → d = 6 (döndürülmemiş kutuda olsaydı farklı)
  const a = Math.PI / 6, c = Math.cos(a), sn = Math.sin(a);
  const pts = [[0, 0], [6, 0], [6, 3], [0, 3]].flatMap(([x, y]) => [x * c - y * sn + 10, x * sn + y * c + 5]);
  const s = horizontalSurface({ loops: [pts], z: 0.8 });
  const g = surfaceGrid(s);
  near(g.Lu, 6, 1e-9); near(g.Lv, 3, 1e-9);
  assert.equal(g.pts.length, g.nu * g.nv);
  const q = toWorld(s, 1, 2);
  const [u, v] = toLocal(s, q);
  near(u, 1, 1e-12); near(v, 2, 1e-12);
});

test('düzlemsel olmayan ya da sıfır alanlı yüzey reddedilir', async () => {
  const { surfaceFromLoops3D } = await import('../src/light/calcsurf.js');
  assert.throws(() => surfaceFromLoops3D([[[0, 0, 0], [1, 0, 0], [1, 1, 1], [0, 1, 0]]]), /düzlemsel değil/);
  assert.throws(() => surfaceFromLoops3D([[[0, 0, 0], [1, 0, 0], [2, 0, 0]]]), /sıfır/);
  assert.throws(() => horizontalSurface({ loops: [] }), /kapalı halka/);
});

// ---------------------------------------------------------------- istatistikler ve hesap

test('istatistik: Em aritmetik ortalama, Uo = Emin/Em, g2 = Emin/Emax, L = ρ·E/π', () => {
  const st = surfaceStats([100, 200, 300], { rho: 0.5 });
  assert.equal(st.n, 3);
  near(st.Em, 200); near(st.Emin, 100); near(st.Emax, 300); near(st.Uo, 0.5); near(st.g2, 1 / 3, 1e-12);
  near(st.Lm, (0.5 * 200) / Math.PI, 1e-12);
  const z = surfaceStats([0, 0]);
  assert.equal(z.Uo, 0); assert.equal(z.g2, 0); assert.equal(z.Lm, undefined);
  assert.throws(() => surfaceStats([]), /değer yok/);
});

test('tek izotrop armatür, 4 × 4 m yüzey: noktalar illum.js ile birebir; Emax merkeze en yakın noktada', () => {
  const s = horizontalSurface({ loops: [rect(-2, -2, 2, 2)], z: 0, align: 0 });
  const S = [lum(0, 0, 2)];
  const r = evalSurface(s, S);
  r.grid.pts.forEach((p, k) => near(r.values[k], illuminanceAt(S, [p.x, p.y, p.z], measureSpec('Eh')), 1e-12));
  // merkeze en yakın nokta: E = I·cos³γ/h²
  const best = r.grid.pts.reduce((a, p) => (Math.hypot(p.x, p.y) < Math.hypot(a.x, a.y) ? p : a));
  const cg = 2 / Math.hypot(best.x, best.y, 2);
  near(r.stats.Emax, (1000 * cg ** 3) / 4, 1e-9);
  near(r.area, 16, 1e-9);
  near(r.stats.Uo, r.stats.Emin / r.stats.Em, 1e-12);
  near(r.stats.g2, r.stats.Emin / r.stats.Emax, 1e-12);
});

// ---------------------------------------------------------------- görev alanı çevresi

test('yakın çevre / arka plan: 2 × 1 görev alanı, mahal yok — alanlar Minkowski bağıntısıyla', () => {
  const r = deriveSurroundings([rect(2, 2, 4, 3)], null, { band: 0.5, bg: 3 });
  // (görev ⊕ r) alanı = A + P·r + π·r²; A = 2, P = 6
  const grown = (rr) => 2 + 6 * rr + Math.PI * rr * rr;
  const area = (loops) => loops.reduce((s, l) => s + loopArea(l), 0);
  near(area(r.surround), grown(0.5) - 2, 1e-6);
  near(area(r.background), grown(3.5) - grown(0.5), 1e-6);
  assert.equal(r.surround.length, 2); // dış halka + görev deliği
  // düz halkaya çevrilince (yaylar ≤ 10°) alan %1'den az sapar
  const flat = r.surround.map((l) => flattenLoop(l));
  near(loopsArea(flat), grown(0.5) - 2, 0.01 * (grown(0.5) - 2));
});

test('yakın çevre / arka plan mahal sınırıyla kırpılır; duvara dayalı görev alanı', () => {
  const room = [rect(0, 0, 10, 5)];
  const r = deriveSurroundings([rect(0, 0, 2, 1)], room, { band: 0.5, bg: 3 });
  const area = (loops) => loops.reduce((s, l) => s + loopArea(l), 0);
  // köşedeki görev alanı: yakın çevre = çeyrek bant (iki kenar + çeyrek daire)
  near(area(r.surround), 2 * 0.5 + 1 * 0.5 + (Math.PI * 0.25) / 4, 1e-6);
  for (const l of [...r.surround, ...r.background]) for (const p of l) assert.ok(p.x >= -1e-9 && p.y >= -1e-9 && p.x <= 10 + 1e-9 && p.y <= 5 + 1e-9);
  // mahal dışı görev alanı hata verir
  assert.throws(() => deriveSurroundings([rect(20, 20, 21, 21)], room), /mahal sınırının dışında/);
  // bant 0: çevre yok
  const z = deriveSurroundings([rect(2, 2, 4, 3)], room, { band: 0, bg: 0 });
  assert.equal(z.surround.length, 0); assert.equal(z.background.length, 0);
  assert.ok(growLoops([rect(0, 0, 1, 1)], 0).length === 1);
});

test('gereksinim ilişkileri: yakın çevre tablosu, arka plan = 1/3, Uo 0,40 / 0,10', () => {
  const req = (E) => surroundRequirement(E).Em;
  assert.equal(req(1000), 500);
  assert.equal(req(750), 500);
  assert.equal(req(500), 300);
  assert.equal(req(400), 200);
  assert.equal(req(300), 200);
  assert.equal(req(200), 200); // "gorev"
  assert.equal(req(150), 150);
  assert.equal(surroundRequirement(500).Uo, 0.4);
  const T = taskRequirements({ Em: 500, Uo: 0.6 });
  assert.deepEqual(T.task, { Em: 500, Uo: 0.6 });
  assert.equal(T.surround.Em, 300);
  near(T.background.Em, 100, 1e-9);
  assert.equal(T.background.Uo, 0.1);
  const none = taskRequirements({});
  assert.equal(none.surround.Em, null); assert.equal(none.background.Em, null);
  // denetim
  const c = checkStats({ Em: 480, Uo: 0.65 }, { Em: 500, Uo: 0.6 });
  assert.deepEqual(c.map((x) => [x.key, x.ok]), [['Em', false], ['Uo', true]]);
  assert.deepEqual(checkStats({ Em: 500, Uo: 0.6 }, { Em: 500, Uo: 0.6 }).map((x) => x.ok), [true, true]);
  assert.deepEqual(checkStats({ Em: 1, Uo: 1 }, { Em: null, Uo: null }), []);
});

test('kural JSON doğrulama: örnek tablo geçerli ve doğrulanmamış; hatalı alanlar bildirilir', () => {
  const ok = validateRules(DEFAULT_RULES_JSON);
  assert.deepEqual(ok.errors, []);
  assert.equal(ok.rules.verified, false);
  assert.equal(DEFAULT_RULES.grid.edgeBand, 0.5);
  assert.equal(DEFAULT_RULES.surround.band, 0.5);
  assert.equal(DEFAULT_RULES.background.band, 3);
  assert.ok(DEFAULT_RULES.profiles.every((p) => p.sample)); // programla gelen profiller kurgusal örnek
  const bad = validateRules({ izgara: { katsayi: -1, en_boy_orani_ust: 0.5 }, yakin_cevre: { Uo_alt: 2, tablo: [{ gorev_Em_alt: 'x', Em: 5 }] }, profiller: [{ Em: 0 }] });
  assert.ok(bad.errors.length >= 5, bad.errors.join('; '));
  assert.ok(validateRules(null).errors.length === 1);
  // kullanıcı tablosu: sıralama ve 'gorev'
  const R = normalizeRules({ yakin_cevre: { tablo: [{ gorev_Em_alt: 0, Em: 'gorev' }, { gorev_Em_alt: 1000, Em: 700 }] } });
  assert.equal(surroundRequirement(1200, R).Em, 700);
  assert.equal(surroundRequirement(800, R).Em, 800);
});

// ---------------------------------------------------------------- tanım (_calcsurf) ve çizimden yüzey

test('_calcsurf tanımı: temizleme, kısa XDATA dizgisi, geri okuma', () => {
  const d = sanitizeSurfDef({ r: 'surround', o: 'x', z: '0,8', s: -1, b: 0.5, m: 'Ez', n: '  Masa {1}  ', E: 500, U: 2, rm: 'bad uid!', f: -1, extra: 1 });
  assert.equal(d.r, 'free'); assert.equal(d.o, 'h'); assert.equal(d.z, undefined); // '0,8' sayı değil
  assert.equal(d.s, undefined); assert.equal(d.b, 0.5); assert.equal(d.m, 'Ez'); assert.equal(d.n, 'Masa 1'); assert.equal(d.E, 500);
  assert.equal(d.U, undefined); assert.equal(d.rm, undefined); assert.equal(d.f, -1); assert.equal(d.extra, undefined);
  assert.equal(sanitizeSurfDef({ o: 'v' }).h, 3);
  assert.equal(sanitizeSurfDef(null), null);
  const long = encodeSurfDef({ r: 'task', o: 'h', z: 0.85, n: 'x'.repeat(40), p: 'y'.repeat(24), rm: 'a'.repeat(64), E: 500, U: 0.6, sb: 0.5, bg: 3, s: 0.25, rho: 0.5, m: 'Ehs' });
  assert.ok(long.length <= 250, String(long.length));
  const back = decodeSurfDef(long);
  assert.equal(back.r, 'task'); assert.equal(back.E, 500); assert.equal(back.rm, 'a'.repeat(64));
  assert.equal(decodeSurfDef('{bozuk'), null);
});

test('surfaceFromDef: çizim biriminden (mm) yatay / düşey / eğik yüzey; mahal rolünde kenar bandı', () => {
  const toM = 0.001;
  const loops = [rectB(0, 0, 10000, 5000)];
  const room = surfaceFromDef({ r: 'room', o: 'h', z: 0.8 }, { loops }, { toM });
  assert.equal(room.edgeBand, 0.5);
  const g = surfaceGrid(room);
  assert.deepEqual([g.nu, g.nv], [10, 5]);
  const free = surfaceFromDef({ r: 'free', o: 'h', z: 0.8 }, { loops }, { toM });
  assert.equal(free.edgeBand, 0);
  const v = surfaceFromDef({ o: 'v', z: 0.5, h: 2 }, { line: [[0, 0], [3000, 0]] }, { toM });
  assert.equal(v.orient, 'v'); near(loopsArea(v.loops), 6, 1e-9);
  const v2 = surfaceFromDef({ o: 'v', z: 0, h: 2 }, { loops: [[{ x: 0, y: 0 }, { x: 0, y: 2000 }]] }, { toM });
  near(v2.N[0], 1, 1e-12); // (0,0)→(0,2): sağ taraf +x
  const i = surfaceFromDef({ o: 'i', z: 2, sl: 45, az: 90 }, { loops: [rectB(0, 0, 2000, 2000)] }, { toM });
  near(loopsArea(i.loops), 4 * Math.SQRT2, 1e-9);
  // yaylı polyline (yarım daire uçlu): alan doğru
  const arc = surfaceFromDef({ o: 'h' }, { loops: [[{ x: 0, y: 0, b: 0 }, { x: 2000, y: 0, b: 1 }, { x: 2000, y: 2000, b: 0 }, { x: 0, y: 2000, b: 0 }]] }, { toM });
  near(loopsArea(arc.loops), 4 + Math.PI / 2, 0.01);
  assert.throws(() => surfaceFromDef({ o: 'v' }, { loops: [] }, { toM }), /iki noktalı/);
});

test('taskSurfaces: görev + yakın çevre + arka plan yüzeyleri, aynı kot ve ızgara hizası, gereksinimler', () => {
  const room = [rectB(0, 0, 10, 6)];
  const { surfaces, req } = taskSurfaces({ r: 'task', o: 'h', z: 0.75, E: 500, U: 0.6, n: 'Masa' }, { loops: [rectB(4, 2, 6, 3)] }, room);
  assert.deepEqual(surfaces.map((s) => s.role), ['task', 'surround', 'background']);
  assert.deepEqual(surfaces.map((s) => s.req.Em), [500, 300, 100]);
  assert.deepEqual(surfaces.map((s) => s.req.Uo), [0.6, 0.4, 0.1]);
  assert.equal(req.surround.Em, 300);
  for (const s of surfaces) { near(s.O[2], 0.75, 1e-12); near(s.U[0], 1, 1e-12); }
  assert.equal(surfaces[1].name, 'Masa — yakın çevre');
  // görev alanı noktaları yakın çevrede yok (delik)
  const gs = surfaceGrid(surfaces[1]);
  for (const p of gs.pts) assert.ok(!(p.x > 4 && p.x < 6 && p.y > 2 && p.y < 3));
  // arka plan mahal içinde
  const gb = surfaceGrid(surfaces[2]);
  for (const p of gb.pts) assert.ok(p.x > 0 && p.x < 10 && p.y > 0 && p.y < 6);
  assert.ok(gb.pts.every((p) => !pointInLoops(p.x, p.y, [rect(3.5, 1.5, 6.5, 3.5)]) || distToLoops(p.x, p.y, [rect(4, 2, 6, 3)]) >= 0.5 - 1e-6));
  assert.throws(() => taskSurfaces({ r: 'free', o: 'h' }, { loops: room }, null), /Görev alanı tanımı değil/);
  assert.throws(() => taskSurfaces({ r: 'task', o: 'i' }, { loops: room }, null), /yalnız yatay/);
});

test('halka yardımcıları: çift-tek kuralı (delik), yay düzleştirme, imzalı alan', () => {
  const outer = rect(0, 0, 4, 4), hole = rect(1, 1, 3, 3).reverse();
  assert.equal(pointInLoops(0.5, 0.5, [outer, hole]), true);
  assert.equal(pointInLoops(2, 2, [outer, hole]), false);
  near(loopsArea([outer, hole]), 12, 1e-12);
  near(flatArea(rect(0, 0, 2, 1)), 2, 1e-12);
  // tam daire: iki yarım yay (bulge 1)
  const circ = flattenLoop([{ x: -1, y: 0, b: 1 }, { x: 1, y: 0, b: 1 }], Math.PI / 180);
  near(flatArea(circ), Math.PI, 0.001);
  near(distToLoops(2, 2, [outer]), 2, 1e-12);
});
