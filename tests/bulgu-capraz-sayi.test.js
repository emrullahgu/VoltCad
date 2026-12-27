// Çapraz inceleme: bütün sayı okuyucuları aynı kuralı izler ("1 2" sayı değildir, "1 234,5" ve Excel'in bölünmez boşluğu okunur);
// CSV ayraç kestirimi ve Excel hata hücresi veri bozmaz.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseNum, brokenDigits, numLocale } from '../src/i18n.js';
import { parseNumber as gridNum } from '../src/ui/grid.js';
import { parseNumber as priceNum } from '../src/prices.js';
import { parseNumber as tableNum } from '../src/table/model.js';
import { toNumber as tccNum } from '../src/tcc/tables.js';
import { textToNumber } from '../src/formula/values.js';
import { parsePowerW } from '../src/electrical.js';
import { parseLooseNum, parseInvoiceText } from '../src/reactivepenalty.js';
import { evalCond } from '../src/macros.js';
import { evalQtyExpr } from '../src/progress/periods.js';
import { parseCsv } from '../src/xlsx.js';
import { diffTable } from '../src/xlsprofile.js';
import { attributeSource } from '../src/datagrid.js';
import { CadDocument } from '../src/document.js';
import { manualItem } from '../src/progress/contract.js';
import { defaultProgress, normalizeProgress, computeAll, setLocked } from '../src/progress/model.js';
import { progressSheets } from '../src/progress/workbook.js';

const OKUR = { parseNum, gridNum, priceNum, tableNum, tccNum, textToNumber, parsePowerW, parseLooseNum, evalQtyExpr: (s) => evalQtyExpr(s).value };

test('sayı okuyucuları: ayrık rakamlar birleştirilmez, boşluklu binlik her yerde okunur', () => {
  for (const [ad, oku] of Object.entries(OKUR)) {
    for (const s of ['1 2', '12 34', '1 23', '1 2 345', '1 2', '1 234 5']) assert.ok(!Number.isFinite(oku(s) ?? NaN), `${ad}(${JSON.stringify(s)}) = ${oku(s)}`);
    for (const b of [' ', ' ', ' ']) assert.equal(oku(`1${b}234,5`), 1234.5, `${ad} ${b.charCodeAt(0)}`);
    assert.equal(oku('1 234 567,25'), 1234567.25, ad);
  }
  assert.equal(textToNumber('1 250%'), 12.5);
  assert.equal(textToNumber('1 2%'), null);
});

test('gruplu yazılan sayı bütün arayüz dillerinde geri okunur', () => {
  for (const l of ['tr', 'en', 'de', 'es', 'fr', 'it', 'ja', 'ko', 'pl', 'pt-BR', 'ru', 'zh-CN', 'ar']) {
    for (const v of [1234.5, 1234567.25, -98765.5]) { const s = v.toLocaleString(numLocale(l)); assert.equal(parseNum(s, { lang: l }), v, `${l} ${s}`); }
  }
  assert.equal(gridNum(`${String.fromCharCode(0x200e)}-98,765.5`), -98765.5);
  assert.equal(brokenDigits('-1 234,5'), false);
});

test('reaktif ceza faturası: "1 2" enerjisi 12 kWh sayılmaz; makro koşulu da 12 okumaz', () => {
  const r = parseInvoiceText('Ocak;1 2;5;1\nŞubat;12 500;100;50');
  assert.equal(r.rows.some((x) => Object.values(x).includes(12)), false);
  assert.ok(r.rows.some((x) => Object.values(x).includes(12500)));
  assert.equal(evalCond({ '>': ['1 2', 11] }), false);
  assert.equal(evalCond({ '>': ['1 500 W', 1499] }), true);
  assert.equal(evalCond({ '==': ['5 kW', 5] }), true);
});

test('hak ediş ifadesi: Excel\'den yapıştırılan "1 250,50" çarpımda da okunur', () => {
  assert.equal(evalQtyExpr('2 x 1 250,50').value, 2501);
  assert.equal(evalQtyExpr('(1 000 + 250) x 2').value, 2500);
  assert.equal(evalQtyExpr('3 x -1 200').value, -3600);
  assert.ok(evalQtyExpr('2 x 3 4').error);
});

test('CSV: başlıklı tek sütunda ondalık virgül ayraç sanılmaz; "#" ile başlayan veri satırları bölünür', () => {
  assert.deepEqual(parseCsv('Boy\n1,5\n2,5\n'), [['Boy'], ['1,5'], ['2,5']]);
  assert.deepEqual(parseCsv('Kablo\n3x1,5 mm²\n3x2,5 mm²'), [['Kablo'], ['3x1,5 mm²'], ['3x2,5 mm²']]);
  assert.deepEqual(parseCsv('#1,Lamba\n#2,Priz'), [['#1', 'Lamba'], ['#2', 'Priz']]);
  assert.deepEqual(parseCsv('a,b\n1,5\n2,5'), [['a', 'b'], ['1', '5'], ['2', '5']]);
  assert.deepEqual(parseCsv('Ad;Metin\nK1;"x, y"\nK2;a, b'), [['Ad', 'Metin'], ['K1', 'x, y'], ['K2', 'a, b']]);
});

test('VERITABLO: Excel hata hücresi çizimdeki öznitelik değerinin üzerine yazılmaz', () => {
  const doc = new CadDocument();
  const at = (tag, s) => ({ type: 'ATTRIB', tag, text: { text: s, startPoint: { x: 0, y: 0 }, textHeight: 1 } });
  doc.blocks.set('B1', { name: 'B1', entities: [], basePoint: { x: 0, y: 0 } });
  doc.addEntities('b', [{ type: 'INSERT', name: 'B1', layer: '0', insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0, attribs: [at('DEVRE', 'D-7'), at('NOT', 'eski')] }]);
  const src = attributeSource(doc), r0 = src.rows[0];
  const keys = src.match[0], cols = [...keys, ...src.columns.filter((c) => /DEVRE|NOT/.test(c.key) && !keys.includes(c.key)).map((c) => c.key)];
  const val = (k) => { const c = src.columns.find((x) => x.key === k); return c.get ? c.get(r0) : r0[k]; };
  const d = diffTable(src, [cols, cols.map((k) => (/DEVRE/.test(k) ? '#REF!' : /NOT/.test(k) ? 'yeni' : val(k)))]);
  assert.deepEqual(d.edits.map((e) => e.value), ['yeni']);
  assert.equal(d.errors.length, 1); assert.match(d.errors[0].message, /Excel hatası.*#REF!/);
});

test('hak ediş ataşmanı: onaylı dönemde ölçüm satırı onay anındaki poz ve birimle yazılır', () => {
  const st = normalizeProgress(defaultProgress());
  st.contract.items.push(manualItem({ poz: 'P1', desc: 'Kablo', unit: 'm', qty: 10, price: 10 }));
  const id = st.contract.items[0].id;
  st.periods.push({ no: 1, date: '2026-01-31', lines: [{ itemId: id, expr: '4', desc: 'x' }] });
  normalizeProgress(st); setLocked(st, st.periods[0], true);
  Object.assign(st.contract.items[0], { poz: 'P9', unit: 'km' });
  const rows = progressSheets(st, computeAll(st), { upTo: 0 }).find((s) => /^Ataşman/.test(s.name)).rows;
  assert.equal(rows[3][1], 'P1'); assert.equal(rows[3][6], 'm');
});
