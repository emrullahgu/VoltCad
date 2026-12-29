// rc.8 eğimli arazide GES: bağımsız incelemede bulunan hatalar. Beklenen değerler elle hesaplanmıştır; araziler ve iklim serisi KURGUSALDIR.
// Belge: docs/features/pvterrain.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { El, h, installDom } from './_dom.js';
import { registry, setHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { packWeather } from '../src/pv/weather.js';
import { sunPosition } from '../src/pv/sun.js';
import { arrayFrame } from '../src/pv/layout.js';
import { buildTin, tinToFrame, groundUnder, volumeBetween, zAt } from '../src/pv/terrain.js';
import { layoutTerrain, terrainRoute, tableChecks } from '../src/pv/terrainlayout.js';
import { assignStrings } from '../src/pv/cabling.js';
import { buildShade } from '../src/pv/terrainshade.js';
import { makeTerrainOptics } from '../src/pv/terrainyield.js';
import { tablePlane } from '../src/pv/tableplane.js';
import { totalIrradiance } from '../src/pv/transpose.js';
import { runYield } from '../src/pv/yield.js';
import { MOD, INV, SITE } from './pvstrings-fixtures.js';
import * as Y from '../src/ext/pvlayout.js';
import * as A from '../src/ext/pvterrain.js';
import * as PY from '../src/ext/pvyield.js';
import * as E from '../src/ext/pvelec.js';

const yakin = (a, b, e, m = '') => assert.ok(Math.abs(a - b) <= e, `${m} ${a}, beklenen ${b} ± ${e}`);
const RAD = Math.PI / 180;
const kutu = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const MODUL = { length: 2, width: 1, Pmax_W: 400 };
const SINIR = { follow: 'row', tauMax: 30, guMax: 50, gvMax: 50, cMin: 0.5, footF: 0.6, footR: 2.6, legMin: 0.2, legMax: 6, cont: true, stepMax: 2, kinkMax: 20 };
const ORTAM = { zErr: 0.02, state: true, supportSpacing: 2.5 };
const PRM = { module: MODUL, orient: 'portrait', nCols: 10, nRows: 2, gapX: 0, gapY: 0, tableGap: 0.5, tilt: 25, azimuth: 180, northDeg: 90, lat: 39, from: 10, to: 14, setback: 0, minAisle: 0.6, align: 'start', optimize: false, fillPartial: false };
/** Dörtgen yüzler: [x0, y0, x1, y1, kot işlevi] */
const yuzler = (list, o) => {
  const pts = [], faces = [];
  for (const [x0, y0, x1, y1, f] of list) { const n = pts.length / 3; for (const [x, y] of kutu(x0, y0, x1, y1)) pts.push(x, y, f(x, y)); faces.push(n, n + 1, n + 2, n, n + 2, n + 3); }
  const r = buildTin({ pts: Float64Array.from(pts), faces: Int32Array.from(faces), kind: new Uint8Array(pts.length / 3).fill(5) }, o);
  assert.ok(r.ok, r.errors.join()); return r;
};

let IKLIM = null;
function iklim() {
  if (IKLIM) return IKLIM;
  const lat = 39.9, lon = 32.85, tz = 3, n = 8760, bos = () => new Float64Array(n).fill(NaN);
  const w = { source: 'csv', meta: { lat, lon, tz, elev: 900, name: 'Kurgusal' }, n, stepMin: 60, t: new Float64Array(n), ghi: new Float64Array(n), dni: bos(), dhi: bos(), tAir: new Float64Array(n).fill(15), ws: new Float64Array(n).fill(2) };
  for (let i = 0; i < n; i++) { w.t[i] = Date.UTC(2023, 0, 1) - tz * 3600000 + i * 3600000 + 1800000; const cz = Math.cos(sunPosition(w.t[i], lat, lon).zenith * RAD); w.ghi[i] = cz > 0 ? 900 * cz * (0.6 + 0.05 * (i % 9)) : 0; }
  return (IKLIM = packWeather({ ...w, stamp: 'start', warnings: [] }));
}
/** Saha: köşeleri verilen tek dörtgen arazi, parsel, STRING tasarımı (2 MPPT × 1 × 10 modül), yerleşim. f(x, y): kot; arazi null: düz kayıt */
function saha({ f = () => 100, arazi = kutu(-20, -20, 80, 60), parsel = kutu(0, 0, 40, 10), prm = {}, G = {}, hedef = null } = {}) {
  installDom();
  registry.docStates.find((x) => x.key === 'pvyield').restore(null);
  const doc = new CadDocument(), design = { id: 'fv-1', name: 'Saha', module: { ...MOD }, inverter: { ...INV }, site: { ...SITE }, config: { ns: 10, np: 1, nInv: 1 } };
  doc.units = 6; for (const l of ['KOT', 'PARSEL']) doc.addLayer(l);
  const project = { list: [], cur: 0, ext: { pvstrings: { v: 1, designs: [design], cur: 'fv-1' }, pvweather: { v: 1, sets: [{ id: 'iv-1', name: 'Yıl', data: iklim(), horizon: null }], cur: 'iv-1', seq: 1, plane: { tilt: 25, surfAz: 180, model: 'perez', albedo: 0.2, iam: 'none', horizonDiffuse: false } } } };
  const app = { message() {}, prompt() {} }, ed = { doc, sel: new Set(), app, selectionChanged() {}, run() {}, finishTool() {} };
  setHost({ app, editor: ed, renderer: { request() {} }, doc, modelDoc: doc, h, toast() {}, fmt: (v, n = 2) => (v == null ? '—' : (+v).toFixed(n)), renderLayers() {}, project: () => project, saveProject() {}, unitMm: () => 1000, openDlg: () => Promise.resolve() });
  const K = { doc, project, design };
  if (arazi) {
    [K.yuz] = doc.addEntities('kot', [{ type: '3DFACE', layer: 'KOT', colorIndex: 256, ...Object.fromEntries(arazi.map(([x, y], i) => [`corner${i + 1}`, { x, y, z: f(x, y) }])) }]);
    K.T = Object.assign(A.newTerrain({ name: 'Etüt', rule: { layers: ['KOT'], kinds: ['face'] } }), { zErr: 0.02 });
  }
  const cizgi = (pts) => ({ type: 'LWPOLYLINE', layer: 'PARSEL', colorIndex: 256, flag: 1, constantWidth: 0, vertices: pts.map(([x, y]) => ({ x, y, bulge: 0 })) });
  [K.sinir] = doc.addEntities('parsel', [cizgi(parsel)]);
  K.L = Y.newLayout(Y.geomFromEntities([doc.items.get(K.sinir).e], doc.blocks, A.isTerrainEntity), 'Saha');
  Y.linkDesign(K.L, design); Object.assign(K.L.prm, { ...PRM, module: undefined, pitchMode: 'manual', pitch: 5 }, prm); delete K.L.prm.module; Object.assign(K.L.module, { length: 2, width: 1, sample: false });
  if (hedef) K.L.targets = [hedef];
  if (arazi) { Y.setTerrain(K.L, K.T.id); Object.assign(K.L.terrain, SINIR, G); }
  K.s = PY.yieldStore(); K.s.planeFrom = 'layout'; K.s.losses.shadingOn = true; K.s.losses.dcFromElec = K.s.losses.acFromElec = false;
  /** Kaynak nesneyi değiştirir (taşıma, kot değişimi) */
  K.degis = (id, fn) => { const e = structuredClone(doc.items.get(id).e); fn(e); doc.commit('değiştir', [{ id, before: structuredClone(doc.items.get(id).e), after: e }]); };
  K.tasi = (id, dx) => K.degis(id, (e) => { for (const p of e.vertices) p.x += dx; });
  return K;
}
const ciz = (K) => { const r = Y.placeLayout(K.doc, K.L); assert.ok(r.ok, r.errors?.join('; ')); return r.res; };

test('parsel taşınınca verim yeni yerdeki yerleşimle hesaplanır; arazi verisi olmayan masa yeri EKSİK VERİ yapar', () => {
  const K = saha({ parsel: kutu(0, 0, 60, 40) }), a = PY.runProjectYield(K.s).res;
  assert.equal(a.complete, true, a.missing.join()); assert.equal(a.terrain.holes, 0);
  const eski = K.s.lastSummary.fp;
  K.tasi(K.sinir, 40); // arazi x = 80'de biter: parselin 20 m'si boşta
  assert.equal(PY.yieldStale(eski, K.s), true);
  const b = PY.runProjectYield(K.s).res;
  assert.ok(b.terrain.holes > 0); assert.equal(b.complete, false); assert.ok(b.terrain.modules < a.terrain.modules, `${b.terrain.modules}`);
  K.L.geom = Y.liveGeom(K.L); // GESYERLES açılınca
  const c = PY.runProjectYield(K.s).res;
  assert.deepEqual([c.terrain.modules, c.terrain.holes, c.annual.Yf], [b.terrain.modules, b.terrain.holes, b.annual.Yf]);
});

test('parsel küçülünce düz yerleşimin verimi de şimdiki sınırdan', () => {
  const K = saha({ arazi: null, parsel: kutu(0, 0, 40, 60), prm: { pitchMode: 'manual', pitch: 5 } });
  const sira = () => PY.buildInputs(K.s).cfg.losses.shading.nRows, n = sira();
  K.degis(K.sinir, (e) => { e.vertices[2].y = e.vertices[3].y = 20; });
  assert.ok(sira() < n, `${n} → ${sira()}`); assert.equal(sira(), Y.computeLayout(K.L).layout.rows.length);
});

test('örtüşen yüzler: kaplama ve hacim birleşim alanından; aradaki yarık kapatılmış sayılmaz', () => {
  const z = (q) => () => q, r = yuzler([[-5, -5, 3, 10, z(100)], [2.992, -4, 6, 11, z(100)], [6.008, -5, 15, 10, z(100)]]), T = r.tin;
  assert.ok(Number.isNaN(zAt(T, 6.004, 1)));
  const g = groundUnder(T, kutu(0, 0, 10, 5), 0, 0); yakin(g.cover, 1 - 0.008 / 10, 1e-9, 'örtü');
  const F = arrayFrame(180, 90), q = groundUnder(tinToFrame(T, F), kutu(0, 0, 10, 5).map(F.toLocal), 0, 0); yakin(q.cover, 1 - 0.008 / 10, 1e-9, 'yerel çerçeve');
  const V = volumeBetween(T, yuzler([[-20, -20, 30, 30, z(101)]]).tin, kutu(0, 0, 10, 5)); yakin(V.area, 49.96, 1e-6); yakin(V.uncovered, 0.04, 1e-6); yakin(V.fill, 49.96, 1e-6);
  const U = volumeBetween(yuzler([[-20, -20, 30, 30, z(101)]]).tin, T, kutu(0, 0, 10, 5)); yakin(U.area, 49.96, 1e-6); yakin(U.cut, 49.96, 1e-6);
  const L = layoutTerrain({ ...PRM, boundary: kutu(0, 0, 10, 5), pitchMode: 'manual', pitch: 5 }, T, SINIR, ORTAM); assert.equal(L.ok && L.terrain.state === true, false); assert.equal(L.holes.length, 1);
  // üç yüz aynı yerde: ortak parça bir kez sayılır
  const U3 = yuzler([[0, 0, 4, 4, z(1)], [3.995, 0, 8, 4, z(1)], [3.992, 1, 7, 3, z(1)]], { tol: 0.02 }).tin; yakin(groundUnder(U3, kutu(0, 0, 8, 4), 0, 0).cover, 1, 1e-9);
  // çok ince örtüşme yüzeyi kullanılamaz yapmaz; toleranstan derini sayılır
  assert.equal(r.issues.overlap, 0); assert.ok(yuzler([[0, 0, 4, 4, z(1)], [3.9, -1, 8, 5, z(1)]]).issues.overlap > 0);
});

test('GESDC: yerleşim eskiyince çizimdeki hat boyuyla uygun denmez, boy alınmaz; yeniden yerleştirince sonuç döner', () => {
  const K = saha({ hedef: [26, 0] }), kod = (c) => E.elecResult(K.design).checks.filter((k) => k.code === c), ok = (c) => kod(c).map((k) => k.ok);
  Object.assign(E.elecCfg('fv-1').string, { L: 40 }); // girilen boy çizimdekinden uzun
  ciz(K);
  const once = E.elecResult(K.design); assert.deepEqual(ok('PVE.STR.VD'), kod('PVE.STR.VD').map(() => true), kod('PVE.STR.VD').map((k) => k.message).join()); assert.ok(once.totals.drawnStr_m > 0);
  K.degis(K.yuz, (e) => { for (const c of ['corner1', 'corner2', 'corner3', 'corner4']) e[c].z = 100 + 0.6 * e[c].x; });
  assert.notEqual(Y.layoutStale(K.L), '');
  const r = E.elecResult(K.design);
  for (const c of ['PVE.STR.VD', 'PVE.VD.TOTAL']) assert.deepEqual([...new Set(ok(c))], [null], c);
  assert.match(kod('PVE.STR.VD')[0].message, /eski yerleşim/); assert.equal(r.totals.drawnStr_m, null); assert.notEqual(r.ok, true);
  ciz(K); assert.ok(E.elecResult(K.design).totals.drawnStr_m > once.totals.drawnStr_m); assert.ok(ok('PVE.STR.VD').every((v) => v !== null));
});

test('GESDC: arazi onay beklerken gerilim düşümü "uygun" olmaz, çizimden boy alınmaz; onaylanınca sonuç döner', () => {
  const K = saha({ hedef: [26, 0] }); Object.assign(E.elecCfg('fv-1').string, { L: 40 }); ciz(K);
  const vd = () => E.elecResult(K.design).checks.filter((k) => k.code === 'PVE.STR.VD'); assert.ok(vd().length && vd().every((k) => k.ok === true));
  K.doc.units = 0; ciz(K); assert.equal(A.terrainState(K.T.id).state, null); assert.equal(Y.layoutStale(K.L, K.doc), '');
  assert.ok(vd().every((k) => k.ok === null && /kontrol edilemedi: arazi yüzeyi onay bekliyor/.test(k.message))); const r = E.elecResult(K.design); assert.notEqual(r.ok, true); assert.equal(r.totals.drawnStr_m, null); assert.equal(r.totals.runOpen.wait, true);
  K.s.losses.dcFromElec = true; assert.ok(PY.buildInputs(K.s).info.notes.some((n) => /arazi yüzeyi onay bekliyor/.test(n))); K.s.losses.dcFromElec = false;
  K.doc.units = 6; ciz(K); assert.ok(vd().every((k) => k.ok === true));
});
test('GESDC: düz yerleşimde de sınır değişince eski hat boyu kullanılmaz; başka projenin kaydına bakılmaz', () => {
  const K = saha({ arazi: null, hedef: [26, 0] }); ciz(K);
  assert.ok(E.elecResult(K.design).totals.drawnStr_m > 0); K.tasi(K.sinir, 100);
  assert.equal(E.elecResult(K.design).totals.drawnStr_m, null);
});

test('GESVERIM: hat arazi verisi dışından geçiyor ya da yerleşim eskiyse GESDC kablo kaybı bilinmiyor yazılır; elle kayıp geçerlidir', () => {
  const K = saha({ arazi: kutu(-20, -20, 60, 60), hedef: [61, 0] }), R = ciz(K);
  assert.ok(R.cabling.totals.gap > 0); assert.equal(R.cabling.totals.longest, null);
  K.s.losses.dcFromElec = true; const v = PY.runProjectYield(K.s).res;
  assert.equal(v.complete, false); assert.ok(v.missing.some((m) => /DC kablo kaybı/.test(m)), v.missing.join()); assert.ok(v.notes.some((m) => /arazi verisi dışında/.test(m)), v.notes.join('\n'));
  assert.ok(PY.buildInputs(K.s).cfg.losses.dcWiring_pct < 1.4, 'geçici değer GESDC\'den');
  K.s.losses.dcFromElec = false; assert.equal(PY.runProjectYield(K.s).res.complete, true);
  const Q = saha({ hedef: [26, 0] }); ciz(Q); Q.s.losses.dcFromElec = true; assert.equal(PY.runProjectYield(Q.s).res.complete, true);
  Q.tasi(Q.sinir, 2); assert.ok(PY.buildInputs(Q.s).info.unknown.some((m) => /DC kablo kaybı/.test(m)));
});

test('arazi parselle aynı kareyken yana eğimde kenar masaları boş kalmaz', () => {
  for (const [g, tilt] of [[0.1, 25], [-0.1, 25], [0.07, 15], [-0.2, 10]]) for (const k of [1, 1000]) {
    const T = yuzler([[k, 0, k + 50, 50, (x) => 100 + g * (x - k)]]).tin, p = { ...PRM, tilt, boundary: kutu(k, 0, k + 50, 50) };
    const a = layoutTerrain(p, T, SINIR, ORTAM), genis = yuzler([[k - 30, -30, k + 80, 80, (x) => 100 + g * (x - k)]]).tin, b = layoutTerrain(p, genis, SINIR, ORTAM);
    assert.equal(a.holes.length, 0, `${g} ${tilt}`); assert.deepEqual([a.tables.length, a.modules.length, a.terrain.state], [b.tables.length, b.modules.length, b.terrain.state]);
    a.tables.forEach((q, i) => { yakin(q.u0, b.tables[i].u0, 1e-6); for (const [x, y] of q.corners) assert.ok(x > k - 1e-6 && x < k + 50 + 1e-6 && y > -1e-6 && y < 50 + 1e-6); });
    if (g === 0.1) { yakin(a.tables[0].u0 - arrayFrame(180, 90).toLocal([k, 0])[0], 4 * Math.sin(25 * RAD) * Math.sin(Math.atan(0.1)), 1e-6); assert.equal(a.modules.length % 20, 0); }
  }
  // gerçekten boş yer yine boş kalır
  const T = yuzler([[6, 0, 50, 50, (x) => 100 + 0.1 * x]]).tin, L = layoutTerrain({ ...PRM, boundary: kutu(0, 0, 50, 50) }, T, SINIR, ORTAM);
  assert.ok(L.holes.length > 0 && L.holes.every((q) => q.why === 'ground')); assert.equal(L.terrain.state, null);
});

// rc.9: eskiden plandaki şerit aralığı + yana kayma (1,897139 m) bekleniyordu; kablo masa düzleminde gider, şeritler orada tam bir modül boyu (2 m) aralıklıdır
test('eğik masada şerit değiştiren köprü: masa düzlemindeki boy', () => {
  const T = yuzler([[-50, -50, 80, 80, (x) => 100 + 0.1 * x]]).tin, L = layoutTerrain({ ...PRM, boundary: kutu(0, 0, 10.2, 5), pitchMode: 'manual', pitch: 5 }, T, SINIR, ORTAM), rt = terrainRoute(T, L), m = L.modules;
  assert.equal(m.length, 20);
  const boy = 2; // modül boyu 2 m, şerit arası boşluk 0
  yakin(rt(m[9], m[19], 'jumper').len, boy, 1e-9);
  const kur = (leadReach) => assignStrings(L, { ns: 20, stringsPerMppt: 1, mppts: 1, nInv: 1 }, { leadReach, slack: 0, route: rt }).totals;
  assert.deepEqual([kur(1.95).nJumpers, kur(1.95).connectors, kur(2.05).nJumpers, kur(2.05).connectors], [1, 6, 0, 4]);
  // iki çapraz yönde aynı boy
  yakin(rt(m[0], m[11], 'jumper').len, 1 + boy, 1e-9); yakin(rt(m[1], m[10], 'jumper').len, 1 + boy, 1e-9);
});

/** Güneye doğru yükselen yamaçta arka arkaya masalar */
const yamac = (g, tilt = 5, n = 10) => {
  const T = yuzler([[-10, 0, 20, 120, (x, y) => 100 - g * y]]).tin;
  return { T, L: layoutTerrain({ ...PRM, nCols: 4, tilt, boundary: kutu(0, 0, 4, 12 * n), pitchMode: 'manual', pitch: 12 }, T, { ...SINIR, cMin: 0.6 }, { ...ORTAM, zErr: 0 }) };
};
test('gölge ızgarası: güneş arazi ufkunu geçerken tek anın gölgesi doğrudan hesabınkidir', () => {
  for (const g of [0.2, 0.15]) {
    const { T, L } = yamac(g), S = buildShade(L, T, { nb: 2, azimuth: 180, beta: 5 });
    let gecis = 0;
    for (let el = 1; el < 25; el += 0.55) for (const az of [180, 187.3, 151]) {
      const a = S.at(el, az), b = S.direct(el, az);
      yakin(a.hill[0], b.hill[0], 1e-9, `arazi ${el} ${az}`); yakin(a.fs[0], b.fs[0], 0.06, `masa ${el} ${az}`);
      if (a.hill[0] < 1 && a.fs[0] > 0.3) gecis++;
    }
    assert.ok(gecis > 0);
  }
  const { T, L } = yamac(0.2), S = buildShade(L, T, { azimuth: 180, beta: 5 }), a = S.at(11.25, 180); assert.equal(a.hill[0], 0); assert.ok(a.fs[0] > 0.85, `${a.fs[0]}`);
});
test('gölge ızgarası: hazırlık ufuk geçişlerini de hesaplar, ilerleme geri gitmez', () => {
  const { T, L } = yamac(0.2), S = buildShade(L, T, { azimuth: 180, beta: 5 }), el = [], az = [];
  for (let k = 0; k < 60; k++) { el.push(6 + 0.13 * k); az.push(150 + k); }
  const sun = { zenith: el.map((x) => 90 - x), elevation: el, azimuth: az };
  let son = 0; for (const { done, total } of S.prepare(sun)) { assert.ok(total > 0 && done / total >= son - 1e-12 && done <= total); son = done / total; }
  assert.equal(son, 1); const n = S.nodes; el.forEach((x, i) => S.at(x, az[i])); assert.equal(S.nodes, n, 'yıllık hesapta yeni düğüm açılmaz');
});

test('tek masada da açık denetimin boş sınırı kontrol edilemedi', () => {
  const T = yuzler([[-20, -20, 40, 40, () => 100]]).tin, p = { ...PRM, boundary: kutu(0, 0, 10, 5), pitchMode: 'manual', pitch: 5 }, son = (G) => layoutTerrain(p, T, { ...SINIR, ...G }, ORTAM);
  assert.equal(son({}).tables.length, 1); assert.equal(son({}).terrain.state, true);
  const b = son({ stepMax: null, kinkMax: null }); assert.equal(b.terrain.state, null); assert.deepEqual(b.terrain.stats.why, { 'STEP:limit': 1, 'KINK:limit': 1 });
  assert.equal(son({ kinkMax: null }).terrain.state, null); assert.equal(son({ stepMax: null, kinkMax: null, cont: false }).terrain.state, true);
  assert.equal(tableChecks({ ...b.tables[0], nb: undefined }, { ...SINIR, stepMax: null }, ORTAM).state, null);
});

test('gölge kapalıyken gölgeli ışınım gölgesize eşittir (Perez ufuk bandı eksi)', () => {
  const M = tablePlane({ u0: 0, v0: 0, z0: 0, W: 10, L: 4, beta: 25 }), lay = { tables: [{ id: 0, plane: M, cols: 1, modules: [0] }], modules: [{ id: 0, table: 0 }], terrain: { state: true, holes: { ground: 0 } } };
  const plane = { tilt: 25, surfAz: 180, model: 'perez', albedo: 0.2, iam: 'none' }, O = makeTerrainOptics({ shade: buildShade(lay, null, { azimuth: 180, beta: 25 }), shading: false, plane });
  const g = { sun: { zenith: 85, elevation: 5, azimuth: 105 }, ghi: 300 + 100 * Math.sin(5 * RAD), dni: 100, dhi: 300, doy: 355, albedo: 0.2 }, r = O.step(g);
  const x = totalIrradiance({ tilt: 25, surfAz: 180, ...g.sun, ghi: g.ghi, dni: 100, dhi: 300, doy: 355, albedo: 0.2, model: 'perez', svf: 1 });
  assert.ok(x.poa_circumsolar > x.poa_sky_diffuse, 'örnek bu durumu kurar'); yakin(r.G, x.poa_global, 1e-9); yakin(r.Gsh, r.G, 1e-9); yakin(r.Giam, r.G, 1e-9);
});

test('evirici noktası modülün tam altındaysa hattı düşey çizilir', () => {
  const K = saha({ parsel: kutu(0, 0, 10, 5) }), m0 = Y.computeLayout(K.L).layout.modules[0];
  K.L.targets = [[m0.center[0], m0.center[1]]];
  const r = ciz(K), kablo = K.doc.order.map((id) => K.doc.items.get(id).e).filter((e) => e.layer === Y.LAYERS.cable);
  assert.equal(kablo.length, 2 * r.cabling.strings.length); yakin(r.cabling.strings[0].plus, 1.05, 1e-9);
  const e = kablo.find((q) => q.pvString === 'E1.M1.S1+'), [a, b] = e.vertices; assert.equal(e.vertices.length, 2);
  yakin(a.x, b.x, 1e-9); yakin(a.y, b.y, 1e-9); yakin(a.z, 100, 1e-9); yakin(b.z, m0.center3[2], 1e-9);
});
