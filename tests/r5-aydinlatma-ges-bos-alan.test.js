// Boş bırakılan alan 0 değildir: aydınlatma ve GES pencerelerinde boşaltılan alan hesaba sessizce 0 olarak girmez, eksik girdi
// adıyla bildirilir ("kontrol edilemedi"); seçilen kayıp eksik girdi yüzünden sessizce düşmez.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom, h, El } from './_dom.js';
import { registry, setHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { addFile } from '../src/light/phfile.js';
import { layoutArray, LAYOUT_DEFAULTS } from '../src/pv/layout.js';
import { packWeather } from '../src/pv/weather.js';
import { runYield } from '../src/pv/yield.js';
import { profileRows } from '../src/light/emerg-doc.js';
import * as LA from '../src/ext/lightauto.js';
import * as SC from '../src/ext/scenes.js';
import * as pvl from '../src/ext/pvlayout.js';
import { buildInputs, yieldStore } from '../src/ext/pvyield.js';
import '../src/ext/photometry.js';
import '../src/ext/ugr.js';
import { ldtText, G19, C24 } from './photometry-fixtures.js';
import { MOD, INV, SITE } from './pvstrings-fixtures.js';

const LDT = ldtText({ Isym: 1, Mc: 24, Dc: 15, cAngles: C24, gAngles: G19, planes: [G19.map((g) => (g <= 90 ? 300 * Math.cos((g * Math.PI) / 180) + 50 : 0))], flux: 4000 });
function host() {
  installDom();
  Object.defineProperty(El.prototype, 'options', { configurable: true, get() { return this.querySelectorAll('option'); } });
  const doc = new CadDocument(); doc.units = 4;
  const project = { list: [], ext: {} }, sel = new Set(), H = { said: [] };
  const S = project.ext.photometry = { params: { Hm: 2.8, wp: 0.85, MF: 0.8, spacing: 0.5 }, runs: [], calc: {}, files: {}, types: [], blockMap: { ARM1: { type: 'A' } } };
  S.types.push({ id: 'A', hash: addFile(S, 'test.ldt', LDT), phi: '', lampSet: 0, Hm: '', c0: 0, emitL: 0.6, emitW: 0.6 });
  doc.blocks.set('ARM1', { name: 'ARM1', basePoint: { x: 0, y: 0, z: 0 }, entities: [{ type: 'LINE', layer: '0', startPoint: { x: -1, y: 0, z: 0 }, endPoint: { x: 1, y: 0, z: 0 } }] });
  const ring = { type: 'LWPOLYLINE', layer: '0', flag: 1, constantWidth: 0, vertices: [[0, 0], [8000, 0], [8000, 6000], [0, 6000]].map(([x, y]) => ({ x, y, bulge: 0 })) };
  const ids = doc.addEntities('x', [ring, ...[[2000, 1500], [6000, 1500], [2000, 4500], [6000, 4500]].map(([x, y]) => ({ type: 'INSERT', layer: '0', name: 'ARM1', insertionPoint: { x, y, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0, columnCount: 1, rowCount: 1 }))]);
  const app = { fileName: '', message: (m) => H.said.push(m) };
  const ed = { doc, sel, app, tool: null, finishTool() {}, setPrompt() {}, run() {} };
  setHost({ h, doc, modelDoc: doc, app, editor: ed, $: () => null, project: () => project, saveProject() {}, unitMm: () => 1, renderLayers() {}, renderer: { request() {} }, toast: (m) => H.said.push(m), fmt: (v, d = 2) => (v == null || v === '' || !Number.isFinite(+v) ? '—' : String(+(+v).toFixed(d))),
    openDlg: (fn) => new Promise((res) => { H.form = new El('form'); fn(H.form, res, () => {}); }) });
  return Object.assign(H, { doc, project, ed, ids, S });
}
const btn = (f, label) => f.querySelectorAll('button').find((b) => b.textContent === label);
const field = (f, k) => f.querySelectorAll('input').find((i) => i.getAttribute('data-k') === k);
const type = (i, v) => { i.value = v; i.fire('input'); };

test('FOTOMETRİ: boş çalışma düzlemi / montaj yüksekliği 0 m (döşeme) sayılmaz', () => {
  const H = host(); H.ids.forEach((id) => H.ed.sel.add(id));
  for (const [k, re] of [['wp', /Çalışma düzlemi yüksekliği geçersiz/], ['Hm', /montaj yüksekliği yok/]]) {
    const old = H.S.params[k];
    registry.actions.photometry(H.ed, H.ed.app); btn(H.form, 'Hesapla').fire('click');
    assert.match(H.form.textContent, /Eort = /, 'dolu alanla hesaplanır');
    H.S.params[k] = '';
    registry.actions.photometry(H.ed, H.ed.app); btn(H.form, 'Hesapla').fire('click');
    assert.match(H.form.textContent, re); assert.doesNotMatch(H.form.textContent, /Eort = /);
    H.S.params[k] = old;
  }
});

test('UGRNOKTA: boş göz yüksekliği döşeme (0 m) sayılmaz', () => {
  const H = host(); H.ids.forEach((id) => H.ed.sel.add(id));
  for (const [eyeH, re, no] of [[1.2, /UGR maks/, /geçersiz/], ['', /Göz yüksekliği geçersiz/, /UGR maks/]]) {
    H.project.ext.ugr = { params: { eyeH }, runs: [], tables: [], tcalc: {} };
    registry.actions.ugrpoint(H.ed, H.ed.app);
    const tool = registry.tools.ugrpoint_pick(H.ed); tool.onPoint([4000, 3000]); tool.finish();
    btn(H.form, 'Hesapla').fire('click');
    assert.match(H.form.textContent, re); assert.doesNotMatch(H.form.textContent, no);
  }
});

test('SAHNE: boş çalışma düzlemi 0 m sayılmaz, çalışma "hesaplanamadı" olur', () => {
  const H = host(), s = SC.createStudy(H.doc, H.ids.slice(1), [0, 0, 8000, 0, 8000, 6000, 0, 6000]);
  assert.ok(s.perGroup);
  s.params.wp = '';
  assert.throws(() => SC.computeStudy(H.doc, s), /Çalışma düzlemi yüksekliği geçersiz/);
});

test('ARMYERLES: boş U0 / çalışma düzlemi / H hesaba 0 girmez, alan adıyla istenir; .vcad açılışında 0 olmaz', () => {
  const H = host();
  assert.ok(LA.cmdLayout(H.ed, [H.ids[0]], {}).rows[0].res);
  for (const [k, re] of [['U0min', /U0/], ['wp', /Çalışma düzlemi/], ['H', /Oda yüksekliği/], ['E', /Hedef/]]) {
    const P = LA.docState(H.doc).params, old = P[k];
    P[k] = '';
    assert.throws(() => LA.cmdLayout(H.ed, [H.ids[0]], { place: true }), re);
    assert.equal(P[k], ''); // kullanıcının boş alanı kendiliğinden dolmaz
    const d2 = new CadDocument(); LA.loadNative(d2, JSON.parse(JSON.stringify(LA.saveNative(H.doc))));
    assert.equal(LA.docState(d2).params[k], LA.DEFAULTS[k]);
    P[k] = old;
  }
});

test('ACILBELGE: armatür gücü boşsa merkezi akü "0 Ah" değil "kontrol edilemedi"', () => {
  const H = host(), P = LA.docState(H.doc).params;
  P.central = true;
  H.doc.addEntities('x', [{ type: 'INSERT', layer: '0', name: 'VC_ACIL_AYD', insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 }]);
  assert.ok(LA.docData(H.doc).battery.Ah > 0);
  P.lumW = '';
  const d = LA.docData(H.doc), rows = profileRows({ battery: d.battery, central: d.central }).filter((r) => r.group === 'Merkezi akü');
  assert.equal(d.battery, null);
  assert.equal(rows.length, 1); assert.match(rows[0].value, /kontrol edilemedi/);
});

test('GUNESKONUM / GESSIRA: boş alan 0 saklanmaz; sonuç yerine eksik alan yazılır', () => {
  const H = host();
  registry.actions.pvsun(H.ed); type(field(H.form, 'lon'), '');
  assert.equal(H.project.ext.pvlayout.sunCalc.lon, null);
  assert.match(H.form.textContent, /Boş bırakılan alanları girin: Boylam/); assert.doesNotMatch(H.form.textContent, /Yükselti \d/);
  type(field(H.form, 'lon'), '32.86'); assert.match(H.form.textContent, /Yükselti/);
  type(field(H.form, 'hour'), '0'); assert.match(H.form.textContent, /Yükselti/); // girilmiş 0 geçerlidir
  registry.actions.pvpitch(H.ed); type(field(H.form, 'tilt'), '');
  assert.match(H.form.textContent, /Boş bırakılan alanları girin: Eğim/); assert.doesNotMatch(H.form.textContent, /Sıra adımı d =/);
});

test('GESYERLES: boşaltılan kenar payı / eğim / kablo payı kullanılan değeriyle bildirilir', () => {
  const o = { ...LAYOUT_DEFAULTS, boundary: [[0, 0], [60, 0], [60, 40], [0, 40]], module: { length: 1.722, width: 1.134, Pmax_W: 400 } };
  assert.ok(!layoutArray(o).notes.some((n) => /Boş bırakılan/.test(n)));
  const n = layoutArray({ ...o, setback: null, tilt: null }).notes.find((x) => /Boş bırakılan/.test(x));
  assert.match(n, /Modül eğimi \[°\] = 0/); assert.match(n, /Sınır kenar payı \[m\] = 0/); assert.doesNotMatch(n, /Engel|Geçit/);
  const H = host(), L = pvl.newLayout({ boundary: [[0, 0], [60000, 0], [60000, 40000], [0, 40000]], obstacles: [], paths: [] });
  registry.actions.pvlayout(H.ed, H.ed.app);
  type(field(H.form, 'slack'), '');
  assert.equal(L.cab.slack, null); assert.match(H.form.textContent, /Kablo payı \[%\] = 0/);
  type(field(H.form, 'supportSpacing'), ''); assert.match(H.form.textContent, /Ayak aralığı \[m\] = 2,5/);
});

test('GESVERIM: seçili trafo / sıra gölgesi kaybı eksik girdiyle sessizce düşmez', () => {
  const n = 48, t = Float64Array.from({ length: n }, (_, i) => Date.UTC(2023, 5, 1) + i * 3600000 + 1800000), ghi = Float64Array.from(t, (_, i) => Math.max(0, 800 * Math.sin((((i % 24) - 5) * Math.PI) / 14)));
  const w = () => ({ meta: { lat: 39, lon: 32, tz: 0, elev: 0 }, n, stepMin: 60, stamp: 'start', t, ghi, dni: new Float64Array(n).fill(NaN), dhi: new Float64Array(n).fill(NaN), tAir: new Float64Array(n).fill(20), ws: new Float64Array(n).fill(1), warnings: [] });
  const run = (losses) => runYield(w(), { simple: { Pdc_W: 100000, Pac_W: 80000, gammaPmp_pct: -0.4 } }, { plane: { tilt: 25, surfAz: 180 }, losses }).warnings.filter((x) => /kontrol edilemedi/.test(x));
  assert.deepEqual(run({ transformer: { Sn_kVA: 100, P0_W: 0, Pk_W: 1000 }, shading: { L: 2, pitch: 5, nRows: 5 } }), []); // girilmiş 0 geçerli
  assert.match(run({ transformer: { Sn_kVA: null, P0_W: 300, Pk_W: 1000 } })[0], /Trafo kaybı.*Sn/);
  assert.match(run({ transformer: { Sn_kVA: 100, P0_W: null, Pk_W: 1000 } })[0], /P0/);
  assert.match(run({ shading: { L: 2, pitch: null } })[0], /Sıra gölgesi.*Sıra adımı/);
});

test('GESVERIM: basit tanımda boş evirici verimi varsayılanla bildirilir', () => {
  const H = host();
  H.project.ext.pvweather = { v: 1, sets: [{ id: 'iv-1', name: 'K', data: packWeather({ source: 'csv', meta: { lat: 39, lon: 32, tz: 3, elev: 0, name: 'K' }, n: 2, stepMin: 60, stamp: 'start', t: Float64Array.of(0, 3600000), ghi: Float64Array.of(1, 1), dni: Float64Array.of(NaN, NaN), dhi: Float64Array.of(NaN, NaN), tAir: Float64Array.of(1, 1), ws: Float64Array.of(1, 1), warnings: [] }), horizon: null }], cur: 'iv-1', seq: 1 };
  const s = yieldStore(); s.source = 'simple';
  assert.ok(!buildInputs(s).info.notes.some((x) => /verimi girilmemiş/.test(x)));
  s.simple.etaNom_pct = null; assert.ok(buildInputs(s).info.notes.some((x) => /verimi girilmemiş/.test(x)));
});

test('GESVERIM: çatı düzlemindeki yerleşimde penceredeki gizli L / adım ile gölge kaybı uydurulmaz', () => {
  const H = host();
  H.project.ext.pvstrings = { v: 1, cur: 'a', designs: [{ id: 'a', name: 'A', module: { ...MOD }, inverter: { ...INV }, site: { ...SITE }, config: { ns: 18, np: 1, nInv: 1 } }] };
  const n = 24, w = { source: 'csv', meta: { lat: 39, lon: 32, tz: 3, elev: 0, name: 'K' }, n, stepMin: 60, stamp: 'start', t: Float64Array.from({ length: n }, (_, i) => Date.UTC(2023, 5, 1) + i * 3600000), ghi: new Float64Array(n).fill(100), dni: new Float64Array(n).fill(NaN), dhi: new Float64Array(n).fill(NaN), tAir: new Float64Array(n).fill(20), ws: new Float64Array(n).fill(1), warnings: [] };
  H.project.ext.pvweather = { v: 1, sets: [{ id: 'iv-1', name: 'K', data: packWeather(w), horizon: null }], cur: 'iv-1', seq: 1, plane: { tilt: 25, surfAz: 180, model: 'perez', albedo: 0.2, iam: 'ashrae', horizonDiffuse: false } };
  const L = pvl.newLayout({ boundary: [[0, 0], [60000, 0], [60000, 40000], [0, 40000]], obstacles: [], paths: [] });
  L.prm.mount = 'inplane';
  const s = yieldStore(); s.losses.shadingOn = true; s.losses.shadingFromLayout = true;
  let I = buildInputs(s);
  assert.equal(I.cfg.losses.shading, null); assert.ok(I.info.notes.some((x) => /gölge yok/.test(x)));
  L.prm.mount = 'flat'; I = buildInputs(s); assert.ok(I.cfg.losses.shading.pitch > 0);
});
