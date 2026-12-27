// GESYERLES ve IKLIMVERISI: sığmayan yerleşim eskisini silmez, boş pay 0 sayılmaz, rapor yerleştirme anının girdisini yazar,
// boş elle ufuk yüklü profili silmez (pro-aydinlatma 16, 17, 18, 20).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registry, setHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import * as ext from '../src/ext/pvlayout.js';
import { layoutArray, LAYOUT_DEFAULTS } from '../src/pv/layout.js';
import { packWeather } from '../src/pv/weather.js';
import '../src/ext/pvweather.js';

const node = (tag, attrs, ...kids) => ({ tag, attrs: attrs || {}, kids: kids.flat().filter((k) => k != null), replaceChildren(...k) { this.kids = k.flat().filter((x) => x != null); }, append(...k) { this.kids.push(...k.flat().filter((x) => x != null)); } });
function find(n, pred) { if (!n || typeof n !== 'object') return null; if (pred(n)) return n; for (const k of n.kids || []) { const r = find(k, pred); if (r) return r; } return null; }
function kur() {
  const doc = new CadDocument(), toasts = [], project = { list: [], ext: {} };
  const app = { message: (m, bad) => toasts.push([m, !!bad]), prompt() {} };
  const ed = { doc, sel: new Set(), app, finishTool() {}, run(n) { return registry.actions[registry.commands[n] || n]?.(this, app); } };
  const H = { app, editor: ed, renderer: { request() {} }, doc, modelDoc: doc, h: node, $: () => null, toast: (m, bad) => toasts.push([m, !!bad]), fmt: (v, d = 2) => (v == null ? '—' : (+v).toFixed(d)), renderLayers() {}, project: () => project, saveProject() {}, unitMm: () => 1000,
    openDlg: (b) => { const f = node('form'); b(f, () => {}, () => {}); H.dlg = f; return Promise.resolve(null); } };
  setHost(H);
  return { doc, ed, H, project, toasts };
}
const yerlesim = () => ext.newLayout({ boundary: [[0, 0], [40, 0], [40, 25], [0, 25]], obstacles: [[[18, 10], [20, 10], [20, 12], [18, 12]]], paths: [{ pts: [[30, -1], [30, 26]], width: null }] });

test('GESYERLES: hiç masa sığmıyorsa yerleştirilmez; eski modül ve kablolar durur', () => {
  const { doc } = kur(), L = yerlesim();
  assert.ok(ext.placeLayout(doc, L, 1).ok);
  const n = doc.items.size, son = JSON.stringify(L.last), geri = doc.undoStack.length;
  L.prm.setback = 13;
  const r = ext.placeLayout(doc, L, 1);
  assert.equal(r.ok, false); assert.match(r.errors.join(), /hiç masa sığmadı/);
  assert.equal(doc.items.size, n); assert.equal(doc.undoStack.length, geri); assert.equal(JSON.stringify(L.last), son);
});

test('GESYERLES: boş kenar payı, engel payı, yol genişliği, geçit ve kablo erişimi istenir; yazılan 0 geçerlidir', () => {
  const { doc } = kur();
  for (const [o, k, v] of [['prm', 'setback'], ['prm', 'clearance'], ['prm', 'pathWidth'], ['prm', 'minAisle'], ['prm', 'fireWidth'], ['cab', 'leadReach'], ['cab', 'riser']]) {
    const L = yerlesim(); L.prm.fireRun = 20;
    assert.ok(ext.placeLayout(doc, L, 1).ok); const n = doc.items.size;
    for (const bos of [null, '']) {
      L[o][k] = bos;
      const r = ext.placeLayout(doc, L, 1);
      assert.equal(r.ok, false, k); assert.match(r.errors.join(), /girilmemiş/, k); assert.equal(doc.items.size, n, k);
    }
    L[o][k] = 0; assert.ok(ext.placeLayout(doc, L, 1).ok, `${k} = 0`);
  }
  const ortak = { ...LAYOUT_DEFAULTS, lat: 39, boundary: [[0, 0], [40, 0], [40, 25], [0, 25]], module: { length: 1.7, width: 1.1 } };
  assert.ok(layoutArray({ ...ortak, clearance: null, pathWidth: null, fireWidth: null }).ok, 'engel / yol / geçit yoksa payı gerekmez');
});

test('GES yerleşim raporu yerleştirme anının girdilerini yazar, sonradan değişen girdiyi söyler', () => {
  const { doc } = kur(), L = yerlesim();
  L.report = true; L.prm.tilt = 25;
  ext.placeLayout(doc, L, 1);
  const rapor = () => { const s = []; ext.reportSection({ heading() {}, kv: (r) => s.push(...r.map((x) => x.join(': '))), para: (x) => s.push(x) }, { layouts: [L] }); return s.join('\n'); };
  const ilk = rapor(); assert.match(ilk, /eğim 25°/); assert.doesNotMatch(ilk, /GÜNCEL DEĞİL/);
  for (const [fn, geri] of [[() => { L.prm.tilt = 10; }, () => { L.prm.tilt = 25; }], [() => { L.prm.nCols += 3; }, () => { L.prm.nCols -= 3; }], [() => { L.strings.ns = 11; }, () => { L.strings.ns = 20; }], [() => { L.module.length += 0.3; }, () => { L.module.length = JSON.parse(JSON.stringify(L.last.module.length)); }]]) {
    fn(); const r = rapor(); assert.match(r, /GÜNCEL DEĞİL/);
    assert.equal(r.split('\n').slice(0, 5).join('\n'), ilk.split('\n').slice(0, 5).join('\n'), 'bütün değerler aynı yerleştirmeden');
    geri(); assert.equal(rapor(), ilk);
  }
  delete L.last.key; assert.match(rapor(), /Eski sürümle/);
});

test('IKLIMVERISI: "Elle profili uygula" boş kutuyla yüklü ufku silmez', async () => {
  const k = kur(), n = 24, dizi = (v) => new Float64Array(n).fill(v);
  const w = { source: 'csv', meta: { lat: 39.9, lon: 32.8, tz: 3, elev: 900, name: 'K' }, n, stepMin: 60, stamp: 'start', t: Float64Array.from({ length: n }, (_, i) => Date.UTC(2023, 5, 1) + i * 3600000), ghi: dizi(100), dni: dizi(50), dhi: dizi(60), tAir: dizi(20), ws: dizi(1), warnings: [] };
  const ufuk = { az: [0, 90, 180, 270], el: [5, 12, 3, 8], source: 'pvgis', name: 'dosya' };
  k.project.ext.pvweather = { v: 1, sets: [{ id: 'a', name: 'A', data: packWeather(w), horizon: { ...ufuk } }], cur: 'a', seq: 1, plane: { tilt: 25, surfAz: 180, model: 'perez', albedo: 0.2, iam: 'ashrae' } };
  await k.ed.run('IKLIMVERISI');
  const set = k.project.ext.pvweather.sets[0], uygula = () => find(k.H.dlg, (x) => x.attrs?.['data-act'] === 'hman').attrs.onclick(), kutu = () => find(k.H.dlg, (x) => x.attrs?.['data-k'] === 'horizonText');
  uygula(); assert.deepEqual(set.horizon, ufuk); assert.ok(k.toasts.at(-1)[1]);
  kutu().attrs.oninput({ target: { value: ' ; ' } }); uygula(); assert.deepEqual(set.horizon, ufuk);
  kutu().attrs.oninput({ target: { value: '0:5, 180:10' } }); uygula(); assert.deepEqual(set.horizon.el.slice(0, 2), [5, 10], JSON.stringify(k.toasts));
  find(k.H.dlg, (x) => x.attrs?.['data-act'] === 'hclear').attrs.onclick(); assert.equal(set.horizon, null);
});
