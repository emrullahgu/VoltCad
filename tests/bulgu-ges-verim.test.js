// GESVERIM: bayat sonuç, olanaksız katsayı / kayıp ve sessizce düşen kayıplar (pro-aydinlatma 8, 9, 10).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registry, setHost, pvYieldResult } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { packWeather } from '../src/pv/weather.js';
import { sunPosition } from '../src/pv/sun.js';
import { runYield } from '../src/pv/yield.js';
import { makeDcModel } from '../src/pv/dcmodel.js';
import { pvlStore } from '../src/ext/pvlayout.js';
import { evaluate, createContext } from '../src/rules.js';
import { yieldStore, buildInputs, runProjectYield, reportSection, savedYieldState } from '../src/ext/pvyield.js';
import { MOD, INV, SITE } from './pvstrings-fixtures.js';

const node = (tag, attrs, ...kids) => ({ tag, attrs: attrs || {}, kids: kids.flat().filter((k) => k != null), replaceChildren(...k) { this.kids = k.flat().filter((x) => x != null); }, append(...k) { this.kids.push(...k.flat().filter((x) => x != null)); } });
function find(n, pred) { if (!n || typeof n !== 'object') return null; if (pred(n)) return n; for (const k of n.kids || []) { const r = find(k, pred); if (r) return r; } return null; }
const textOf = (n) => (n == null ? '' : typeof n === 'string' ? n : (n.kids || []).map(textOf).join(''));

function iklim() {
  const lat = 39.9, lon = 32.85, tz = 3, n = 8760, t = new Float64Array(n), ghi = new Float64Array(n), tAir = new Float64Array(n).fill(20), ws = new Float64Array(n).fill(2);
  for (let i = 0; i < n; i++) { t[i] = Date.UTC(2023, 0, 1) - tz * 3600000 + i * 3600000 + 1800000; const cz = Math.cos((sunPosition(t[i], lat, lon).zenith * Math.PI) / 180); ghi[i] = cz > 0 ? 800 * cz : 0; }
  return { source: 'csv', meta: { lat, lon, tz, elev: 900, name: 'Kurgusal' }, n, stepMin: 60, stamp: 'start', t, ghi, dni: new Float64Array(n).fill(NaN), dhi: new Float64Array(n).fill(NaN), tAir, ws, warnings: [] };
}
const W = iklim(), WDATA = packWeather(W);
const BASIT = { simple: { Pdc_W: 100000, Pac_W: 90000, gammaPmp_pct: -0.37, etaNom: 0.96 } };

function kur() {
  const doc = new CadDocument(), toasts = [], blobs = [];
  const design = { id: 'fv-1', name: 'Çatı A', module: { ...MOD }, inverter: { ...INV }, site: { ...SITE }, config: { ns: 18, np: 2, nInv: 1 } };
  const project = { list: [], cur: 0, ext: { pvstrings: { v: 1, designs: [design], cur: 'fv-1' }, pvelec: { v: 1, items: { 'fv-1': { ac: { L: null } } } },
    pvweather: { v: 1, sets: [{ id: 'iv-1', name: 'Yıl', data: WDATA, horizon: null }], cur: 'iv-1', seq: 1, plane: { tilt: 25, surfAz: 180, model: 'perez', albedo: 0.2, iam: 'ashrae', horizonDiffuse: false } } } };
  const app = { message() {} };
  const ed = { doc, sel: new Set(), app, run(n) { return registry.actions[registry.commands[n]]?.(this, {}); } };
  const H = { app, editor: ed, renderer: { request() {} }, doc, modelDoc: doc, h: node, $: () => null, toast: (m, bad) => toasts.push([m, !!bad]), fmt: String, saveBlob: async (...a) => { blobs.push(a); }, project: () => project, saveProject() {}, unitMm: () => 1000,
    openDlg: (b) => { const f = node('form'); b(f, () => {}, () => {}); H.dlg = f; return Promise.resolve(null); } };
  setHost(H);
  const rapor = () => { const s = []; reportSection({ heading() {}, kv: (r) => s.push(...r.flat()), para: (x) => s.push(x) }); return s.join('\n'); };
  return { H, ed, project, design, toasts, blobs, rapor, dugme: (a) => find(H.dlg, (n) => n.attrs?.['data-act'] === a) };
}

test('GESVERIM: girdi değişince eski sonuç bayat işaretlenir, dışa aktarılmaz ve elektrik raporunda söylenir', async () => {
  const k = kur(), s = yieldStore();
  runProjectYield(s);
  assert.doesNotMatch(k.rapor(), /BAYAT/); assert.equal(pvYieldResult().stale, false);
  await k.ed.run('GESVERIM');
  await k.dugme('pdf').attrs.onclick(); assert.equal(k.blobs.length, 1);
  // pencerede kayıp değişti
  find(k.H.dlg, (n) => n.attrs?.['data-k'] === 'mismatch_pct').attrs.oninput({ target: { value: '7' } });
  assert.match(textOf(k.H.dlg), /BAYAT/);
  for (const a of ['pdf', 'xlsx', 'csv']) { assert.equal(k.dugme(a).attrs.disabled, true, a); await k.dugme(a).attrs.onclick(); }
  assert.equal(k.blobs.length, 1, 'bayat sonuç dosyaya yazılmaz');
  assert.match(k.rapor(), /BAYAT/); assert.equal(pvYieldResult().stale, true);
  s.losses.mismatch_pct = 1;
  assert.doesNotMatch(k.rapor(), /BAYAT/, 'girdi geri alınınca sonuç yine günceldir');
  // pencere dışında: modül, iklim düzlemi, tasarım silme
  const dene = (ad, fn, geri) => { fn(); assert.match(k.rapor(), /BAYAT/, ad); geri(); assert.doesNotMatch(k.rapor(), /BAYAT/, ad); };
  dene('modül', () => { k.design.module.Pmax_W = 390; }, () => { k.design.module.Pmax_W = MOD.Pmax_W; });
  dene('düzlem', () => { k.project.ext.pvweather.plane.tilt = 10; }, () => { k.project.ext.pvweather.plane.tilt = 25; });
  dene('tasarım yok', () => { k.project.ext.pvstrings.designs = []; }, () => { k.project.ext.pvstrings.designs = [k.design]; });
  dene('ihracat sınırı', () => { s.self.exportLimit_kW = 5; }, () => { s.self.exportLimit_kW = null; });
  delete k.project.ext.pvyield.lastSummary.fp;
  assert.match(k.rapor(), /güncelliği kontrol edilemedi/);
});

test('verim: γ işareti / birimi, kayıp oranları ve evirici verimi olanaksızsa hesap yapılmaz', () => {
  const m = (g) => makeDcModel({ Pmax_W: 400 }, { gamma: g });
  // elle: γ = −0,0037, 50 °C, 1000 W/m² → 400 · (1 − 0,0037 · 25) = 363 W
  assert.ok(Math.abs(m(-0.0037).at(1000, 50).p - 363) < 1e-9);
  for (const g of [-0.37, 0.0037, 0, -0.02, -0.0000037]) assert.throws(() => m(g), /1\/K/, String(g));
  assert.throws(() => makeDcModel({ Pmax_W: 400, gammaPmp_pct: 0.35 }), /1\/K/);
  const y = (losses, sys = BASIT, cfg = {}) => runYield(W, sys, { losses, ...cfg }, { hourly: false });
  const e = y({}).annual.E_grid;
  assert.ok(e > 0);
  for (const L of [{ mismatch_pct: -20 }, { soiling_pct: 120 }, { soiling_pct: [2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, -30] }, { lid_pct: -1 }, { quality_pct: -20 }, { dcWiring_pct: -1 }, { acWiring_pct: 101 }, { availability_pct: -5 }, { degradation_pct_yr: -1 }, { otherDc_pct: -3 }]) assert.throws(() => y(L), /%/, JSON.stringify(L));
  assert.ok(y({ quality_pct: -0.75 }).annual.E_grid > y({ quality_pct: 0 }).annual.E_grid, 'küçük kalite kazancı geçerli');
  assert.throws(() => y({}, { simple: { ...BASIT.simple, etaNom: 1.2 } }), /verim/);
  assert.throws(() => y({}, BASIT, { inv: { model: 'pvwatts', etaNom: 9.6 } }), /verim/);
});

test('verim: açık ama girdisi eksik trafo / sıra gölgesi kaybı sessizce düşmez', () => {
  const y = (losses) => runYield(W, BASIT, { losses }, { hourly: false });
  const tam = { Sn_kVA: 250, P0_W: 300, Pk_W: 2750, cosphi: 1 };
  assert.equal(y({ transformer: tam }).complete, true);
  for (const k of ['Sn_kVA', 'P0_W', 'Pk_W', 'cosphi']) { const r = y({ transformer: { ...tam, [k]: null } }); assert.equal(r.complete, false, k); assert.match(r.missing.join(), /[Tt]rafo/, k); }
  assert.equal(y({ transformer: { ...tam, P0_W: -300 } }).complete, false);
  assert.equal(y({ shading: { L: 2.3, pitch: 5, nRows: 10 } }).complete, true);
  for (const k of ['L', 'pitch']) { const r = y({ shading: { L: 2.3, pitch: 5, nRows: 10, [k]: null } }); assert.equal(r.complete, false, k); assert.match(r.missing.join(), /gölge/, k); }
});

test('GESVERIM: çatıya paralel yerleşimde gizli L / adım kullanılmaz; bilinmeyen GESDC AC kaybı söylenir', () => {
  kur();
  const s = yieldStore();
  s.losses.shadingOn = true; s.losses.shadingFromLayout = true;
  const st = pvlStore();
  const ring = [[0, 0], [20, 0], [20, 12], [0, 12]];
  st.layouts.push({ id: 'y1', name: 'Çatı', geom: { boundary: ring }, prm: { mount: 'inplane', tilt: 15, azimuth: 180 } });
  const I = buildInputs(s);
  assert.equal(I.cfg.losses.shading, null);
  assert.ok(I.info.notes.some((n) => /çatıya paralel/i.test(n)));
  assert.ok(I.info.notes.some((n) => /AC kablo kaybı/.test(n)), I.info.notes.join('\n'));
  // hesaplanamayan düz yerleşim: pencerede görünmeyen 2,3 m / 5 m yerine eksik
  st.layouts[0].prm = { mount: 'flat', tilt: 15, azimuth: 180 }; st.layouts[0].geom = {};
  const r = runProjectYield(s).res;
  assert.equal(r.complete, false); assert.match(r.missing.join(), /gölge/);
});

test('GESVERIM: eski sürümün izi olmayan kaydı MESAJLAR\'da "kontrol edilemedi", girdisi değişmişse BAYAT; güncel kayıtta susar', () => {
  const k = kur(), s = yieldStore(), bul = () => evaluate(createContext({ doc: k.H.doc, project: k.project }), {}).findings.filter((f) => f.code === 'GESV.BAYAT').map((f) => f.severity);
  runProjectYield(s); assert.deepEqual(bul(), []);
  s.losses.mismatch_pct = 7; assert.deepEqual(bul(), ['warning']); s.losses.mismatch_pct = 1;
  delete k.project.ext.pvyield.lastSummary.fp; assert.deepEqual(bul(), ['unchecked']); assert.match(savedYieldState(s).text, /güncelliği kontrol edilemedi/);
  k.design.config.np = 1; assert.deepEqual(bul(), ['warning'], 'kurulu güç değişmiş');
});
