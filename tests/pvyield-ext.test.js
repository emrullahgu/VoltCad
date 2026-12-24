// GES verim eklentisi (src/ext/pvyield.js): sahte ana makineyle GESVERIM penceresi, proje verisinde kalıcılık, STRING / GESDC /
// IKLIMVERISI bağlantısı, öz tüketim, dışa aktarma ve ext-api sağlayıcısı. İklim serisi KURGUSALDIR.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registry, setHost, pvYieldResult } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { examplePanel } from '../src/panel.js';
import { packWeather } from '../src/pv/weather.js';
import { sunPosition } from '../src/pv/sun.js';
import { yieldStore, buildInputs, runProjectYield, reportSection, currentLoad } from '../src/ext/pvyield.js';
import { MOD, INV, SITE } from './pvstrings-fixtures.js';

const node = (tag, attrs, ...kids) => ({ tag, attrs: attrs || {}, kids: kids.flat().filter((k) => k != null), replaceChildren(...k) { this.kids = k.flat().filter((x) => x != null); }, append(...k) { this.kids.push(...k.flat().filter((x) => x != null)); } });
function find(n, pred) {
  if (!n || typeof n !== 'object') return null;
  if (pred(n)) return n;
  for (const k of n.kids || n.items || []) { const r = find(k, pred); if (r) return r; }
  return null;
}
const textOf = (n) => (n == null ? '' : typeof n === 'string' ? n : (n.kids || n.items || []).map(textOf).join(''));

function weather() {
  const lat = 39.9, lon = 32.85, tz = 3, n = 8760;
  const t = new Float64Array(n), ghi = new Float64Array(n), tAir = new Float64Array(n), ws = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    t[i] = Date.UTC(2023, 0, 1) - tz * 3600000 + i * 3600000 + 1800000;
    const cz = Math.cos((sunPosition(t[i], lat, lon).zenith * Math.PI) / 180);
    ghi[i] = cz > 0 ? 1098 * cz * Math.exp(-0.057 / cz) * (0.75 + 0.2 * Math.sin(i / 31)) : 0;
    tAir[i] = 14 + 8 * Math.sin((2 * Math.PI * (i / 24 - 100)) / 365); ws[i] = 2;
  }
  return { source: 'csv', meta: { lat, lon, tz, elev: 900, name: 'Kurgusal' }, n, stepMin: 60, stamp: 'start', t, ghi, dni: new Float64Array(n).fill(NaN), dhi: new Float64Array(n).fill(NaN), tAir, ws, warnings: [] };
}
const WDATA = packWeather(weather());

function setup() {
  const doc = new CadDocument();
  const design = { id: 'fv-1', name: 'Çatı A', module: { ...MOD }, inverter: { ...INV, inputsPerMppt: 2 }, site: { ...SITE }, config: { ns: 18, np: 3, nInv: 1 } };
  const project = { list: [examplePanel()], cur: 0, ext: {
    pvstrings: { v: 1, designs: [design], cur: 'fv-1' },
    pvelec: { v: 1, items: { 'fv-1': { main: { L: 20 } } } }, // 3 string > 2 giriş: birleştirici kutu → ana DC kablo boyu gerekli
    pvweather: { v: 1, sets: [{ id: 'iv-1', name: 'Kurgusal yıl', data: WDATA, horizon: null }], cur: 'iv-1', seq: 1, plane: { tilt: 25, surfAz: 180, model: 'perez', albedo: 0.2, iam: 'ashrae', horizonDiffuse: false } },
  } };
  const toasts = [], blobs = [];
  let saves = 0;
  const ed = { doc, sel: new Set(), app: { message(m, bad) { toasts.push([m, !!bad]); } }, run(name) { const n = registry.commands[String(name).toUpperCase()] || name; return registry.actions[n]?.(this, {}); } };
  const H = {
    app: ed.app, editor: ed, renderer: { request() {} }, get doc() { return doc; }, get modelDoc() { return doc; }, h: node, $: () => null,
    toast: (m, bad) => toasts.push([m, !!bad]), fmt: (v, d = 2) => (v == null ? '—' : (+v).toFixed(d)), saveBlob: async (...a) => { blobs.push(a); return true; },
    project: () => project, saveProject: () => { saves++; }, unitMm: () => 1000,
    openDlg: (build) => new Promise((resolve) => { const f = { items: [], append(...x) { this.items.push(...x.flat().filter((k) => k != null)); } }; build(f, resolve, () => {}); H.lastDlg = f; resolve(null); }),
  };
  setHost(H);
  return { H, doc, project, design, toasts, blobs, saves: () => saves };
}

test('komutlar, menü ve rapor bölümü kayıtlı', () => {
  for (const c of ['GESVERIM', 'GESVERİM', 'FVVERIM', 'PVYIELD', 'YILLIKVERIM', 'OZTUKETIM', 'ÖZTÜKETİM', 'PVSELF']) assert.ok(registry.commands[c], c);
  assert.ok(registry.actions.pvyield && registry.actions.pvselfuse);
  assert.ok(registry.menu.some((m) => m.kbd === 'GESVERIM'));
  assert.ok(registry.reportSections.includes(reportSection));
});

test('GESVERIM: STRING tasarımı + iklim verisi + GESDC kablo kaybı → sonuç projeye yazılır, sağlayıcı yanıt verir', async () => {
  const { H, project } = setup();
  const s = yieldStore();
  assert.equal(s, project.ext.pvyield, 'ayar .vcad proje verisinde');
  const I = buildInputs(s);
  assert.equal(I.info.systemName, 'Çatı A');
  assert.equal(I.cfg.plane.tilt, 25, 'düzlem iklim penceresinden');
  assert.equal(I.system.config.mppts.length, 2, 'eski config biçimi MPPT listesine çevrildi');
  assert.ok(I.cfg.losses.dcWiringSource, 'DC kablo kaybı GESDC hesabından');
  const L = runProjectYield(s);
  assert.ok(L.res.annual.E_grid > 0);
  assert.ok(project.ext.pvyield.lastSummary.E_grid > 0);
  const P = pvYieldResult();
  assert.equal(P.system, 'Çatı A');
  near(P.annual.E_grid, L.res.annual.E_grid, 1e-9);
  await H.editor.run('GESVERIM');
  const txt = textOf({ kids: H.lastDlg.items });
  assert.match(txt, /Şebekeye .* MWh\/yıl/);
  assert.match(txt, /Kayıp grupları/);
  // rapor bölümü
  const calls = [];
  const D = { heading: (t) => calls.push(['h', t]), kv: (r) => calls.push(['kv', r]), para: (t) => calls.push(['p', t]) };
  reportSection(D);
  assert.ok(calls.some((c) => c[0] === 'h' && /GESVERIM/.test(c[1])));
});

test('Basit tanım, örnek yük profili ile öz tüketim ve dışa aktarma', async () => {
  const { H, project, blobs } = setup();
  const s = yieldStore();
  s.source = 'simple'; s.simple = { Pdc_kWp: 50, Pac_kW: 45, gammaPmp_pct: -0.37, etaNom_pct: 96 };
  s.planeFrom = 'manual'; s.plane.tilt = 30;
  await H.editor.run('OZTUKETIM');
  const btn = find({ kids: H.lastDlg.items }, (n) => n.attrs?.['data-act'] === 'sample');
  assert.ok(btn, 'örnek profil düğmesi');
  btn.attrs.onclick();
  assert.ok(project.ext.pvyield.self.load, 'yük profili projeye yazıldı');
  assert.ok(currentLoad().sample);
  const L = runProjectYield(s);
  assert.ok(L.self && L.self.selfConsumption > 0 && L.self.selfConsumption <= 1);
  assert.equal(L.res.models.dc, 'pvwatts');
  assert.equal(L.res.sizes.Pstc_W, 50000);
  await H.editor.run('GESVERIM');
  const root = { kids: H.lastDlg.items };
  assert.match(textOf(root), /Öz tüketim %/);
  for (const act of ['pdf', 'xlsx', 'csv']) await find(root, (n) => n.attrs?.['data-act'] === act).attrs.onclick();
  assert.deepEqual(blobs.map((b) => b[0].split('.').pop()), ['pdf', 'xlsx', 'csv']);
  assert.ok(blobs.every((b) => b[1].size > 1000));
});

test('İklim verisi yoksa anlaşılır hata', () => {
  const { project } = setup();
  project.ext.pvweather.sets = [];
  assert.throws(() => buildInputs(yieldStore()), /İklim verisi yok/);
});

function near(a, b, tol) { assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${a} ≉ ${b}`); }
