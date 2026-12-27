// VERITABLO: pano, dışa / içe aktarma ve formüller arayüz diline bağlı değildir (pro-dil 4, 5, 6, 11)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { setLang, addCatalog } from '../src/i18n.js';
import { registry, setHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { GridModel, parseBool } from '../src/ui/grid.js';
import { entitySource, circuitSource } from '../src/datagrid.js';
import { examplePanel } from '../src/panel.js';
import { exportSheet, exportWorkbook, readTable, pickSheet, diffTable } from '../src/xlsprofile.js';
import { attachFormulas, persistFormulas, setCalcColumn, calcDefs, gridColumns, state } from '../src/ext/datagrid.js';
import { calcFormula } from '../src/ext/formula.js';

const langs = fs.readdirSync('src/locales').filter((l) => !l.endsWith('.js'));
const cat = Object.fromEntries(langs.map((l) => [l, Object.assign({}, ...fs.readdirSync(`src/locales/${l}`).filter((f) => f.endsWith('.json') && f[0] !== '_').map((f) => JSON.parse(fs.readFileSync(`src/locales/${l}/${f}`, 'utf8'))))]));
for (const l of langs) addCatalog(l, cat[l]);
const dilde = (l, fn) => { setLang(l, { persist: false }); try { return fn(); } finally { setLang('tr', { persist: false }); } };

test('kopya ondalığı arayüz dilinden: İngilizcede 12.345, Türkçede 12,345', () => {
  const copy = () => new GridModel({ columns: [{ key: 'L', label: 'L', type: 'num' }], rows: [{ key: 1, L: 12.345 }] }).copy();
  assert.equal(dilde('en', copy).trim(), '12.345');
  assert.equal(copy().trim(), '12,345');
});

test('seçenek sütunu değerle yazılır; başka dilin etiketiyle takılmaz', () => {
  const src = (labels) => ({ editable: true, match: [['no']], rows: [{ key: 1, no: '1', kind: 'aydinlatma' }], columns: [{ key: 'no', label: 'No', type: 'text', readOnly: true }, { key: 'kind', label: 'Tür', xh: 'Tür', type: 'enum', options: Object.entries(labels).map(([value, label]) => ({ value, label })) }] });
  const en = exportSheet(src({ aydinlatma: 'Lighting', priz: 'Socket-outlet' }), { header: 'xh' }).rows;
  const d = diffTable(src({ aydinlatma: 'Aydınlatma', priz: 'Priz' }), en);
  assert.deepEqual([d.errors, d.edits, d.matched], [[], [], 1]);
  // eski dosya: aynı dilin etiketi hâlâ okunur
  assert.equal(diffTable(src({ aydinlatma: 'Aydınlatma', priz: 'Priz' }), [['No', 'Tür'], ['1', 'Priz']]).edits[0].value, 'priz');
  const c = circuitSource({ list: [examplePanel()] }), rows = exportSheet(c, { header: 'xh' }).rows;
  assert.equal(rows[1][rows[0].indexOf('Tür')], 'aydinlatma');
});

test('evet / hayır bütün arayüz dillerinde okunur (Excel yazımları dahil)', () => {
  for (const l of langs) {
    for (const f of [(s) => s, (s) => s.toUpperCase()]) { assert.equal(parseBool(f(cat[l].evet)), true, l); assert.equal(parseBool(f(cat[l]['hayır'])), false, l); }
  }
  for (const [y, n] of [['WAHR', 'FALSCH'], ['VRAI', 'FAUX'], ['VERO', 'FALSO'], ['ИСТИНА', 'ЛОЖЬ'], ['TRUE', 'FALSE']]) assert.deepEqual([parseBool(y), parseBool(n)], [true, false]);
  assert.equal(parseBool('belki'), null);
});

test('daireler: İngilizce arayüzde yazılan dosyadaki yarıçap Türkçe arayüzde uygulanır', () => {
  const doc = new CadDocument();
  doc.addEntities('x', [{ type: 'CIRCLE', layer: '0', center: { x: 0, y: 0, z: 0 }, radius: 2 }]);
  const bytes = dilde('en', () => exportWorkbook(entitySource(doc, { type: 'CIRCLE' }), { id: 'x', name: 'x', source: 'entities', params: {}, sheet: 'S', header: 'xh' }));
  const { rows } = pickSheet(readTable('a.xlsx', bytes).sheets, { sheet: 'S' });
  const c = rows[0].findIndex((h) => /^Radius/.test(h));
  assert.ok(c >= 0);
  rows[1][c] = 7;
  const d = diffTable(entitySource(doc, { type: 'CIRCLE' }), rows);
  assert.deepEqual(d.unknownColumns, []);
  assert.deepEqual(d.edits.map((e) => [e.colKey, e.value]), [['qp:r', 7]]);
  // eski Türkçe başlık çalışmaya devam eder
  assert.equal(diffTable(entitySource(doc, { type: 'CIRCLE' }), [['UID', 'Yarıçap'], [rows[1][rows[0].indexOf('UID')], 3]]).edits[0].colKey, 'qp:r');
});

const host = () => { const doc = new CadDocument(), project = { list: [], cur: 0 }; setHost({ doc, modelDoc: doc, editor: { doc, sel: new Set() }, project: () => project, saveProject() {}, toast() {}, h: () => ({}) }); };
const source = () => ({ kind: 'report', key: 'r', editable: true, match: [['id']], rows: [1.26, 5].map((P, i) => ({ key: `k${i}`, id: `k${i}`, P, Q: 0, ad: '' })), columns: [{ key: 'id', label: 'Id', type: 'text' }, { key: 'P', label: 'P', type: 'num' }, { key: 'Q', label: 'Q', type: 'num' }, { key: 'ad', label: 'Ad', type: 'text' }] });
const ac = (src) => { const defs = calcDefs(src), ref = { layer: null }; const m = new GridModel({ columns: gridColumns(src, defs, ref), rows: src.rows }); return { m, L: attachFormulas(m, src, { calc: defs, layerRef: ref }) }; };

test('İngilizce yazım: =ROUND([P],1) kabul edilir, =MAX(2,3) 3 verir; projede Türkçe yazım saklanır', () => {
  host();
  dilde('en', () => {
    const src = source();
    assert.equal(setCalcColumn(src, { label: 'a', formula: '=ROUND([P],1)' }).ok, true);
    assert.equal(setCalcColumn(src, { label: 'b', formula: '=MAX(2,3)+0.5' }).ok, true);
    assert.deepEqual(state().calc.r.map((d) => d.formula), ['=ROUND([P];1)', '=MAX(2;3)+0,5']);
    const { m, L } = ac(src);
    assert.deepEqual([4, 5].map((c) => m.value(0, c)), [1.3, 3.5]);
    // hücre formülü: girilen, gösterilen, aşağı doldurulan, geri alınan
    m.setCell(0, 2, '=MAX([P],2.5)');
    assert.equal(m.value(0, 2), 2.5);
    assert.equal(L.formulaAt(0, 2), '=MAX([P],2.5)');
    m.sel = { ranges: [{ r0: 0, c0: 2, r1: 1, c1: 2 }], active: { r: 0, c: 2 } };
    m.fillDown();
    assert.equal(m.value(1, 2), 5);
    assert.equal(L.formulaAt(1, 2), '=MAX([P],2.5)');
    // biçim metni de çevrilir: "0.00" Türkçe motorda binlik noktası sayılırdı
    m.setCell(0, 3, '=TEXT([P],"0.0")');
    assert.equal(L.formulaAt(0, 3), '=TEXT([P],"0.0")');
    assert.equal(m.value(0, 3), '1,3');
    persistFormulas(src, L);
  });
  assert.equal(state().formulas.r.k0.Q, '=MAX([P];2,5)');
  // aynı proje Türkçe arayüzde: aynı sonuç, Türkçe yazım
  const { m, L } = ac(source());
  assert.deepEqual([2, 4, 5].map((c) => m.value(0, c)), [2.5, 1.3, 3.5]);
  assert.equal(L.formulaAt(0, 2), '=MAX([P];2,5)');
  assert.equal(L.formulaAt(0, 3), '=TEXT([P];"0,0")');
  assert.equal(setCalcColumn(source(), { label: 'c', formula: '=ROUND([P],1)' }).ok, false);
  assert.equal(calcFormula('=MAX(2,3)', { locale: 'en' }).value, 3);
  assert.ok(registry.actions.formulaCalc);
});
