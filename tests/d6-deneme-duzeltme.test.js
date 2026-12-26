// rc.6 denemesinde bulunan küçük kusurlar: AYDRAPOR bayat sayfa, lejant armatürleri, fiyat eşleme ve birimi, sayı biçimi, komut yardımı,
// örnek çizimin rapor dili, çizimsiz denetim, Arapça pano özeti.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { installDom, El } from './_minidom.js';
import { CadDocument } from '../src/document.js';
import { setHost } from '../src/ext-api.js';
import { buildLightReport } from '../src/light/lightreport.js';
import { dateTimeOut, dateUi, todayIso, pctUi } from '../src/i18nout.js';
import { diagramClassifier, isLegend, legendNote } from '../src/diagsym.js';
import { buildSample } from '../src/samples/index.js';
import { costQuantities, autoMatch, computeCost, defaultState } from '../src/boqcost.js';
import { costDocument } from '../src/costreport.js';
import { PdfDoc } from '../src/pdfdoc.js';
import { boqRows } from '../src/pv/cabling.js';
import { createHelpSearcher } from '../src/agent/tools/help.js';
import { scanCommands, splitSections, tableRows, DEFAULT_ROOT } from '../tools/build-help-index.mjs';
import { valueGroup } from '../src/ui/bidi.js';
import { _internal as LC } from '../src/ext/lightcalc.js';
import { lumKind } from '../src/ext/scenes.js';

const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');

test('AYDRAPOR: bayat mahal özet tablosunda, mahal sayfasında ve LPD sayfasında BAYAT yazar; zaman yerel ve okunur', () => {
  const room = (name, stale) => ({ name, src: 'YUZEYHESAP', area: 20, stats: { Em: 860, Uo: 0.54 }, checks: [], surfaces: [], counts: new Map(), lpd: 5, lpdBasis: 'ring', ok: stale ? null : true, stale });
  const texts = [];
  const at = '2026-12-26T16:37:30.803Z';
  const M = { rooms: [room('Salon', 'armatürler değişti'), room('Oda', '')], energy: { rows: [{ name: 'Salon', LPD: 5, stale: 'armatürler değişti' }] }, emergency: { nLum: 1, at, lines: [] } };
  const P = Object.getPrototypeOf(buildLightReport({})), old = {};
  for (const k of ['para', 'table', 'kv']) { old[k] = P[k]; P[k] = function (...a) { texts.push([k, JSON.stringify(a[k === 'table' ? 1 : 0])]); return old[k].apply(this, a); }; }
  try { buildLightReport(M); } finally { Object.assign(P, old); }
  assert.equal(texts.filter(([k, s]) => k === 'para' && /^"BAYAT sonuç: .*Salon \(armatürler değişti\)/.test(s)).length, 3, 'özet, mahal sayfası, LPD');
  assert.ok(texts.some(([k, s]) => k === 'table' && s.includes('Salon') && s.includes('"BAYAT"')));
  assert.ok(!texts.some(([, s]) => s.includes(at))); assert.ok(texts.some(([, s]) => s.includes(dateTimeOut(at))));
  const d = new Date(at);
  assert.equal(dateTimeOut(at), `${dateUi(todayIso(d))} ${String(d.getHours()).padStart(2, '0')}:37`);
  assert.equal(dateTimeOut(''), ''); assert.equal(dateTimeOut('dün'), 'dün');
});

test('lejant bloğu: armatürleri hesaba, kendisi malzemeye girmez, adıyla bildirilir; gerçek armatür bloğu sayılır', async () => {
  const { native } = await buildSample('konut', {});
  const doc = new CadDocument(); doc.loadNative(structuredClone(native), 'a.vcad');
  const list = native.panels.list || native.panels, leg = [...doc.items.values()].map((it) => it.e).find((e) => e.name === 'ORNEK_LEJANT');
  assert.ok(isLegend(leg, doc.blocks));
  assert.equal(LC.calcLumKind(leg, doc.blocks, {}), null); assert.equal(lumKind(leg, doc.blocks), null);
  assert.match(legendNote(doc), /1 × ORNEK_LEJANT/);
  assert.equal(diagramClassifier(doc, list)(leg), 'legend');
  for (const nested of [false, true]) {
    const q = costQuantities(list, doc, null, { nested });
    assert.ok(!q.rows.some((r) => /LEJANT/.test(r.item)));
    assert.equal(q.rows.find((r) => /[Ss]pot/.test(r.item))?.qty, [...doc.items.values()].filter((it) => it.e.name === 'VC_SPOT').length);
    assert.ok(q.notes.some((n) => /1 × ORNEK_LEJANT/.test(n)));
  }
  const S = (x, o = {}) => ({ type: 'INSERT', name: 'VC_SPOT', layer: '0', insertionPoint: { x, y: 0, z: 0 }, ...o }), T = { type: 'TEXT', text: 'Spot', startPoint: { x: 0, y: 0 } };
  const B = (name, entities, layer = '0') => { doc.blocks.set(name, { name, basePoint: { x: 0, y: 0, z: 0 }, entities }); return { type: 'INSERT', name, layer, insertionPoint: { x: 0, y: 0, z: 0 } }; };
  for (const [e, want] of [
    [B('TIP_ODA', [S(0), S(1), T, T]), false], [B('LEJANT_ODA', [S(0), S(1), T]), false], // yazısı eksik: gerçek armatür grubu olabilir
    [B('LEGEND-1', [S(0), T]), true], [B('SEMBOLLER', [S(0), T], 'E-LEJANT'), true],
    [B('LEJANT2', [S(0, { attribs: [{ tag: 'DEVRE', text: '3' }] }), T]), false], [B('LEJANT3', [T, T]), false],
  ]) { assert.equal(isLegend(e, doc.blocks), want, e.name); if (!want && e.name !== 'LEJANT3') assert.equal(lumKind(e, doc.blocks), 'container', e.name); }
});

test('maliyet: birebir ad önce eşlenir ((+) ile (−) karışmaz); PDF birim fiyatın yanında fiyat birimini yazar', () => {
  const plus = 'FV DC kablo — string ana hat (+)', minus = 'FV DC kablo — string ana hat (−)';
  const row = (item) => ({ key: `FV|${item}`, cat: 'FV yerleşimi', item, unit: 'm', qty: 37, byPanel: {} });
  const st = defaultState();
  st.lists = [{ id: 'l', name: 'L', currency: 'TRY', items: [{ poz: 'P.18', desc: plus, unit: '100 m', price: 1000 }, { poz: 'P.19', desc: minus, unit: '100 m', price: 1358.5 }] }];
  const { map } = autoMatch([row(plus), row(minus)], st.lists);
  assert.equal(map[`FV|${plus}`].poz, 'P.18'); assert.equal(map[`FV|${minus}`].poz, 'P.19');
  // kuralı başka kalemi işaret eden aynı adlı poz: kullanıcı kuralı geçerli kalır
  assert.equal(autoMatch([row(minus)], [{ ...st.lists[0], items: [{ poz: 'K', desc: minus, unit: 'm', price: 1, match: 'NYY' }] }]).matched.length, 0);
  st.map = map;
  const rows = [];
  class Doc extends PdfDoc { table(c, r, o) { rows.push(...r); return super.table(c, r, o); } }
  costDocument(computeCost([row(minus)], st), st, { Doc });
  assert.ok(rows.some((r) => (r.cells || r).some((x) => /^1\.358,50 TRY \/ 100 m$/.test(String(x)))), JSON.stringify(rows));
});

test('sayı biçimi: METRAJ kWp notu ve hakediş penceresi Türkçe ayraç ve tarih kullanır', () => {
  assert.equal(boqRows({ layout: { ok: true, totals: { modules: 24, kWp: 13.2, tableSizes: {} } }, structure: {} })[0].note, '13,2 kWp');
  assert.equal(dateUi('2026-12-26'), '26.12.2026'); assert.equal(pctUi('51,5'), '%51,5');
  const src = read('src/ext/progress.js');
  assert.ok(!/toFixed\(/.test(src));
  assert.deepEqual(src.match(/[ (](?:date|frozenAt): (?:p|x|C|st\.contract)\.(?:date|frozenAt)\b/g), null);
});

test('komut yardımı: kendi komut tablosu olan her komutta o belge ilk sırada', () => {
  const s = createHelpSearcher(JSON.parse(read('src/agent/help-index.json'))), cmds = scanCommands(DEFAULT_ROOT), own = new Map();
  for (const f of fs.readdirSync(`${DEFAULT_ROOT}/docs/features`)) {
    if (!f.endsWith('.md') || f === 'agent-docs-help.md') continue;
    for (const sec of splitSections(read(`docs/features/${f}`)).sections) if (/komut/i.test(sec.path)) for (const r of tableRows(sec.body)) for (const c of r.cells.slice(0, 2)) {
      if (!/[A-Z]/.test(c) || /[^`A-Z0-9_ÇĞİÖŞÜ,;/·()\s-]/.test(c)) break;
      for (const m of c.matchAll(/(?<![-.A-Z0-9_ÇĞİÖŞÜ])[A-Z0-9_ÇĞİÖŞÜ]{2,}/g)) if (cmds.has(m[0])) { if (!own.has(m[0])) own.set(m[0], new Set()); own.get(m[0]).add(`docs/features/${f}`); }
    }
  }
  assert.ok(own.size > 1000);
  const bad = [...own].filter(([c, F]) => !F.has(s.search(c)[0]?.file)).map(([c, F]) => `${c}: ${[...F]} yerine ${s.search(c)[0]?.file}`);
  assert.deepEqual(bad, []);
  for (const [c, f] of [['AYD', 'aydinlatma-ayd'], ['PANO', 'pano-tutarlilik'], ['MALIYET', 'boqcost']]) assert.equal(s.search(c)[0].file, `docs/features/${f}.md`);
});

test('F1 hesap penceresi açıkken: pencere durur, yardım ayrı pencerede son komutla açılır', async () => {
  installDom();
  const { openHelp } = await import('../src/ext/help.js');
  const mk = (tag, a = {}, ...kids) => { const e = new El(tag); for (const [k, v] of Object.entries(a || {})) if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (v != null) e.setAttribute(k, v); e.append(...kids.flat().filter((x) => x != null && x !== '')); e.showModal = () => { e.open = true; }; e.close = () => { e.open = false; }; return e; };
  const calc = mk('dialog', { id: 'dlg' }); calc.open = true; calc.append(mk('input')); document.body.append(calc);
  const get = document.getElementById.bind(document);
  document.getElementById = (id) => (id === 'dlg' ? calc : get(id) || document.body.children?.find?.((x) => x.getAttribute?.('id') === id) || null);
  setHost({ h: mk, app: {}, editor: { lastCommand: 'panel' }, openDlg: () => assert.fail('hesap penceresinin yerine açılmamalı') });
  openHelp();
  const help = document.getElementById('dlgHelp');
  assert.ok(help?.open); assert.equal(calc.open, true); assert.equal(calc.querySelectorAll('input').length, 1);
  assert.equal(help.querySelector('input').value, 'PANO');
  assert.equal(openHelp(), null, 'ikinci F1 yenisini açmaz');
  document.getElementById = get;
  assert.match(read('src/ext/help.js'), /\.dlg:has\(> \.vc-help\) \{ width:/); // genişlik pencerede: içerik sağdan kesilmez
});

test('örnek çizim: yabancı arayüzde yazı ve rapor dili arayüz dilidir; Türkçede kayıt değişmez', async () => {
  const en = await buildSample('konut', { lang: 'en' }), tr = await buildSample('konut', { lang: 'tr' });
  assert.equal(en.native.docExt.i18n.out, 'en'); assert.equal(tr.native.docExt?.i18n, undefined);
  const { sampleCopy } = await import('../src/sampleproject.js'), { decodeVcad } = await import('../src/vcadfile.js');
  const b = fs.readFileSync(new URL('../public/ornekler/ornek-proje.vcad', import.meta.url)), ab = b.buffer.slice(b.byteOffset, b.byteOffset + b.length);
  const out = (l) => decodeVcad(new Uint8Array(sampleCopy(ab, l).data)).obj.docExt?.i18n?.out;
  assert.equal(out('de'), 'de'); assert.equal(out('tr'), undefined);
});

test('kural denetimi: açık çizim yokken önceki projenin bulguları gösterilmez', async () => {
  const { runCheck, R } = await import('../src/ext/rules.js');
  const doc = new CadDocument(), project = { list: [{ name: 'P1', circuits: [{ no: '1', desc: 'x', kind: 'priz', P: 50, L: 100, S: 1.5, In: 6, phase: 'L1', cable: 'NYM 3x1,5' }] }] };
  setHost({ doc, modelDoc: doc, project: () => project, app: {}, unitMm: () => 1, toast: () => {} });
  const empty = { classList: { contains: () => false } }, old = globalThis.document;
  globalThis.document = { getElementById: (id) => (id === 'empty' ? empty : null), querySelector: () => null };
  try {
    assert.equal(runCheck({ quiet: true }).findings.length, 0); assert.equal(R.at, null);
    empty.classList.contains = () => true;
    assert.ok(runCheck({ quiet: true }).findings.length > 0);
  } finally { globalThis.document = old; }
});

test('Arapça pano özeti: her "simge = değer" ayrı yön kutusunda', () => {
  const h = (tag, a, ...k) => ({ tag, a, k });
  assert.deepEqual(valueGroup(h, 'تغذية L=5 m: %e = ', '0,15'), ['تغذية L=5 m: ', h('span', { dir: 'ltr' }, '%e = ', '0,15')]);
  assert.deepEqual(valueGroup(h, 'metin', '1'), ['metin', '1']);
  const src = read('src/ui/panel-ui.js');
  assert.match(src, /h\('span', \{ dir: 'ltr' \}, `Ze \$\{/); assert.match(src, /h\('span', \{ dir: 'ltr' \}, `I"k1min = /);
  assert.equal((src.match(/\.\.\.valueGroup\(h, /g) || []).length, 3);
});
