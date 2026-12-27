// rc.7 deneme turunun bulguları: her biri gerçek programda görülen davranış
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { kur, dugme, bekle, El } from './_bosdeger.js';
import { installDom } from './_dom.js';
import { setLang, setOutLang, addCatalog } from '../src/i18n.js';
import { savedOut } from '../src/i18nout.js';
import { CadDocument } from '../src/document.js';
import { typesText } from '../src/cmdkeys.js';
import { newPanel, computeProject } from '../src/panel.js';

installDom(); // pencere eklentileri yüklenirken DOM var
const { runDwgOut } = await import('../src/ext/dwgout.js');
const { api } = await import('../src/ext/cmdline.js');
const { hatchDialog } = await import('../src/ext/hatch2.js');
const { netDialog } = await import('../src/ext/netmodel.js');
const { initPanelUI, panelDialog } = await import('../src/ui/panel-ui.js');
const { suggestTms, coordinatePair, newDevice } = await import('../src/mvprot.js');
const { rateCable } = await import('../src/mvcable/iec60287.js');

for (const l of ['en', 'zh-CN']) for (const f of fs.readdirSync(`src/locales/${l}`)) if (f.endsWith('.json') && f[0] !== '_') addCatalog(l, JSON.parse(fs.readFileSync(`src/locales/${l}/${f}`, 'utf8')));
const dilde = (ui, out, fn) => { setLang(ui, { persist: false }); setOutLang(out); try { return fn(); } finally { setLang('tr', { persist: false }); setOutLang('tr'); } };
const line = (x) => ({ type: 'LINE', layer: '0', colorIndex: 256, startPoint: { x, y: 0, z: 0 }, endPoint: { x: x + 7, y: 0, z: 0 } });

test('DWG kaydı pafta sekmesindeyken de bütün çizimi yazar; yalnız paftası dolu çizim boş sayılmaz', async () => {
  const model = new CadDocument(), L = { name: 'PAFTA-01', entities: [line(500)], viewports: [], min: { x: 0, y: 0 }, max: { x: 297, y: 210 } };
  model.addEntities('x', [line(100), line(200)]); model.layouts = [L];
  const H = kur({ doc: model }), sent = [];
  H.doc = model.paperDoc(L); assert.notEqual(H.doc, model);
  globalThis.Worker = class { postMessage(m) { sent.push(m.dxf); setTimeout(() => this.onmessage({ data: { id: m.id, ok: false, error: 'dur' } }), 0); } };
  const run = async () => { const p = runDwgOut(); await bekle(); const b = H.form?.querySelectorAll('button').find((x) => /Dönüştür ve denetle/.test(x.textContent)); b?.click(); await p; };
  await run();
  assert.equal(sent.length, 1); assert.equal(sent[0].match(/AcDbLine\r?\n/g)?.length, 3); assert.ok(sent[0].includes('PAFTA-01'));
  model.deleteIds('sil', [...model.items.keys()]); H.doc = model; H.form = null;
  await run(); assert.equal(sent.length, 2, H.toasts.join('|'));
});

test('komut satırı: RESUME / RSCRIPT başka komuta düzeltilmez; MLINE + Enter DIMLINEAR başlatmaz', async () => {
  const H = kur(), form = new El('form'), inp = new El('input'); form.id = 'cmdForm'; inp.id = 'cmdInput'; inp.setSelectionRange = () => {}; form.append(inp); document.body.append(form);
  const { registry } = await import('../src/ext-api.js');
  H.app.prompt = () => {}; for (const f of registry.inits) { try { f(H); } catch { /* öteki eklentiler */ } }
  const yaz = (s) => { inp.value = s; inp.fire('input'); assert.equal(api.accept(), true); return inp.value; };
  for (const s of ['RESUME', 'RSCRIPT', 'MLINE', 'resume']) assert.equal(yaz(s), s);
  assert.equal(yaz('LIEN'), 'LINE', 'yazım düzeltmesi sürer');
});

test('tuvaldeyken yazılan # ( + * \' _ komut satırına gider; Türkçe klavyede AltGr ile yazılan da', () => {
  const k = (key, o = {}) => typesText({ key, ctrlKey: false, altKey: false, metaKey: false, ...o });
  for (const c of ['#', '(', '+', '*', "'", '!', '/', '_', '"', '@', '.', '-', '<', 'L', 'ş', '5']) assert.equal(k(c), true, c);
  for (const c of [' ', 'Enter', 'F2', 'Shift']) assert.equal(k(c), false, c);
  assert.equal(k('a', { ctrlKey: true }), false); assert.equal(k('a', { altKey: true }), false);
  assert.equal(k('#', { ctrlKey: true, altKey: true, getModifierState: (m) => m === 'AltGraph' }), true);
  assert.match(fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8'), /if \(typesText\(e\)\) \{\s*\$\('#cmdInput'\)\.focus\(\)/);
});

test('rapor dili arayüzden farklıyken FV denetim satırları ve saklanan notlar rapor dilinde', async () => {
  const { reportSection } = await import('../src/ext/pvstrings.js');
  const MODULE = { Pmax_W: 550, Voc_V: 49.8, Vmp_V: 41.7, Isc_A: 14, Imp_A: 13.2, alphaIsc_pct: 0.05, betaVoc_pct: -0.28, gammaPmp_pct: -0.35, VsysMax_V: 1500, OCPR_A: 25, NOCT_C: 45 }, INVERTER = { Pac_nom_W: 10000, Vdc_max_V: 1100, Vmppt_min_V: 160, Vmppt_max_V: 950, nMppt: 2, mppt: [{ Imax_A: 30, Isc_max_A: 40, inputs: 2 }, { Imax_A: 30, Isc_max_A: 40, inputs: 2 }] };
  const out = [], issues = [], D = { heading() {}, kv() {}, para: (s) => out.push(s), table: (_, rows) => out.push(...rows.map((r) => r.cells[1])) };
  dilde('tr', 'en', () => reportSection(D, { issues, designs: [{ id: 'a', name: 'A', report: true, module: MODULE, inverter: INVERTER, site: { Tmin: -10, TambMax: 40 }, opts: {}, config: { ns: 25, np: 1, mpptsUsed: 2, nInv: 1 } }] }));
  assert.ok(out.some((s) => /Voc,max/.test(s)), out.join('\n'));
  assert.ok(issues.length > 0);
  const tr = [...out, ...issues].filter((s) => /[ğşıİ]|maks|evirici|yerine/i.test(s.replace(/inverter/gi, '')));
  assert.deepEqual(tr, []);
  const not = 'Evirici / toplama noktası verilmedi: yerleşimin ağırlık merkezi alındı'; // arayüz Türkçeyken saklandı
  for (const [ui, o] of [['zh-CN', 'en'], ['en', 'zh-CN'], ['en', 'en'], ['tr', 'en']]) assert.notEqual(dilde(ui, o, () => savedOut(not)), not, `${ui}>${o}`);
  assert.equal(dilde('en', 'tr', () => savedOut(not)), not);
  const clause = JSON.parse(fs.readFileSync('src/rules/en12464-1.json', 'utf8')).izgara.madde;
  assert.match(dilde('zh-CN', 'en', () => savedOut(clause)), /\(grid\).*2011 edition/);
});

test('rapor dili farklıyken örnek katalog, kural tablosu ve iklim verisi adları rapor dilinde; kullanıcının yazdığı ad aynen', async () => {
  const { reportSection } = await import('../src/ext/pvstrings.js');
  const kat = JSON.parse(fs.readFileSync('data/catalog/generic/pv-ornek.json', 'utf8')), ad = (re) => JSON.stringify(kat).match(re)[0];
  const modul = ad(/Jenerik örnek FV modülü[^"]*/), evirici = ad(/Jenerik örnek üç fazlı FV eviricisi 10[^"]*/);
  const yaz = (o, moduleLabel, inverterLabel) => { const out = []; dilde('tr', o, () => reportSection({ heading() {}, para() {}, table() {}, kv: (r) => out.push(...r.map((x) => x[1])) }, { issues: [], designs: [{ id: 'a', report: true, moduleLabel, inverterLabel, module: { Pmax_W: 400, Voc_V: 37, Vmp_V: 31, Isc_A: 13.7, Imp_A: 13, betaVoc_pct: -0.27, gammaPmp_pct: -0.35, VsysMax_V: 1500 }, inverter: { Pac_nom_W: 10000, Vdc_max_V: 1100, Vmppt_min_V: 160, Vmppt_max_V: 950, nMppt: 1, mppt: [{ Imax_A: 16, Isc_max_A: 20, inputs: 1 }] }, site: { Tmin: -10, TambMax: 40 }, opts: {}, config: { ns: 10, np: 1, mpptsUsed: 1, nInv: 1 } }] })); return out.join('\n'); };
  for (const o of ['en', 'zh-CN']) assert.doesNotMatch(yaz(o, modul, evirici), /Jenerik|kurgusal/, o);
  assert.match(yaz('en', 'Benim modülüm 400', 'Çatı eviricisi'), /Benim modülüm 400[^]*Çatı eviricisi/);
  assert.match(yaz('tr', modul, evirici), /Jenerik örnek FV modülü/);
  const etiket = JSON.parse(fs.readFileSync('src/rules/en12464-1.json', 'utf8')).etiket, { nameOut } = await import('../src/i18nout.js');
  assert.match(dilde('tr', 'en', () => nameOut(etiket)), /example rule table/);
  assert.match(dilde('tr', 'en', () => nameOut('Kullanıcı CSV iklim verisi')), /climate data/);
});

test('PANO: üst pano değişince Besleme listesi hemen açılır / kapanır', () => {
  const H = kur(), ust = { ...newPanel(), name: 'AP', circuits: [] }, pn = { ...newPanel(), name: 'TP', parent: 'AP', circuits: [] };
  const C = { project: { list: [ust, pn], cur: 1, source: {} }, current: pn, save() {}, projectResult: (p) => computeProject(C.project.list, null).get(p.name), descendants: () => new Set(['TP']) };
  initPanelUI(C); panelDialog();
  const sec = (ad) => H.form.querySelectorAll('label').find((l) => l.textContent.startsWith(ad)).querySelector('select'), up = sec('Üst pano'), bes = sec('Besleme');
  assert.equal(bes.disabled, true);
  up.value = ''; up.fire('change'); assert.equal(bes.disabled, false);
  up.value = 'AP'; up.fire('change'); assert.equal(bes.disabled, true);
});

test('AGMODELI / ISLETMEMODU: durum, tür ve mod adı kutuları metne yetecek genişlikte', async () => {
  const doc = new CadDocument();
  doc.net = { sources: [{ id: 'TR2', kind: 'mvtrafo', name: 'TR2', bus: 'AP', params: {}, sw: {} }], couplings: [{ id: 'K1', name: 'K1', a: 'AP', b: 'AP-2', normal: 'open' }], buses: [], switches: {}, modes: [{ id: 'M1', name: 'TR2 devre dışı (kuplaj kapalı)', kind: 'other', sw: {}, active: true }] };
  const H = kur({ doc, project: { list: ['AP', 'AP-2'].map((name) => ({ ...newPanel(), name })), cur: 0, source: { Sr: 630, uk: 4, Ur: 400 }, ext: {} } });
  const en = (e) => +/(?:min-)?width:(\d+)px/.exec(e.getAttribute('style') || '')?.[1] || 0;
  netDialog('model'); await bekle();
  const sel = H.form.querySelectorAll('select').filter((s) => /normalde açık|trafo/i.test(s.textContent));
  assert.ok(sel.length >= 4); for (const s of sel) assert.ok(en(s) >= 130, s.textContent.slice(0, 60));
  netDialog('modes'); await bekle();
  assert.ok(en(H.form.querySelectorAll('input').find((i) => i.value.startsWith('TR2 devre'))) >= 200);
});

test('KORUMA: alt cihazın süresi bilinmiyorsa "TMS öner" değer vermez', () => {
  const up = newDevice('relay', 1), down = newDevice('lvcb', 1);
  Object.assign(up, { U: 0.4 }); Object.assign(up.ph.I1, { Is: 400, tms: 0.2 }); down.U = 0.4; Object.assign(down, { type: 'MCCB', In: 1000, Ii: 8000, tb: 0.05 });
  const pair = { up, down, conn: 'none' }, öner = () => suggestTms(pair, coordinatePair(pair, { Imax: 15000 }, 0.3), 0.3);
  assert.ok(öner().items.length > 0); down.tb = '';
  const r = coordinatePair(pair, { Imax: 15000 }, 0.3); assert.equal(r.cases[0].status, 'na'); assert.deepEqual(öner().items, []);
});

test('OGKABLO: boş R20 sonuçta söylenir', () => {
  const c = { cores: 1, mat: 'Cu', S: 240, dc: 18.4, R20: 0.0754, ks: 1, kp: 1, ins: 'XLPE', ti: 6.9, screen: { mat: 'Cu', type: 'wire', A: 25, t: 0.8 }, t3: 2.5, jacket: 'PE', U0: 12, U: 20 }, B = { install: 'ground', formation: 'trefoil', bonding: 'both', L: 1, rhoSoil: 1, theta0: 20 };
  assert.deepEqual(rateCable(c, B).warnings, []);
  for (const R20 of ['', null]) assert.match(rateCable({ ...c, R20 }, B).warnings.join(), /R20 girilmedi/);
});

test('HATCH penceresindeki önizleme çizimle aynı yöne eğiktir (ANSI31 sağa yükselir)', () => {
  const seg = []; let at = null;
  El.prototype.getContext = function () { this.width = 180; this.height = 110; return new Proxy({}, { get: (_, k) => (k === 'moveTo' ? (x, y) => { at = [x, y]; } : k === 'lineTo' ? (x, y) => seg.push([...at, x, y]) : () => ({ addColorStop() {} })), set: () => true }); };
  try {
    kur(); hatchDialog({ kind: 'pattern', patternName: 'ANSI31', scale: 1, angle: 0 });
    assert.ok(seg.length > 3); for (const [x0, y0, x1, y1] of seg) assert.ok((x1 - x0) * (y1 - y0) <= 1e-9, [x0, y0, x1, y1].join()); // tuvalde y aşağı
  } finally { delete El.prototype.getContext; }
});
