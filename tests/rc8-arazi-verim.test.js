// Eğimli arazide yıllık verim (src/pv/terrainyield.js ve runYield'in arazi dalı, docs/features/pvterrain.md)
// İklim serisi KURGUSALDIR; gerçek istasyon verisi değildir.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stringComps, maxKG, makeTerrainOptics } from '../src/pv/terrainyield.js';
import { buildShade, tauGroups } from '../src/pv/terrainshade.js';
import { runYield, rowDiffuseLoss, STAGES, yieldIncomplete } from '../src/pv/yield.js';
import { tablePlane } from '../src/pv/tableplane.js';
import { makeTin } from '../src/pv/terrain.js';
import { flatHorizon, packHorizon } from '../src/pv/horizon.js';
import { sunPosition } from '../src/pv/sun.js';
import { registry, setHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { packWeather } from '../src/pv/weather.js';
import { yieldReportModel, yieldXlsxSheets } from '../src/pv/yieldreport.js';
import * as Y from '../src/ext/pvlayout.js';
import * as A from '../src/ext/pvterrain.js';
import * as PY from '../src/ext/pvyield.js';
import { MOD, INV, SITE } from './pvstrings-fixtures.js';
import { El, h, installDom } from './_dom.js';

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

// ---------------- GESVERIM bağlantısı: arazili yerleşim kaydı, ilerleme, durdurma, rapor, eskime ----------------
const UX = 482000, UY = 4420000, bekle = (ms) => new Promise((r) => setTimeout(r, ms));
const SINIR = { tauMax: 15, guMax: 20, gvMax: 20, cMin: 0.5, footF: 0.5, footR: 2.5, legMin: 0.3, legMax: 4, stepMax: 1, kinkMax: 10 };
let IKLIM = null;
/** Kotlu nokta ızgarası (10 m), w × d parsel, STRING tasarımına bağlı yerleşim, kurgusal iklim. G null: düz kayıt */
function saha(f, { w = 60, d = 40, G = {}, T = {}, prm = {}, drop = () => false, ns = 10, np = 2 } = {}) {
  installDom(); registry.docStates.find((x) => x.key === 'pvyield').restore(null); // yeni çizim sekmesi
  const doc = new CadDocument(), msgs = [], blobs = [], design = { id: 'fv-1', name: 'Saha A', module: { ...MOD }, inverter: { ...INV }, site: { ...SITE }, config: { ns, np, nInv: 1 } };
  IKLIM ||= packWeather({ ...W, stamp: 'start', warnings: [] });
  const project = { list: [], cur: 0, ext: { pvstrings: { v: 1, designs: [design], cur: 'fv-1' },
    pvweather: { v: 1, sets: [{ id: 'iv-1', name: 'Yıl', data: IKLIM, horizon: null }], cur: 'iv-1', seq: 1, plane: { tilt: 25, surfAz: 180, model: 'perez', albedo: 0.2, iam: 'ashrae', horizonDiffuse: false } } } };
  doc.units = 6;
  for (const l of ['KOT', 'PARSEL']) doc.addLayer(l);
  const P = [];
  for (let y = -20; y <= d + 20; y += 10) for (let x = -20; x <= w + 20; x += 10) if (!drop(x, y)) P.push({ type: 'POINT', layer: 'KOT', colorIndex: 256, position: { x: x + UX, y: y + UY, z: f(x, y) } });
  const app = { message: (m, bad) => msgs.push([m, !!bad]), prompt() {} }, K = { doc, project, design, msgs, blobs, dlg: null };
  const ed = { doc, sel: new Set(), app, selectionChanged() {}, run(n) { return registry.actions[registry.commands[n] || n]?.(this, app); }, finishTool() {} };
  setHost({ app, editor: ed, renderer: { request() {}, zoomBox() {} }, doc, modelDoc: doc, h, toast: (m, bad) => msgs.push([m, !!bad]), fmt: String, renderLayers() {}, project: () => K.project, saveProject() {}, unitMm: () => 1000, saveBlob: async (...a) => { blobs.push(a); },
    openDlg: (b) => new Promise((res) => { const g = new El('form'); document.body.append(g); K.dlg = g; b(g, res, () => { g.remove(); if (K.dlg === g) K.dlg = null; }); }) });
  doc.addEntities('kot', P);
  const [sinir] = doc.addEntities('parsel', [{ type: 'LWPOLYLINE', layer: 'PARSEL', colorIndex: 256, flag: 1, constantWidth: 0, vertices: [[0, 0], [w, 0], [w, d], [0, d]].map(([x, y]) => ({ x: x + UX, y: y + UY, bulge: 0 })) }]);
  const S = Object.assign(A.newTerrain({ name: 'Etüt', rule: { layers: ['KOT'], kinds: ['point'] } }), { maxEdge: 30, zErr: 0.02, ...T });
  const L = Y.newLayout(Y.geomFromEntities([doc.items.get(sinir).e], doc.blocks), 'Saha');
  Y.linkDesign(L, design); Object.assign(L.prm, { lat: 39.9 }, prm); L.report = true;
  if (G) { Y.setTerrain(L, S.id); Object.assign(L.terrain, SINIR, G); }
  const s = PY.yieldStore(); s.planeFrom = 'layout'; s.losses.shadingOn = true; s.losses.dcFromElec = s.losses.acFromElec = false;
  Object.assign(K, { L, T: S, s, ed, $: (q) => K.dlg?.querySelector(q), $$: (q) => K.dlg?.querySelectorAll(q) || [], metin: () => K.dlg?.textContent || '',
    hesapla: async (n = 400) => { K.$('[data-act="run"]').click(); for (let i = 0; i < n && !K.$('[data-pvy="summary"]'); i++) await bekle(10); assert.ok(K.$('[data-pvy="summary"]'), K.metin()); } });
  return K;
}
const dalga = (x, y) => 100 + 0.04 * y + 1.2 * Math.sin(x / 9);
const elekRapor = () => { const s = []; PY.reportSection({ heading: (x) => s.push(x), kv: (r) => s.push(...r.map((x) => x.join(': '))), para: (x) => s.push(x) }); return s.join('\n'); };
const verimRapor = (R) => { const m = yieldReportModel(R.res, R.self, { systemName: 'Saha A' }), s = []; s.push(...m.meta.map((x) => x.join(': '))); for (const b of m.sections) { s.push(b.title); for (const q of b.blocks) { if (q.text) s.push(q.text); for (const r of q.rows || []) s.push((r.cells || r).join(' | ')); } } return s.join('\n'); };

test('yüzey durumu ile taşıyıcı sonucu ayrıdır: uygun olmayan masa verimi eksik yapmaz, onaysız yüzey yapar', () => {
  const kur = (terrain, o) => { const O = makeTerrainOptics({ shade: buildShade(yerlesim([{}, { v: 7 }], terrain), duzTin(), { azimuth: 180, beta: 25 }), plane: DUZLEM, ...o }); return kos({ terrain: O }); };
  const kotu = { state: false, ok: 0, bad: 2, unknown: 0, holes: { ground: 0 } };
  const a = kur(kotu, { surface: true }); assert.equal(a.complete, true); assert.deepEqual(a.terrain.carrier, { state: false, bad: 2, unknown: 0 });
  assert.equal(kur({ ...kotu, state: null, bad: 0, unknown: 2 }, { surface: true }).complete, true);
  for (const surface of [null, false]) assert.match(kur(OK, { surface }).missing.join(), /arazi yüzeyi/); // yerleşim sonucu ne olursa olsun
  assert.match(kur({ ...kotu, holes: { ground: 1 } }, { surface: true }).missing.join(), /arazi verisi olmayan 1 masa yeri/);
  assert.equal(kur({ state: true }, { surface: true }).complete, false); // boş yer sayısı bilinmiyor
});

test('girdiler: arazili kayıtta iz yerleşim anahtarıdır, düz kayıtta alan yoktur', () => {
  const K = saha(dalga), c = PY.buildInputs(K.s);
  assert.equal(c.cfg.losses.shading, null);
  assert.deepEqual(c.cfg.losses.terrain, { key: Y.layoutKey(K.L), shading: true, mode: 'linear', nBlocks: 1, own: true }); assert.equal(c.terrain.L, K.L); assert.deepEqual(c.info.unknown, []);
  Object.assign(K.s.losses.shading, { mode: 'bypass', nBlocks: 3 }); assert.deepEqual([PY.buildInputs(K.s).cfg.losses.terrain.mode, PY.buildInputs(K.s).cfg.losses.terrain.nBlocks], ['bypass', 3]);
  Y.setTerrain(K.L, ''); const d = PY.buildInputs(K.s); assert.ok(!('terrain' in d) && !('terrain' in d.cfg.losses) && d.cfg.losses.shading.pitch > 0);
});

test('elle sıra gölgesi, yabancı düzlem ve kullanılmayan yerleşim sessiz kalmaz', () => {
  const K = saha(dalga, { prm: { nCols: 4 } }), s = K.s, bak = () => PY.runProjectYield(s).res;
  s.losses.shadingFromLayout = false; let r = bak();
  assert.match(r.missing.join(), /arazili yerleşimde elle adım kullanılamaz/); assert.equal(r.complete, false); assert.equal(r.terrain.table_kWh, 0); assert.match(yieldIncomplete(r), /EKSİK VERİ/);
  s.planeFrom = 'weather'; r = bak(); assert.match(r.missing.join(), /elle adım kullanılamaz/); assert.ok(!r.terrain); assert.match(r.warnings.join(), /arazi yüzeyindedir; verim onun eğimini ve gölgesini kullanmıyor/); assert.equal(kalem(r, 'shadeIrr'), 0);
  s.losses.shadingFromLayout = true; r = bak(); assert.match(r.missing.join(), /masaların arazideki gerçek düzlemi/); assert.equal(r.terrain.orient_kWh, 0); assert.ok(r.terrain.table_kWh > 0); assert.match(verimRapor({ res: r }), /Masa düzlemi \| \d+ masa, hepsi GESVERIM düzlemiyle hesaplandı/); assert.match(verimRapor({ res: r }), /Düzlem: eğim 25,0°, azimut 180,0°/);
  s.losses.shadingOn = false; r = bak(); assert.equal(r.complete, true); assert.match(r.warnings.join(), /arazi yüzeyindedir/);
  s.planeFrom = 'layout'; r = bak(); assert.equal(r.complete, true); assert.ok(r.notes.includes('Gölge hesaba katılmadı')); assert.ok(r.terrain.orient_kWh > 0); assert.doesNotMatch(r.warnings.join(), /arazi yüzeyindedir/);
});

test('sonuç: ayrıntılar kalemlerin toplamıdır; düz karşılaştırma ayrı yapılan düz hesapla aynıdır; özet kaydı', () => {
  const K = saha(dalga, { prm: { nCols: 4 } }), R = PY.runProjectYield(K.s), X = R.res.terrain, E0 = R.res.waterfall[0].kWh;
  assert.equal(R.res.complete, true, R.res.missing.join());
  yakin(X.hill_kWh + X.table_kWh + X.sky_kWh, kalem(R.res, 'shadeIrr'), 1e-6 * E0); yakin(R.res.waterfall.slice(1).reduce((a, q) => a + q.loss, 0), E0 - R.res.annual.E_grid, 1e-6);
  assert.ok(X.groups.length > 2 && X.orient_kWh > 0); assert.equal(X.modules, Y.computeLayout(K.L).layout.modules.length); assert.equal(X.name, 'Etüt');
  const S = K.s.lastSummary.terrain, G = K.L.terrain; assert.deepEqual([S.name, S.state, S.holes, S.bad, S.unknown, S.yf0, S.yf1], ['Etüt', true, 0, 0, 0, X.flat.Yf, R.res.annual.Yf]);
  delete K.L.terrain; const D = PY.runProjectYield(K.s); K.L.terrain = G;
  assert.equal(D.res.annual.Yf, X.flat.Yf); assert.equal(D.res.annual.PR, X.flat.PR); assert.equal(X.flat.modules, Y.computeLayout({ ...structuredClone(K.L), terrain: undefined }).layout.totals.modules); assert.ok(!('terrain' in K.s.lastSummary));
});

test('düz arazi: masa gölgesi düz hesaptakinden büyük değildir, verim yakındır', (c) => {
  const K = saha(() => 100, { w: 160, d: 60, G: { cont: false }, prm: { pitchMode: 'gcr', gcr: 0.55, nCols: 6 } }), R = PY.runProjectYield(K.s), X = R.res.terrain, a = R.res.waterfall, pay = (w) => { const i = w.findIndex((q) => q.key === 'shadeIrr'); return (100 * w[i].loss) / w[i - 1].kWh; };
  delete K.L.terrain; const D = PY.runProjectYield(K.s);
  c.diagnostic(`gölge kaybı arazi %${pay(a).toFixed(3)}, düz %${pay(D.res.waterfall).toFixed(3)}; Yf farkı %${(100 * (R.res.annual.Yf / D.res.annual.Yf - 1)).toFixed(3)}`);
  assert.equal(X.modules, X.flat.modules); assert.equal(X.hill_kWh, 0); assert.ok(pay(a) <= pay(D.res.waterfall) + 0.03); oran(R.res.annual.Yf, D.res.annual.Yf, 0.005);
});

test('eskime: nokta, sınır ayarı, onay değişince verim BAYAT; yüzey adı değişince değil; hesap arazi silinince düz yapılmaz', () => {
  const K = saha(dalga); PY.runProjectYield(K.s);
  const fp = K.s.lastSummary.fp, eski = () => PY.yieldStale(fp, K.s), id = K.doc.order.find((x) => K.doc.items.get(x).e.type === 'POINT'), e = K.doc.items.get(id).e;
  assert.equal(eski(), false); K.T.name = 'Başka'; assert.equal(eski(), false);
  K.doc.commit('taşı', [{ id, before: structuredClone(e), after: { ...e, position: { ...e.position, z: e.position.z + 0.2 } } }]); assert.equal(eski(), true); assert.match(elekRapor(), /BAYAT: arazi/); assert.match(PY.savedYieldState(K.s).text, /BAYAT; arazi/); K.doc.undo(); assert.equal(eski(), false);
  K.L.terrain.legMax = 3.9; assert.equal(eski(), true); K.L.terrain.legMax = SINIR.legMax; K.T.outK = null; assert.equal(eski(), true); 
  assert.match(PY.runProjectYield(K.s).res.missing.join(), /arazi yüzeyi/); // onay bekleyen yüzey
  A.deleteTerrain(K.doc, K.T.id); assert.equal(eski(), true); const once = JSON.stringify(K.s.lastSummary);
  assert.throws(() => PY.runProjectYield(K.s), /Arazi yüzeyi bulunamadı/); assert.equal(JSON.stringify(K.s.lastSummary), once);
});

test('taşıyıcı çekincesi pencerede sonucun hemen altında, verim ve elektrik raporunda; veri eksiği EKSİK VERİ', async () => {
  const K = saha(dalga, { G: { guMax: 1, stepMax: null } }), S = Y.computeLayout(K.L).terrain.sum; assert.ok(S.bad > 0);
  const M = new RegExp(`Taşıyıcı denetimleri: ${S.bad} masa uygun değil, ${S.unknown} masa kontrol edilemedi; verim, yerleşimin bu hâliyle kurulacağı kabulüyle hesaplandı`);
  K.ed.run('GESVERIM'); await K.hesapla();
  const out = K.$('[data-pvy="result"]').children, i = out.findIndex((x) => x.getAttribute('data-pvy') === 'summary');
  assert.match(out[i + 1].textContent, M); assert.doesNotMatch(K.metin(), /EKSİK VERİ/);
  const R = PY.runProjectYield(K.s); assert.equal(R.res.complete, true); assert.match(verimRapor(R), M); assert.match(elekRapor(), M); assert.match(JSON.stringify(yieldXlsxSheets(R.res)[0]), M);
  const Z = saha(dalga, { drop: (x) => x > 40, T: { maxEdge: 15 } }), r = PY.runProjectYield(Z.s); assert.match(r.res.missing.join(), /arazi verisi olmayan \d+ masa yeri/); assert.match(elekRapor(), /EKSİK VERİ/); assert.ok(Z.s.lastSummary.terrain.holes > 0);
  // başka oturumda açılan kayıt: özet satırında da aynı çekince ve eksik
  registry.docStates.find((x) => x.key === 'pvyield').restore(null);
  Z.ed.run('GESVERIM'); assert.match(Z.metin(), /EKSİK VERİ/);
});

test('pencere: ilerleme, durdurma, hesap sırasında değişen girdi, kapanan pencere', async () => {
  const K = saha(dalga, { w: 200, d: 120, prm: { nCols: 6 } }), s = K.s; s.losses.shading.mode = 'bypass'; s.losses.shading.nBlocks = 5;
  K.ed.run('GESVERIM'); K.$('[data-act="run"]').click();
  for (let i = 0; i < 2000 && !/Gölge hesaplanıyor: %\d/.test(K.metin()); i++) await bekle(1);
  assert.match(K.metin(), /Gölge hesaplanıyor: %\d/); K.$('[data-act="stop"]').click(); await bekle(60);
  assert.match(K.metin(), /durduruldu/i); assert.equal(s.lastSummary, null); assert.ok(!K.$('[data-pvy="summary"]') && !K.$('[data-act="stop"]'));
  await K.hesapla(); assert.ok(s.lastSummary.terrain); assert.match(K.metin(), /yakın arazi .* masalar .* gök yaygını .* kWh/); assert.match(K.metin(), /yönelim farkı .* kWh/); assert.match(K.metin(), /Düz zemin kabulüyle .* arazide .* kWh\/kWp \(fark %/); assert.match(K.metin(), /Düz zeminde \d+, arazide \d+ modül sığıyor/);
  // durdurulup sürdürülen hesap, baştan yapılan hesapla aynıdır
  const yf = s.lastSummary.Yf; s.losses.shading.nBlocks = 6; PY.runProjectYield(s); assert.notEqual(s.lastSummary.Yf, yf); s.losses.shading.nBlocks = 5; PY.runProjectYield(s); assert.equal(s.lastSummary.Yf, yf);
  // hesap sürerken girdi değişir: sonuç başlangıçtaki girdilerindir ve BAYAT yazar
  s.losses.shading.nBlocks = 7; const at = s.lastSummary.at; K.$('[data-act="run"]').click(); await bekle(12); K.L.terrain.legMax = 3.8;
  for (let i = 0; i < 400 && s.lastSummary.at === at; i++) await bekle(10);
  assert.notEqual(s.lastSummary.at, at); assert.ok(K.$('[data-pvy="stale"]')); K.L.terrain.legMax = SINIR.legMax;
  // pencere kapanınca hesap durur
  const fp = s.lastSummary.fp; s.losses.shading.nBlocks = 4; K.$('[data-act="run"]').click(); await bekle(12); K.$$('button').find((b) => b.textContent === 'Kapat').click(); await bekle(300); assert.equal(s.lastSummary.fp, fp);
});

test('pencere: arazili yerleşimde elle adım ve uyumsuzluk alanı uyarır; düz yerleşimde metin değişmez', () => {
  const K = saha(dalga); K.s.losses.shadingFromLayout = false; K.ed.run('GESVERIM');
  assert.match(K.metin(), /elle girilen masa derinliği ve adım kullanılmaz/); const ipucu = () => K.$$('label').find((x) => x.textContent === 'Uyumsuzluk [%]').title; assert.match(ipucu(), /Yönelim farkı ayrıca hesaplanır/);
  const D = saha(dalga, { G: null }); D.s.losses.shadingFromLayout = false; D.ed.run('GESVERIM'); assert.doesNotMatch(D.metin(), /elle girilen/); assert.equal(D.$$('label').find((x) => x.textContent === 'Uyumsuzluk [%]').title, '');
});

test('rapor: düzlem ve gölge aralıkla, "Arazi" bölümü, sınırlar; kuzeye bakan dizide azimut aralığı 0° çevresinde', () => {
  const K = saha(dalga), R = PY.runProjectYield(K.s), m = verimRapor(R);
  assert.match(m, /Düzlem: eğim \d+,\d–\d+,\d°, azimut \d+,\d–\d+,\d°, \d+ masa; albedo/); assert.match(m, /Sıra gölgesi \| arazide masa masa/); assert.match(m, /\d\. Arazi\n/); assert.match(m, /Etüt/); assert.match(m, /arazi verisi dışındaki/); assert.match(m, /Düz zemin kabulüyle/);
  assert.match(m, /yakın arazi .* masalar .* gök yaygını/); assert.doesNotMatch(m, /iki kez sayılmış/); assert.doesNotMatch(m, /undefined|NaN/);
  assert.match(elekRapor(), /Etüt/); assert.match(elekRapor(), /Düz zemin kabulüyle/);
  K.project.ext.pvweather.sets[0].horizon = packHorizon(flatHorizon(3)); assert.match(verimRapor(PY.runProjectYield(K.s)), /iki kez sayılmış/);
  const X = structuredClone({ ...R.res, hourly: null }); X.meta.plane.surfAz = 0; X.terrain.groups = [{ tilt: 25, az: 350, w: 0.5, tables: [0] }, { tilt: 26, az: 10, w: 0.5, tables: [1] }];
  assert.match(verimRapor({ res: X }), /azimut 350,0–10,0°/);
});

test('basit tanım, ikinci bağlı yerleşim ve kullanılamayan yerleşim', async () => {
  const K = saha(dalga, { prm: { nCols: 4 } }), s = K.s, L2 = structuredClone(K.L); L2.id = 'fy-ikinci'; L2.name = 'Saha 2'; Y.pvlStore().layouts.push(L2);
  assert.match(PY.runProjectYield(s).res.notes.join(), /yalnız Saha yerleşiminden alındı/); Y.pvlStore().layouts.pop();
  s.source = 'simple'; const R = PY.runProjectYield(s); assert.equal(R.res.complete, true, R.res.missing.join()); assert.ok(R.res.terrain.table_kWh > 0); s.source = 'design';
  K.L.prm.mount = 'inplane'; assert.throws(() => PY.runProjectYield(s), /GES yerleşimi hesaplanamadı/); // düz hesaba düşülmez
  K.ed.run('GESVERIM'); K.$('[data-act="run"]').click(); await bekle(80); assert.match(K.$('[data-pvy="result"]').textContent, /GES yerleşimi hesaplanamadı/); assert.ok(!K.$('[data-pvy="summary"]'));
});

test('aynı tasarımın öteki yerleşimi çizilip stringleri alınca kayıtlı verim BAYAT', () => {
  const K = saha(dalga, { prm: { nCols: 4 } }), s = K.s, L2 = structuredClone(K.L); PY.runProjectYield(s); assert.equal(s.lastSummary.complete, true);
  const { fp } = s.lastSummary; L2.id = 'fy-ikinci'; L2.name = 'Saha 2'; Y.pvlStore().layouts.push(L2); assert.equal(PY.yieldStale(fp, s), false); // yalnız kayıt: string alınmadı
  assert.equal(Y.placeLayout(K.doc, L2).ok, true); assert.equal(PY.yieldStale(fp, s), true); assert.match(elekRapor(), /BAYAT: arazi/);
  const r = PY.runProjectYield(s).res; assert.match(r.missing.join(), /string düzeni yok/); assert.equal(PY.yieldStale(s.lastSummary.fp, s), false);
  K.doc.undo(); assert.equal(PY.yieldStale(fp, s), false);
});

test('tasarım ile arazili yerleşimin modül sayısı farklıysa verim uyarır', () => {
  const uyari = /STRING tasarımı (\d+) modül, arazili yerleşim (\d+) modüldür/;
  for (const np of [2, 40]) { // tasarım yerleşimden küçük; tasarım sahaya sığmıyor
    const K = saha(dalga, { prm: { nCols: 4 }, np }), R = PY.runProjectYield(K.s), n = Y.computeLayout(K.L).layout.modules.length, m = R.res.warnings.join('\n').match(uyari);
    assert.ok(m, R.res.warnings.join()); assert.deepEqual([+m[1], +m[2]], [R.res.sizes.nMod, n]); assert.match(verimRapor(R), uyari);
    K.s.source = 'simple'; assert.doesNotMatch(PY.runProjectYield(K.s).res.warnings.join(), uyari); // basit tanımda modül sayısı yok
  }
});
