// GES yerleşiminin eskime uyarısı, STRING / GESVERIM farkları ve yakalanan kot (Z): bağımsız denetimde bulunan hatalar.
// Modül, evirici ve iklim KURGUSALDIR.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as M from '@mlightcad/libredwg-web';
import { cizim } from './_senaryo.js';
import { setHost, getHost } from '../src/ext-api.js';
import { newLayout, linkDesign, placeLayout, geomFromEntities, layoutStale, designDiffs, pvlStore } from '../src/ext/pvlayout.js';
import { newDesign, assignRecord, reportSection as stringReport } from '../src/ext/pvstrings.js';
import { yieldStore, runProjectYield } from '../src/ext/pvyield.js';
import { elecCfg } from '../src/ext/pvelec.js';
import { packWeather } from '../src/pv/weather.js';
import { sunPosition } from '../src/pv/sun.js';
import { commitImport, S as CAT } from '../src/ext/catalog.js';
import { CadDocument } from '../src/document.js';
import { parseDrawing } from '../src/parsecore.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { SYSVARS } from '../src/sysvars.js';
import { entityInfo } from '../src/modify2.js';
import * as A from '../src/ext/pvterrain.js';
import '../src/ext/solid3dcmds.js';

const cl = (o) => JSON.parse(JSON.stringify(o));
const gen = JSON.parse(readFileSync(new URL('../data/catalog/generic/pv-ornek.json', import.meta.url), 'utf8')).items;
const kayit = (id, base, pv = {}) => { const r = cl(gen.find((g) => g.id === base)); Object.assign(r, { id, description: id, source: { type: 'user', ref: 'kurgusal' } }); Object.assign(r.pv, pv); if (pv.Vdc_max_V) delete r.pv.effCurve; return r; };
const KATALOG = [kayit('mod-a', 'gen-pv-mod-ornek-550'), kayit('inv-250', 'gen-pv-inv-ornek-50k', { Vdc_max_V: 1500, Vmppt_min_V: 500, Vmppt_max_V: 1500, Vstart_V: 550, nMppt: 12, inputsPerMppt: 2, Imax_mppt_A: 40, Isc_max_mppt_A: 60, Pdc_max_W: 375000, Pac_nom_W: 250000, Pac_max_W: 250000, Vac_V: 800, Iac_max_A: 181 })];
function iklim() {
  const lat = 39, lon = 32.5, tz = 3, n = 8760, t = new Float64Array(n), ghi = new Float64Array(n);
  for (let i = 0; i < n; i++) { t[i] = Date.UTC(2023, 0, 1) - tz * 3600000 + i * 3600000 + 1800000; const cz = Math.cos((sunPosition(t[i], lat, lon).zenith * Math.PI) / 180); ghi[i] = cz > 0 ? 900 * cz : 0; }
  return packWeather({ source: 'csv', meta: { lat, lon, tz, elev: 900, name: 'Kurgusal' }, n, stepMin: 60, stamp: 'start', t, ghi, dni: new Float64Array(n).fill(NaN), dhi: new Float64Array(n).fill(NaN), tAir: new Float64Array(n).fill(15), ws: new Float64Array(n).fill(2), warnings: [] });
}
const W0 = iklim();
let sonHost, lib;
before(async () => { try { sonHost = getHost(); } catch { sonHost = null; } lib = await M.LibreDwg.create(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')); });
after(() => { SYSVARS.set('OSNAPZ', 0); if (sonHost) setHost(sonHost); });
const dxfAc = (doc) => { const s = writeDxf2004(doc), u = typeof s === 'string' ? new TextEncoder().encode(s) : s, d = new CadDocument(); d.load(parseDrawing(lib, M, 'a.dxf', u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength)), 'a.dxf'); return d; };

/** 520 modül, birim K/m, sol alt köşe (ox, oy) m */
function santral({ units = 6, K = 1, ox = 0, oy = 0 } = {}) {
  const W = cizim(), doc = W.doc; doc.units = units;
  const P = { list: [], cur: 0, source: null, ext: { pvweather: { v: 1, sets: [{ id: 'iv-1', name: 'Yıl', data: W0, horizon: null }], cur: 'iv-1', seq: 1, plane: { tilt: 25, surfAz: 180, model: 'perez', albedo: 0.2, iam: 'ashrae', horizonDiffuse: false } } } };
  setHost({ ...getHost(), project: () => P, saveProject() {}, unitMm: () => 1000 / K, fmt: (v, d = 2) => (v == null ? '—' : (+v).toFixed(d)) });
  commitImport(cl(KATALOG), 'project', 'replace');
  const d = newDesign('Saha'); assignRecord(d, CAT.store.get('mod-a')); assignRecord(d, CAT.store.get('inv-250'));
  d.site = { Tmin: -15, TambMax: 40, G: 1000 }; d.config = { ns: 26, np: 2, mpptsUsed: 10, nInv: 1 }; d.report = true;
  const S = { W, doc, P, d, K, ox, oy };
  S.L = yerlesim(S, 0, 'Yer');
  return S;
}
function yerlesim({ W, doc, d, K, ox, oy }, dx, ad, prm = {}) {
  W.go('PLINE', ...[[0, 0], [78, 0], [78, 46], [0, 46]].map(([x, y]) => `${(ox + dx + x) * K},${(oy + y) * K}`), 'c');
  const L = newLayout(geomFromEntities([W.last('LWPOLYLINE')], doc.blocks), ad), s = pvlStore(); linkDesign(L, d);
  if (!s.layouts.includes(L)) s.layouts.push(L);
  Object.assign(L.prm, { nCols: 13, nRows: 2, setback: 1, pitchMode: 'manual', pitch: 9, fillPartial: false }, prm); L.targets = [[(ox + dx + 70) * K, (oy + 23) * K]];
  const r = placeLayout(doc, L); assert.ok(r.ok, r.errors?.join());
  return L;
}
const modul = (doc, L) => doc.order.filter((i) => { const e = doc.items.get(i).e; return e.pvLayout === L.id && e.type === 'INSERT'; });
const tasi = ({ W }, id, dx) => { W.ed.sel.clear(); W.ed.sel.add(id); W.go('MOVE', '0,0', `${dx},0`); };

for (const [ad, o] of [['mm, UTM', { units: 4, K: 1000, ox: 500000, oy: 4400000 }], ['cm, UTM', { units: 5, K: 100, ox: 500000, oy: 4400000 }], ['m, kesirli UTM sınırı', { units: 6, K: 1, ox: 500000.123456789, oy: 4400000.987654321 }]]) {
  test(`DXF'e kaydedip açmak yerleşimi "eski" yapmaz; 1 mm taşınan modül yine yakalanır (${ad})`, () => {
    const S = santral(o), { doc, L } = S;
    assert.equal(layoutStale(L, doc), '');
    const acilan = dxfAc(doc); assert.equal(modul(acilan, L).length, 520);
    assert.equal(layoutStale(L, acilan), '');
    tasi(S, modul(doc, L)[3], 0.001 * o.K); assert.match(layoutStale(L, doc), /modül: yeri/);
    assert.match(layoutStale(L, dxfAc(doc)), /modül: yeri/, 'gerçek değişiklik dosyadan sonra da görünür');
    S.W.go('U'); assert.equal(layoutStale(L, doc), '');
  });
}

test('bir çizimde iki yerleşim: yalnız değişen "eski" olur, öteki etkilenmez', () => {
  const S = santral(), { doc, L, d } = S; d.config.nInv = 2;
  const L2 = yerlesim(S, 100, 'İki'); placeLayout(doc, L);
  tasi(S, modul(doc, L2)[5], 0.01);
  assert.equal(layoutStale(L, doc), ''); assert.match(layoutStale(L2, doc), /^İki: /);
  S.W.go('U'); assert.equal(layoutStale(L2, doc), '');
});

test('arazi izi DXF\'in 15 hanesinden sonra aynı kalır (tam duyarlı ölçüm noktaları)', () => {
  const W = cizim(), project = { list: [], ext: {} };
  setHost({ ...getHost(), doc: W.doc, modelDoc: W.doc, project: () => project, saveProject() {}, unitMm: () => 1 });
  W.doc.units = 4;
  const E = [];
  for (let i = 0; i < 3000; i++) { const x = (i % 60) * 5 + Math.sin(i * 12.9898) * 1.7, y = Math.floor(i / 60) * 5 + Math.cos(i * 78.233) * 1.7; E.push({ type: 'POINT', layer: 'N', colorIndex: 256, position: { x: (500000 + x) * 1000, y: (4400000 + y) * 1000, z: (900 + Math.sin(x / 40) * 3) * 1000 } }); }
  W.doc.addLayer?.('N'); W.doc.addEntities('x', E);
  const T = A.newTerrain({ rule: { layers: ['N'], kinds: ['point'] } }), k0 = A.terrainState(T.id, W.doc).key;
  assert.ok(k0); assert.equal(A.terrainState(T.id, dxfAc(W.doc)).key, k0);
  W.doc.modifyIds('x', [W.doc.order[7]], (e) => { e.position.z += 1; });
  assert.notEqual(A.terrainState(T.id, W.doc).key, k0, '1 mm kot değişimi görünür');
});

test('STRING tasarımında gücü aynı başka modül seçilince STRING raporu da çizimdeki yerleşimin eski olduğunu yazar', () => {
  const { L, d, doc } = santral();
  d.moduleId = 'mod-y'; d.moduleLabel = 'Y';
  const D = { o: [], heading() {}, kv() {}, para(x) { this.o.push(x); }, table() {} }; stringReport(D);
  assert.match(D.o.join('\n'), /eski modül kaydıyla kuruldu, STRING tasarımındaki modül Y/);
  assert.equal(placeLayout(doc, L).ok, true); assert.deepEqual(designDiffs(d.id), []);
});

test('GESVERIM: aynı tasarımın başka yöne bakan ikinci yerleşimi varken tek düzlemin verimi tamam sayılmaz', () => {
  const S = santral(), { d, doc, L } = S; d.config.nInv = 2; placeLayout(doc, L);
  const s = yieldStore(); s.designId = d.id; s.planeFrom = 'layout';
  const L2 = yerlesim(S, 100, 'İki'), tek = /yalnız Yer yerleşiminden/; elecCfg(d.id).string.L = 95; // çizimdeki en uzun hat 87,3 m; 30 m ile kablo kaybı artık kesin sayılmaz
  let r = runProjectYield(s).res; assert.equal(r.complete, true); assert.doesNotMatch(r.warnings.join('\n'), tek); // ikisi aynı düzlem
  // kWp ve kWh/kWp elle: 2 evirici × 10 MPPT × 2 string × 26 modül × 550 W
  assert.equal(r.sizes.Pstc_W, 2 * 10 * 2 * 26 * 550); assert.ok(Math.abs(r.annual.E_grid / (r.sizes.Pstc_W / 1000) - r.annual.Yf) < 1e-6 * r.annual.Yf);
  Object.assign(L2.prm, { tilt: 10, azimuth: 90 }); placeLayout(doc, L2);
  r = runProjectYield(s).res; assert.equal(r.complete, false); assert.match(r.warnings.join('\n'), tek);
});

// ---------------------------------------------------------------- kot
const cizgi = (a, b) => ({ type: 'LINE', layer: '0', colorIndex: 256, startPoint: { x: a[0], y: a[1], z: a[2] || 0 }, endPoint: { x: b[0], y: b[1], z: b[2] || 0 } });
const kur = (...E) => { const W = cizim(), ileti = [], m = W.ed.app.message; W.ed.app.message = (s, ...a) => { ileti.push(String(s)); return m?.call(W.ed.app, s, ...a); }; W.doc.addEntities('x', E); return Object.assign(W, { ileti }); };
const EGIK = cizgi([0, 0, 5], [100, 0, 9]);

test('M2P, FROM ve .Z süzgeci yakalanan kotu taşır', () => {
  let W = kur(EGIK); W.go('POINT', 'm2p', 'end', [0.5, 0.5], 'end', [99.5, 0.5]); assert.deepEqual(W.last('POINT').position, { x: 50, y: 0, z: 7 });
  W = kur(EGIK); W.go('POINT', 'from', 'end', [0.5, 0.5], '@1,1'); assert.deepEqual(W.last('POINT').position, { x: 1, y: 1, z: 5 });
  W = kur(EGIK); W.go('POINT', '.z', 'end', [0.5, 0.5], '3,3'); assert.deepEqual(W.last('POINT').position, { x: 3, y: 3, z: 5 });
  W = kur(EGIK); W.go('POINT', '.x', '4,4', '6,6'); assert.deepEqual(W.last('POINT').position, { x: 4, y: 6, z: 0 }); // kotsuz noktalar: eskisi gibi
});

test('OSNAPZ = 1 yakalanan kotu almaz; 0 iken alınan kot komutta bir kez yazılır', () => {
  let W = kur(EGIK); W.go('LINE', 'end', [0.5, 0.5], 'end', [99.5, 0.5], '');
  assert.equal(W.last('LINE').startPoint.z, 5); assert.equal(W.ileti.filter((s) => s.includes('OSNAPZ')).length, 1);
  SYSVARS.set('OSNAPZ', 1);
  W = kur(EGIK); W.go('LINE', 'end', [0.5, 0.5], '20,20', ''); SYSVARS.set('OSNAPZ', 0);
  assert.equal(W.last('LINE').startPoint.z, 0); assert.ok(!W.ileti.some((s) => s.includes('OSNAPZ')));
  W = kur(cizgi([0, 0], [100, 0])); W.go('LINE', 'end', [0.5, 0.5], '20,20', ''); assert.ok(!W.ileti.some((s) => s.includes('OSNAPZ')), 'düz planda ileti yok');
});

test('aynı noktada hem düz hem kotlu nesne varsa geçerli yükseklikteki yakalanır', () => {
  const W = kur(cizgi([0, 0, 5], [100, 0, 5]), cizgi([0, 0], [0, 100])); W.go('LINE', 'end', [0.5, 0.5], '20,20', '');
  assert.equal(W.last('LINE').startPoint.z, 0);
});

test('EXTEND eğik çizgiyi kendi doğrultusunda uzatır', () => {
  const W = kur(cizgi([0, 0, 0], [40, 0, 4]), cizgi([50, -10], [50, 10])); W.go('EXTEND', [39, 0], '');
  const e = W.doc.items.get(W.doc.order[0]).e.endPoint; assert.equal(e.x, 50); assert.ok(Math.abs(e.z - 5) < 1e-9);
});

test('DIST, MEASUREGEOM ve LIST: uçların kotu farklıysa ΔZ ve eğik uzunluk da yazılır (3-4-5 üçgeni)', () => {
  const e = cizgi([0, 0, 0], [30, 0, 40]);
  for (const k of ['DIST', 'MEASUREGEOM']) {
    const W = kur(e); W.go(k, 'end', [0.5, 0], 'end', [29.5, 0]); assert.match(W.ileti.join('\n'), /ΔZ 40 +eğik uzunluk 50/, k); W.ed.cancel(true);
    const D = kur(cizgi([0, 0], [30, 0])); D.go(k, 'end', [0.5, 0], 'end', [29.5, 0]); assert.doesNotMatch(D.ileti.join('\n'), /ΔZ/, k); D.ed.cancel(true);
  }
  assert.match(entityInfo(e).join('\n'), /ΔZ 40\.000 +eğik uzunluk 50\.000/); assert.doesNotMatch(entityInfo(cizgi([0, 0], [30, 0])).join('\n'), /ΔZ/);
});
