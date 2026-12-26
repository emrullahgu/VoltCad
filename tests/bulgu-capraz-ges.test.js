// Çapraz inceleme: GES sonuçlarının parmak izi kaydet / aç ve belge dili değişikliğinde yanlış yere "BAYAT" olmaz.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { setHost } from '../src/ext-api.js';
import { addCatalog, setOutLang } from '../src/i18n.js';
import { CadDocument } from '../src/document.js';
import { packWeather } from '../src/pv/weather.js';
import { sunPosition } from '../src/pv/sun.js';
import * as PL from '../src/ext/pvlayout.js';
import { yieldStore, buildInputs, runProjectYield, yieldStale } from '../src/ext/pvyield.js';
import '../src/ext/pvweather.js';
import { MOD, INV, SITE } from './pvstrings-fixtures.js';

after(() => setOutLang(null));
function iklim() {
  const lat = 39.9, lon = 32.85, tz = 3, n = 8760, t = new Float64Array(n), ghi = new Float64Array(n), tAir = new Float64Array(n).fill(20.123456), ws = new Float64Array(n).fill(2);
  for (let i = 0; i < n; i++) { t[i] = Date.UTC(2023, 0, 1) - tz * 3600000 + i * 3600000 + 1800000; const cz = Math.cos((sunPosition(t[i], lat, lon).zenith * Math.PI) / 180); ghi[i] = cz > 0 ? 800 * cz : 0; }
  return { source: 'csv', meta: { lat, lon, tz, elev: 900, name: 'Kurgusal' }, n, stepMin: 60, stamp: 'start', t, ghi, dni: new Float64Array(n).fill(NaN), dhi: new Float64Array(n).fill(NaN), tAir, ws, warnings: [] };
}
const WD = packWeather(iklim());
function kur() {
  const doc = new CadDocument();
  const design = { id: 'fv-1', name: 'Çatı A', module: { ...MOD }, inverter: { ...INV }, site: { ...SITE }, config: { ns: 18, np: 2, nInv: 1 } };
  let project = { list: [], cur: 0, ext: { pvstrings: { v: 1, designs: [design], cur: 'fv-1' }, pvelec: { v: 1, items: { 'fv-1': { L: 40, dc: { L: 40 }, ac: { L: 30 } } } },
    pvweather: { v: 1, sets: [{ id: 'iv-1', name: 'Yıl', data: WD, horizon: null }], cur: 'iv-1', seq: 1, plane: { tilt: 25, surfAz: 180, model: 'perez', albedo: 0.2, iam: 'ashrae', horizonDiffuse: false } } } };
  const H = { app: { message() {} }, doc, modelDoc: doc, renderer: { request() {} }, toast() {}, project: () => project, saveProject() {}, unitMm: () => 1000, renderLayers() {} };
  setHost(H);
  return { doc, yenidenAc() { project = JSON.parse(JSON.stringify(project)); } };
}

test('GESVERIM: belge çıktı dili değişince (sayılar aynı) sonuç bayat sayılmaz; kaydet / aç da bayatlatmaz', () => {
  const k = kur(), s = yieldStore();
  Object.assign(s.losses, { dcFromElec: true, acFromElec: true });
  runProjectYield(s);
  const I = buildInputs(s);
  assert.ok(I.cfg.losses.dcWiringSource || I.cfg.losses.acWiringSource, 'GESDC kaybı alınmış olmalı');
  const fp = s.lastSummary.fp;
  assert.equal(yieldStale(fp, s), false);
  addCatalog('en', { 'GESDC kablo hesabı': 'GESDC cable calculation', 'GESDC evirici AC kablosu': 'GESDC inverter AC cable' });
  setOutLang('en');
  assert.equal(yieldStale(fp, s), false);
  setOutLang(null);
  k.yenidenAc();
  assert.equal(yieldStale(fp), false);
  yieldStore().losses.mismatch_pct = 9;
  assert.equal(yieldStale(fp), true);
});

test('GESYERLES: kaydet / aç sonrası rapor yerleştirmeyi "GÜNCEL DEĞİL" saymaz', () => {
  const k = kur();
  const L = PL.newLayout({ boundary: [[0, 0], [40, 0], [40, 25], [0, 25]], obstacles: [], paths: [] });
  assert.ok(PL.placeLayout(k.doc, L, 1).ok); L.report = true;
  k.yenidenAc();
  const s = []; PL.reportSection({ heading() {}, kv() {}, table() {}, para: (x) => s.push(x) });
  assert.ok(s.length); assert.doesNotMatch(s.join('\n'), /GÜNCEL DEĞİL|Eski sürümle/);
});
