// Eğimli arazide yıllık verim (src/pv/terrainyield.js ve runYield'in arazi dalı, docs/features/pvterrain.md)
// İklim serisi KURGUSALDIR; gerçek istasyon verisi değildir.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stringComps, maxKG, makeTerrainOptics } from '../src/pv/terrainyield.js';
import { buildShade, tauGroups } from '../src/pv/terrainshade.js';
import { runYield, rowDiffuseLoss, STAGES, yieldIncomplete } from '../src/pv/yield.js';
import { tablePlane } from '../src/pv/tableplane.js';
import { makeTin } from '../src/pv/terrain.js';
import { flatHorizon } from '../src/pv/horizon.js';
import { sunPosition } from '../src/pv/sun.js';

const yakin = (a, b, e, m = '') => assert.ok(Math.abs(a - b) <= e, `${m} ${a}, beklenen ${b} ± ${e}`);
const oran = (a, b, r, m = '') => yakin(a, b, r * Math.max(Math.abs(b), 1e-12), m);
const OK = { state: true, holes: { ground: 0, shade: 0, bad: 0 } };
function yerlesim(list, terrain = OK) {
  const modules = [], tables = list.map((o, id) => {
    const n = o.cols ?? 5, ids = [];
    for (let k = 0; k < n; k++) { ids.push(modules.length); modules.push({ id: modules.length, table: id }); }
    return { id, plane: tablePlane({ u0: o.u ?? 0, v0: o.v ?? 0, z0: o.z ?? 0, W: o.W ?? 10, L: 4, beta: 25, tau: o.tau ?? 0 }), cols: Math.max(1, n), lanes: 1, modules: ids };
  });
  return { tables, modules, terrain };
}
const duzTin = (z = -1) => makeTin([-9000, 9000, 9000, -9000], [-9000, -9000, 9000, 9000], [z, z, z, z], [0, 1, 2, 0, 2, 3]);
const kablo = (strings) => ({ ok: true, strings: strings.map((modules) => ({ modules })) });
const dizi = (a, n) => Array.from({ length: n }, (_, i) => a + i);
const DUZLEM = { tilt: 25, surfAz: 180, model: 'perez', albedo: 0.2, iam: 'ashrae', horizonDiffuse: false };

const W = (() => {
  const lat = 39.9, lon = 32.85, tz = 3, n = 8760, bos = () => new Float64Array(n).fill(NaN);
  const w = { source: 'csv', meta: { lat, lon, tz, elev: 900, name: 'Kurgusal' }, n, stepMin: 60, t: new Float64Array(n), ghi: new Float64Array(n), dni: bos(), dhi: bos(), tAir: new Float64Array(n), ws: new Float64Array(n).fill(2) };
  for (let i = 0; i < n; i++) {
    w.t[i] = Date.UTC(2023, 0, 1) - tz * 3600000 + i * 3600000 + 1800000;
    const cz = Math.cos((sunPosition(w.t[i], lat, lon).zenith * Math.PI) / 180);
    w.ghi[i] = cz > 0 ? 900 * cz * (0.6 + 0.05 * (i % 9)) : 0;
    w.tAir[i] = 5 + (i % 24) + (i % 13);
  }
  return w;
})();
const SIS = { simple: { Pdc_W: 100000, Pac_W: 100000 } };
const kos = (opt = {}, losses = {}, plane = {}) => runYield(W, SIS, { plane: { ...DUZLEM, ...plane }, losses }, { hourly: false, ...opt });
const kalem = (r, k) => r.waterfall.find((x) => x.key === k).loss;

test('seri bağlı farklı ışınım: en iyi k modülün akımı', () => {
  assert.deepEqual(maxKG([[12, 800], [8, 700]]), { used: 14000, total: 15200 });
  assert.deepEqual(maxKG([[4, 200], [16, 800]]), { used: 12800, total: 13600 });
  assert.deepEqual(maxKG([[20, 650]]), { used: 13000, total: 13000 }); assert.deepEqual(maxKG([]), { used: 0, total: 0 });
});

test('string dağılımı: gruplara göre sayılır, aynı dağılımlar birleşir', () => {
  const L = yerlesim([{ cols: 6 }, { v: 9, cols: 6, tau: 3 }, { v: 18, cols: 6 }]), G = tauGroups(L.tables, 180, 25);
  assert.deepEqual(stringComps(L, kablo([dizi(0, 4), [4, 5, 6, 7], [8, 9, 12, 13], [14, 15, 16, 17]]), G), [{ n: [[0, 4]], count: 2 }, { n: [[0, 2], [1, 2]], count: 2 }]);
  assert.deepEqual(stringComps(L, null, G), []); assert.deepEqual(stringComps(L, { ok: false, strings: [] }, G), []);
  // başka yerleşimin stringleri: kayıp sessizce 0 yazılmaz
  assert.throws(() => stringComps(L, kablo([[0, 1, 99]]), G), /bu yerleşime ait değil/); assert.throws(() => stringComps(L, kablo([dizi(0, 4)]), G.slice(1)), /bu yerleşime ait değil/);
});

test('ışınım: elle hesaplanmış izotropik değerler, masanın gerçek yönelimiyle', () => {
  const plane = { ...DUZLEM, model: 'isotropic', iam: 'none' }, adim = (tau, az, o = {}) => makeTerrainOptics({ shade: buildShade(yerlesim([{ tau }]), duzTin(), { azimuth: 180, beta: 25 }), shading: false, plane, ...o }).step({ sun: { zenith: 60, azimuth: az, elevation: 30 }, ghi: 500, dni: 800, dhi: 100, doy: 80, albedo: 0.2 });
  for (const [az, a, b] of [[120, 608.92, 560.15], [180, 755.32, 753.94], [240, 608.92, 654.94]]) {
    for (const [tau, e] of [[0, a], [5, b]]) { const r = adim(tau, az); for (const k of ['Gfree', 'G', 'Gsh', 'Giam']) yakin(r[k], e, 0.005, `${tau} ${az} ${k}`); assert.equal(r.elec, 1); assert.equal(r.mis, 1); assert.equal(r.hill + r.table + r.sky, 0); }
    yakin(adim(5, az, { own: false }).G, a, 0.005, 'pencerenin düzlemi');
  }
  const u = adim(0, 180, { horizon: flatHorizon(35) }); // uzak ufuk direkti kapatır, ufuksuz değer kalır
  yakin(u.Gfree, 755.32, 0.005); yakin(u.G, 100, 0.005);
});

test('gölge payları: iki masa f 0,10 ve 0,40, yaygın engelsiz', () => {
  const shade = { groups: [{ tilt: 25, az: 180, w: 1, tables: [0, 1] }], diff: new Float64Array(1), terrain: OK, modules: 2, noTin: false, at: () => ({ hill: [0], fs: [0.25], blk: [0.5] }) };
  const r = makeTerrainOptics({ shade, mode: 'bypass', plane: { ...DUZLEM, model: 'isotropic', iam: 'none' } }).step({ sun: { zenith: 60, azimuth: 180, elevation: 30 }, ghi: 500, dni: 800, dhi: 100, doy: 80, albedo: 0.2 });
  yakin(r.Gsh, 591.49, 0.005); yakin(r.table, 0.25 * 655.32, 0.005); yakin(r.Giam * r.elec, 755.32 - 0.5 * 655.32, 0.01, 'baypas: kapanan blok direktini kaybeder');
});

test('tek gruplu düz arazi: gölge aynı olunca yıllık sonuç bugünkü bağıntıyla aynı (doğrusal ve baypas)', () => {
  const L = yerlesim([0, 1, 2, 3].map((r) => (r === 3 ? { v: 18 } : { u: -4000, v: 6 * r, W: 8010, cols: 0 })));
  for (const mode of ['linear', 'bypass']) for (const nb of [1, 2]) for (const horizon of [null, flatHorizon(8)]) {
    const S = buildShade(L, duzTin(), { nb, azimuth: 180, beta: 25 });
    const shade = { ...S, at: S.direct, diff: Float64Array.of(rowDiffuseLoss(4, 25, 6)) }; // ızgarasız ve bugünkü 40 noktalı yaygın engeliyle
    const plane = { horizonDiffuse: !!horizon }, a = kos({ horizon }, { shading: { L: 4, pitch: 6, mode, nBlocks: nb } }, plane), b = kos({ horizon, terrain: makeTerrainOptics({ shade, mode, horizon, plane: { ...DUZLEM, ...plane } }) }, {}, plane);
    oran(b.annual.E_grid, a.annual.E_grid, 1e-7, `${mode} ${nb}`);
    a.waterfall.forEach((x, i) => yakin(b.waterfall[i].kWh, x.kWh, 1e-7 * a.waterfall[0].kWh, `${mode} ${x.key}`));
    assert.equal(b.complete, true); assert.equal('terrain' in a, false);
    if (mode === 'bypass') assert.ok(kalem(b, 'shadeEl') > 0);
  }
});

test('ızgaralı gölge yüzeyiyle yıllık fark küçük', () => {
  const L = yerlesim([0, 1, 2, 3].map((r) => (r === 3 ? { v: 18 } : { u: -4000, v: 6 * r, W: 8010, cols: 0 }))), S = buildShade(L, duzTin(), { azimuth: 180, beta: 25 });
  const a = kos({}, { shading: { L: 4, pitch: 6, mode: 'linear' } }), b = kos({ terrain: makeTerrainOptics({ shade: S, plane: DUZLEM }) });
  oran(b.annual.E_grid, a.annual.E_grid, 1e-3);
});

test('şelale: toplam korunur; arazi ayrıntıları kendi kalemlerinin toplamıdır', () => {
  const g = (u, v) => 0.05 * v + 0.04 * u + 2 * Math.sin(u / 15), list = [];
  for (let r = 0; r < 5; r++) for (let c = 0; c < 4; c++) { const u = c * 10.5, v = r * 7; list.push({ u, v, z: g(u, v) + 0.6, tau: (Math.atan((g(u + 10, v) - g(u, v)) / 10) * 180) / Math.PI }); }
  // güneyde 30 m ötede 9 m sırt
  const T = makeTin([-300, 300, 300, -300, 300, -300], [-30, -30, -60, -60, 100, 100], [9, 9, 0, 0, -5, -5], [0, 1, 2, 0, 2, 3, 0, 4, 1, 0, 5, 4]);
  const L = yerlesim(list), S = buildShade(L, T, { nb: 2, azimuth: 180, beta: 25 }), comps = stringComps(L, kablo(dizi(0, 10).map((k) => dizi(10 * k, 10))), S.groups);
  assert.ok(S.groups.length > 3);
  const O = makeTerrainOptics({ shade: S, comps, mode: 'bypass', plane: DUZLEM, name: 'Öneri' }), r = kos({ terrain: O }, { mismatch_pct: 1 }), x = r.terrain, E0 = r.waterfall[0].kWh;
  yakin(r.waterfall.slice(1).reduce((s, q) => s + q.loss, 0), E0 - r.annual.E_grid, 1e-6);
  assert.ok(x.hill_kWh > 0 && x.table_kWh > 0 && x.sky_kWh > 0 && x.orient_kWh > 0, JSON.stringify(x));
  yakin(x.hill_kWh + x.table_kWh + x.sky_kWh, kalem(r, 'shadeIrr'), 1e-6 * E0);
  const once = r.waterfall[STAGES.findIndex((s) => s[0] === 'degradation')].kWh;
  yakin(kalem(r, 'mismatch') - x.orient_kWh, 0.01 * once, 1e-6 * E0, 'elle girilen uyumsuzluk ayrı kalır');
  assert.equal(x.name, 'Öneri'); assert.equal(x.modules, 100); assert.equal(x.groups.length, S.groups.length); assert.equal(x.flat, null);
  assert.equal(r.complete, true); assert.ok(r.notes.some((q) => /yönelim grubunda/.test(q)));
  assert.equal(r.meta.shDiff, O.diff); assert.ok(O.diff > 0);
  // doğrusal seçenekte elektriksel gölge kalemi yoktur; gölge kapalıyken gölge kalemi de yoktur ve bu yazılır
  assert.equal(kalem(kos({ terrain: makeTerrainOptics({ shade: S, comps, plane: DUZLEM }) }), 'shadeEl'), 0);
  const k = kos({ terrain: makeTerrainOptics({ shade: S, comps, plane: DUZLEM, shading: false }) });
  assert.equal(k.terrain.hill_kWh + k.terrain.table_kWh + k.terrain.sky_kWh, 0); yakin(kalem(k, 'shadeIrr'), 0, 1e-6 * E0); assert.ok(k.notes.includes('Gölge hesaba katılmadı'));
  assert.ok(k.annual.E_grid > r.annual.E_grid);
});

test('yönelim farkı: yalnız farklı eğimli masalara yayılan stringde; gölge farkı buraya yazılmaz', () => {
  const L = yerlesim([{ cols: 10, tau: 6 }, { v: 200, cols: 10, tau: -6 }]), S = buildShade(L, duzTin(), { azimuth: 180, beta: 25 }), P = { sun: { zenith: 60, azimuth: 110, elevation: 30 }, ghi: 500, dni: 800, dhi: 100, doy: 80, albedo: 0.2 };
  const opt = (strings, shade = S, o = {}) => makeTerrainOptics({ shade, comps: stringComps(L, kablo(strings), S.groups), plane: { ...DUZLEM, iam: 'none', model: 'isotropic' }, ...o });
  assert.equal(opt([dizi(0, 10), dizi(10, 10)]).step(P).mis, 1);
  const karma = [[...dizi(0, 5), ...dizi(10, 5)], [...dizi(5, 5), ...dizi(15, 5)]], r = opt(karma, S, { shading: false }).step(P);
  // ayrı ayrı hesaplanan iki düzlemle elle
  const G = [-6, 6].map((tau) => makeTerrainOptics({ shade: buildShade(yerlesim([{ tau }]), duzTin(), { azimuth: 180, beta: 25 }), plane: { ...DUZLEM, iam: 'none', model: 'isotropic' }, shading: false }).step(P).G), q = maxKG([[5, G[0]], [5, G[1]]]);
  assert.ok(Math.abs(G[0] - G[1]) > 50); yakin(r.mis, q.used / q.total, 1e-12); assert.ok(r.mis < 0.97);
  // bir grup tümüyle gölgede: gölge kaybı Gsh'tedir, yönelim farkı ortalama gölgeyle hesaplanır
  const golge = { ...S, at: () => ({ hill: [1, 0], fs: [0, 0], blk: [0, 0] }) }, esit = { ...S, at: () => ({ hill: [0.5, 0.5], fs: [0, 0], blk: [0, 0] }) };
  assert.ok(opt(karma, golge).step(P).mis > r.mis);
  yakin(opt(karma, golge).step(P).mis, opt(karma, esit).step(P).mis, 0.02);
  assert.equal(opt(karma, S, { own: false }).step(P).mis, 1);
});

test('0,5° yönelim grupları: masa masa hesapla yıllık ışınım farkı küçük', (c) => {
  const L = yerlesim(dizi(0, 60).map((k) => ({ v: 9 * k, tau: 8 * Math.sin(k * 1.7) }))), S = buildShade(L, duzTin(), { azimuth: 180, beta: 25 });
  const f = (groups) => kos({ terrain: makeTerrainOptics({ shade: { ...S, groups }, plane: DUZLEM, shading: false }) }).annual.H_eff, a = f(S.groups), tek = tauGroups(L.tables, 180, 25, 1e-6), b = f(tek);
  assert.ok(S.groups.length < 35 && tek.length === 60);
  c.diagnostic(`göreli fark ${(a / b - 1).toExponential(1)}`);
  oran(a, b, 1e-5);
});

test('eksik bilgi: sonuç tamamlanmış sayılmaz', () => {
  const kur = (terrain, tin = duzTin(), list = [{}, { v: 7 }]) => buildShade(yerlesim(list, terrain), tin, { azimuth: 180, beta: 25 }), bak = (shade, o = {}, losses = {}) => { const r = kos({ terrain: makeTerrainOptics({ shade, plane: DUZLEM, ...o }) }, losses); assert.equal(r.complete, !r.missing.length); return r; };
  assert.equal(bak(kur(OK)).complete, true);
  for (const s of [null, false]) assert.match(bak(kur({ ...OK, state: s })).missing.join(), /arazi yerleşiminin sonucu/);
  assert.match(bak(kur({ state: true })).missing.join(), /arazi yerleşiminin sonucu/); // boş yer sayısı bilinmiyor
  assert.match(bak(kur(OK, makeTin([5000, 5100, 5100], [0, 0, 100], [0, 0, 0], [0, 1, 2]))).missing.join(), /yakın arazi gölgesi/); // arazi başka yerde
  assert.match(bak({ ...kur(OK), terrain: null }).missing.join(), /arazi yerleşiminin sonucu/);
  assert.match(bak(kur({ state: true, holes: { ground: 3 } })).missing.join(), /arazi verisi olmayan 3 masa yeri/);
  assert.match(bak(kur(OK, null)).missing.join(), /yakın arazi gölgesi/); assert.equal(bak(kur(OK, null), { shading: false }).complete, true);
  assert.match(bak(kur(OK, duzTin(), [{}, { v: 7, tau: 4 }])).missing.join(), /string düzeni yok/);
  const e = bak(kur(OK), {}, { shading: { L: 4, pitch: 6 } }); // elle sıra gölgesi sessizce düşmez
  assert.match(e.missing.join(), /elle adım kullanılamaz/); assert.match(yieldIncomplete(e), /EKSİK VERİ/);
  assert.throws(() => makeTerrainOptics({ shade: kur(OK), own: false, plane: { ...DUZLEM, tilt: 200 } }), /Eğim/);
});
