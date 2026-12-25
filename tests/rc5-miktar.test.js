// rc.5 miktar düzeltmeleri: MALIYET'te birim, kablo uzunluğu metni, pano cetveli formunda kurulu güç
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { setup, openDialog, registry } from './_diyalog.js';
import { makeProject } from './schemnet-fixture.js';
import { costQuantities, computeCost, normalizeState, costCsv, rowKey } from '../src/boqcost.js';
import { buildSchemNet } from '../src/schemnet.js';
import * as C from '../src/cables.js';
import { examplePanel, computePanel, computeProject } from '../src/panel.js';
import { buildReport, parseVform, reportCsv, SOURCES } from '../src/reports.js';
import { setAttr } from '../src/devices.js';
import { setLang } from '../src/i18n.js';
import { assignCable } from '../src/ext/schemnet.js';

const X = (qty, unit, item = 'Wire', panel = '') => ({ cat: 'Ek kalemler', item, unit, qty, panel });
const qty = (...extra) => costQuantities([], null, null, { extra }).rows;
const KEY = rowKey('Ek kalemler', 'Wire');
const state = (unit, price = 10) => normalizeState({ lists: [{ id: 'L', name: 'L', currency: 'TRY', items: [{ poz: 'P1', desc: 'Wire', unit, price }] }], map: { [KEY]: { poz: 'P1', list: 'L' } } });

test('MALIYET: 100 m + 1 km = 1100 m; tutar ve CSV', () => {
  const rows = qty(X(100, 'm', 'Wire', 'A'), X(1, 'km', 'Wire', 'B'));
  assert.equal(rows.length, 1);
  assert.deepEqual([rows[0].key, rows[0].qty, rows[0].unit, rows[0].byPanel], [KEY, 1100, 'm', { A: 100, B: 1000 }]);
  const cost = computeCost(rows, state('m'));
  assert.equal(cost.subtotal, 11000);
  assert.match(costCsv(cost), /;Wire;1100;m;/);
  assert.equal(computeCost(rows, state('km', 10000)).subtotal, 11000, 'poz birimi km: çevrilir');
});

test('MALIYET: km satırına eklenen metre kaybolmaz; 100 m birimi de çevrilir', () => {
  const rows = qty(X(1, 'km'), X(0.4, 'm'), X(2, '100 m'));
  assert.deepEqual([rows.length, rows[0].unit, rows[0].qty], [1, 'km', 1.2004]);
  assert.equal(computeCost(rows, state('m')).subtotal, 12004);
});

test('MALIYET: çevrilemeyen birim ayrı satır; kayıtlı eşleme ilk satırda kalır, tek birimde sonuç aynı', () => {
  const rows = qty(X(100, 'm'), X(3, 'adet'), X(2, 'ad'), X(1, 'takım'));
  assert.deepEqual(rows.map((r) => [r.unit, r.qty]), [['m', 100], ['adet', 5], ['takım', 1]]);
  assert.equal(rows[0].key, KEY);
  assert.equal(new Set(rows.map((r) => r.key)).size, 3);
  assert.equal(computeCost(rows, state('m')).subtotal, 1000);
  assert.deepEqual(qty(X(100, 'm'), X(5, 'metre')).map((r) => [r.key, r.qty, r.unit]), [[KEY, 105, 'm']]);
});

test('MALIYET: çevrilemeyen birimden sonra gelen m ve km de tek satırda toplanır; boş birim adettir', () => {
  const rows = qty(X(3, 'adet'), X(1, 'KM'), X(100, ' M '), X(2, '100 m'));
  assert.deepEqual(rows.map((r) => [r.key, r.qty]), [[KEY, 3], [`${KEY}|m`, 1.3]]);
  assert.deepEqual(qty(X(1, ' '), X(100, 'm'), X(1, 'km')).map((r) => [r.unit, r.qty]), [['adet', 1], ['m', 1100]]);
  assert.match(costCsv(computeCost(qty(X(1, 'km'), X(0.4, 'm')), state('km'))), /;Wire;"1,0004";km;.*;"1,0004";km;/);
});

test('MALIYET: poz birimi çevrilemiyorsa bildirilir', () => {
  const L = computeCost(qty(X(5, 'adet')), state('m')).lines[0];
  assert.equal(L.status, 'warn'); assert.match(L.warnings.join(), /Birim uyumsuz/);
});

const withLength = (text) => {
  const { doc, pd1 } = makeProject();
  pd1.addEntities('k', [C.cableDefEntity(40, 200, { dt: '-W1', cores: '1 2 3', length: text }, 1, setAttr)]);
  const cables = C.collectCables(doc), sn = buildSchemNet(doc);
  return { c: cables[0], row: C.cableRows(sn, cables)[0], codes: C.cableFindings(sn, cables).map((f) => f.code) };
};

test('Kablo uzunluğu: çizimde kayıtlı metnin tümü okunur, dile bağlı değildir', () => {
  for (const lang of ['tr', 'en']) {
    setLang(lang);
    try {
      for (const [text, want] of [['1,234.5', 1234.5], ['1.234,5', 1234.5], ['1 234,5', 1234.5], ["1'234.5", 1234.5], ['12,5 KM', 12500], ['12,5', 12.5], ['12.5', 12.5], ['12,5 m', 12.5], ['1,2 km', 1200], ['0,125', 0.125], ['7', 7]]) {
        const { c, codes } = withLength(text);
        assert.equal(c.length, want, `${lang} ${text}`); assert.ok(!codes.includes('KBL.UZUNLUK'), text);
      }
    } finally { setLang('tr'); }
  }
});

test('Kablo uzunluğu: okunamayan / iki anlamlı kayıt kısaltılmaz, bildirilir', () => {
  for (const text of ['1,234', '1.234', '12.5.3', '10 cm', '-5', '12 5', '10 20', '1,234 567', "12'5"]) {
    const { c, row, codes } = withLength(text);
    assert.equal(c.length, null, text); assert.equal(row.length, null, text);
    assert.ok(codes.includes('KBL.UZUNLUK'), text);
  }
  assert.ok(!withLength('').codes.includes('KBL.UZUNLUK'), 'boş uzunluk bildirilmez');
  assert.equal(withLength(12.345).c.length, 12.345, 'sayı olarak verilen uzunluk geri okunur');
});

test('KABLO penceresi: 1,234 kabul edilmez, pencere açık kalır; 1,234.5 tam yazılır', async () => {
  const { doc, pd1 } = makeProject();
  const H = setup([], doc); H.doc = pd1;
  const toasts = []; H.toast = (m, e) => toasts.push([m, e]);
  const w = buildSchemNet(doc).wires.find((x) => x.doc === pd1);
  H.editor.sel = new Set([w.id]);
  const f = await openDialog(H, () => registry.actions.schemCable(H.editor, H.app));
  const inp = f.querySelectorAll('input'), by = (p) => inp.find((i) => i.getAttribute('placeholder') === p);
  by('-W1').value = '-W1'; by('(tipten)').value = '1 2 3'; by('m').value = '1,234';
  const ok = f.querySelectorAll('button').find((b) => b.textContent === 'Ata');
  ok.fire('click');
  await new Promise((r) => setTimeout(r, 0));
  assert.match(toasts[0]?.[0] || '', /1234,5 ya da 12,5/);
  assert.equal(C.collectCables(doc).length, 0);
  by('m').value = '1,234.5'; ok.fire('click');
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(C.collectCables(doc)[0].length, 1234.5);
  assert.throws(() => assignCable({ spec: { dt: '-W2', cores: '1 2', length: '1.2.3' } }), /okunamadı/);
});

test('Pano cetvelleri formu: kurulu güç PANO ile aynı (motorda elektrik giriş gücü)', () => {
  const form = parseVform(fs.readFileSync(new URL('../forms/pano-cetveli.vform', import.meta.url), 'utf8'), { sources: SOURCES }).form;
  const pn = examplePanel(), rep = buildReport(form, { project: { list: [pn] } }), r = computePanel(pn);
  const i = rep.form.columns.findIndex((c) => c.unit === 'kW');
  const sub = rep.items.find((x) => x.type === 'subtotal');
  assert.ok(Math.abs(sub.raw[i] - r.rows.reduce((s, x) => s + x.Pel, 0)) < 0.01);
  assert.equal(sub.cells[i], '11,48');
  assert.match(reportCsv(rep), /Ara toplam;;;11,48;/);
});

test('Pano cetvelleri formu: tali pano, yedek ve tek fazlı motorda her panonun ara toplamı PANO kurulu gücüdür', () => {
  const form = parseVform(fs.readFileSync(new URL('../forms/pano-cetveli.vform', import.meta.url), 'utf8'), { sources: SOURCES }).form;
  const a = examplePanel(), b = structuredClone(a), c0 = b.circuits[0];
  b.name = 'ALT'; b.parent = a.name;
  b.circuits.push({ ...c0, no: 90, kind: 'motor', phase: 'L1', P: 1.5, eta: 0.8 }, { ...c0, no: 91, kind: 'motor', phase: 'L2', P: 0.7, eta: '' }, { ...c0, no: 92, desc: 'Yedek', P: 0, L: 0 });
  const list = [a, b], res = computeProject(list), rep = buildReport(form, { project: { list } });
  const i = rep.form.columns.findIndex((c) => c.unit === 'kW'), n = rep.items.filter((x) => x.type === 'row').length;
  const subs = rep.items.filter((x) => x.type === 'subtotal').map((x) => x.raw[i]).sort((x, y) => x - y);
  const want = list.map((p) => res.get(p.name).Pk).sort((x, y) => x - y);
  assert.equal(subs.length, 2);
  // ara toplam, iki ondalığa yuvarlanmış satırları toplar (docs/features/reports.md)
  subs.forEach((s, k) => assert.ok(Math.abs(s - want[k]) <= 0.005 * n, `${s} / ${want[k]}`));
});
