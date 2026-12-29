// rc.8 son deneme bulguları: arazi ve dosya (D:/VoltCad-is/tmp/rc8-deneme2.json, arazi-4 … arazi-8, dosya-1, 3, 7, 9, 10)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readPoints, sniffPoints } from '../src/pv/terrainio.js';

test('arazi-6: binlik ayraçlı koordinat ve kot okunmaz, nedeni ve çaresi yazılır', () => {
  const a = 'Nokta;Sağa;Yukarı;Kot\nN1;482.000,92;4.419.999,50;1.100,80\nN2;482.009,46;4.419.999,80;1.101,07', M = { no: 0, x: 1, y: 2, z: 3 };
  assert.match(sniffPoints(a).why, /binlik ayracı var/); assert.equal(sniffPoints(a).sure, false);
  let r = readPoints(a, M, { sep: ';', header: true }); assert.equal(r.pts.length, 0); assert.equal(r.bad.length, 2); for (const b of r.bad) assert.match(b.why, /binlik ayracını kaldırıp/);
  r = readPoints('N1;482000,91;4419999,50;999,30\nN2;482009,46;4419999,80;1.000,21', M, { sep: ';' }); assert.equal(r.pts.length, 1); assert.match(r.bad[0].why, /binlik ayracı var/);
  r = readPoints('N1;482000,91;4419999,50;12a\nN2;482009.460;4419999.800;950.123', M, { sep: ';' }); assert.deepEqual(r.bad.map((b) => b.why), ['kot değeri okunamadı']); assert.equal(r.pts[0].z, 950.123);
});

test('dosya-1, arazi-7: dosyadan gelen boş başlangıç kaydı ve tek başına tarih "yazılamayan veri" sayılmaz; girilen değer sayılır', async () => {
  const { installDom } = await import('./_minidom.js'); installDom(); delete globalThis.window; // zamanlayıcılar açılmasın
  const { projectParts } = await import('../src/tabs/projects.js'), { setHost } = await import('../src/ext-api.js'), { loadGeneric, S } = await import('../src/ext/catalog.js');
  for (const m of ['photometry', 'ugr', 'lightenergy', 'lightviz', 'cabviews', 'cabinet', 'thermal', 'loadflow', 'pvyield']) await import(`../src/ext/${m}.js`);
  await loadGeneric({ pv: async () => JSON.parse(readFileSync(new URL('../data/catalog/generic/pv-ornek.json', import.meta.url), 'utf8')) });
  const hazir = structuredClone([...S.store.layers.generic.values()][0]);
  // .vcad'den okunan kayıt: nesneler yeni, "başlangıç" izi yok
  const ext = () => ({
    photometry: { params: { Hm: 2.8, wp: 0.85, MF: 0.8, spacing: 0.5, c0: 0 }, runs: [], calc: { src: 'file', I: 1000, h: 2 }, files: {}, types: [], blockMap: {} }, ugr: { params: { eyeH: 1.2, from: 0, to: 360, step: 15 }, runs: [], tables: [], tcalc: {} },
    lightenergy: { v: 1, zones: [], typeP: {}, typeDrv: {}, drivers: [], inrush: {}, defaultsUser: null, lpdUser: null, lpdProfile: '', results: [], tol: 0.05 }, lightviz: { settings: { palette: 'viridis', mode: 'linear', steps: 0 } },
    cabinet: { schema: 'voltcad.cabinet/1', panels: {} }, cabviews: { schema: 'voltcad.cabviews/1', view: {}, nc: { rails: true, railHoleD: 4.2 }, solid: {}, panels: {}, preview: [] }, catalog: { schema: 'voltcad.catalog/1', items: [hazir] }, loadflow: {},
  });
  const bak = (x, meta) => { const P = { list: [], ext: { ...ext(), ...x }, ...(meta ? { meta } : {}) }, once = JSON.stringify(P); setHost({ project: () => P }); const r = projectParts(P, { list: [] }); assert.equal(JSON.stringify(P), once); return r.lost; };
  assert.deepEqual(bak({}), []); assert.deepEqual(bak({}, { date: '29.12.2026' }), []);
  assert.deepEqual(bak({}, { date: '29.12.2026', project: 'Trafo' }), ['proje bilgileri (DWGPROPS)']);
  const F = ext().photometry, A = ['aydınlatma verisi'];
  assert.deepEqual(bak({ photometry: { ...F, params: { ...F.params, MF: 0.7 } } }), A); assert.deepEqual(bak({ photometry: { ...F, params: { ...F.params, MF: '' } } }), A); assert.deepEqual(bak({ photometry: { ...F, types: [{ id: 'A' }] } }), A);
  assert.deepEqual(bak({ lightenergy: { ...ext().lightenergy, zones: [{ name: 'Z' }] } }), A);
  assert.deepEqual(bak({ cabinet: { panels: { ADP: { mode: 'manual' } } } }), ['pano yerleşimi ve kablolaması']); assert.deepEqual(bak({ cabviews: { nc: { rails: false } } }), ['pano yerleşimi ve kablolaması']);
  assert.deepEqual(bak({ catalog: { items: [{ ...hazir, description: 'değişti' }] } }), ['proje kataloğu']);
});

test('arazi-8: sıfıra yuvarlanan eksi değer "-0" yazılmaz', async () => {
  const { localeNum, fmtNum } = await import('../src/i18n.js');
  for (const v of [-0, -0.0004, -1e-12]) { assert.equal(localeNum(v, 'tr-TR', 3), '0'); assert.equal(fmtNum(v, 3), '0'); }
  assert.equal(localeNum(-0.0006, 'tr-TR', 3), '-0,001'); assert.equal(localeNum(-1234.5, 'tr-TR', 1, true), '-1.234,5'); assert.equal(localeNum(0.0004, 'tr-TR', 3), '0');
  const { dgReport } = await import('../src/ext/gridconn.js'), { dgCsv } = await import('../src/net/dergen.js'); assert.ok(dgReport && dgCsv);
});

test('arazi-5: sekmeyle gelinen alan sabit düğmelerin arkasındaysa pencere kayar', async () => {
  const { clearOfButtons } = await import('../src/ext/pvlayout.js'), kutu = (top, bottom) => () => ({ top, bottom }), eskiCS = globalThis.getComputedStyle;
  const kap = { scrollHeight: 900, clientHeight: 400, scrollTop: 100, parentElement: null }, dugme = { getBoundingClientRect: kutu(360, 400), contains: () => false }, wrap = { parentElement: { scrollHeight: 10, clientHeight: 10, parentElement: kap }, querySelector: () => dugme };
  const alan = (b, klavye = true) => ({ getBoundingClientRect: kutu(b - 24, b), matches: () => klavye });
  globalThis.getComputedStyle = () => ({ overflowY: 'auto' });
  try {
    clearOfButtons(wrap, alan(300)); assert.equal(kap.scrollTop, 100);
    clearOfButtons(wrap, alan(390, false)); assert.equal(kap.scrollTop, 100); // fareyle açılan liste kaydırılmaz
    clearOfButtons(wrap, alan(390)); assert.equal(kap.scrollTop, 136);
  } finally { globalThis.getComputedStyle = eskiCS; }
});

test('dosya-7: AUTODEVRE başlığı dizi eklemesini tablodaki gibi sembol sayısıyla yazar', async () => {
  const { El, h, installDom } = await import('./_dom.js'), { registry, setHost } = await import('../src/ext-api.js'), { CadDocument } = await import('../src/document.js'), { newPanel } = await import('../src/panel.js');
  await import('../src/ext/autocircuit.js'); installDom(); delete globalThis.window;
  const doc = new CadDocument(); doc.units = 5;
  doc.blocks.set('VC_PRIZ_TOPRAKLI', { name: 'VC_PRIZ_TOPRAKLI', basePoint: { x: 0, y: 0, z: 0 }, entities: [{ type: 'CIRCLE', layer: '0', colorIndex: 0, center: { x: 0, y: 0, z: 0 }, radius: 5 }] });
  const [id] = doc.addEntities('x', [{ type: 'INSERT', layer: '0', colorIndex: 256, name: 'VC_PRIZ_TOPRAKLI', insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0, columnCount: 3, rowCount: 2, columnSpacing: 100, rowSpacing: 100 }]);
  const P = { list: [newPanel()], cur: 0, ext: {} }; let dlg = null;
  const app = { message() {}, prompt() {} }, ed = { doc, sel: new Set([id]), app, selectionChanged() {} };
  setHost({ app, editor: ed, renderer: { request() {} }, doc, modelDoc: doc, h, $: () => new El('div'), toast() {}, fmt: (v, n = 2) => (+v).toFixed(n), renderLayers() {}, project: () => P, saveProject() {}, unitMm: () => 10, openDlg: (b) => new Promise((res) => { dlg = new El('form'); b(dlg, res, () => {}); }) });
  registry.actions[registry.commands.AUTODEVRE](ed, app); await new Promise((r) => setTimeout(r, 20));
  assert.match(dlg.textContent, /^Otomatik devre oluşturma — 6 sembol.*\(6 sembol\)/);
});

test('dosya-10: özellikler paletindeki dosya adı kayıttan sonra yenilenir', () => {
  const oku = (p) => readFileSync(new URL('../src/' + p, import.meta.url), 'utf8');
  assert.match(oku('ext/propspalette.js'), /t\('Dosya'\), h\('div', \{ class: 'ro', 'data-file'/);
  const m = oku('main.js'); assert.match(m.slice(m.indexOf('function updateStatus('), m.indexOf('function updateTitle(')), /#tab-props \[data-file\]'\); if \(pf\) pf\.textContent = app\.fileName/);
});
