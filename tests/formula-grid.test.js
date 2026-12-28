// Formül katmanı (src/formula/gridlayer.js) VERITABLO ızgarası üzerinde; XLSX'e formül yazma (src/xlsx.js,
// src/xlsprofile.js); FORMUL komutu ve ek işlevler (src/ext/formula.js, ext-api registerFormulaFunction); VERITABLO
// tümleşimi (src/ext/datagrid.js); isteğe bağlı LibreOffice yeniden hesap denetimi.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { unzipSync, strFromU8 } from 'three/examples/jsm/libs/fflate.module.js';
import { GridModel } from '../src/ui/grid.js';
import { FormulaLayer, calcColumn } from '../src/formula/gridlayer.js';
import { parse, toText } from '../src/formula/parser.js';
import { writeXlsx } from '../src/xlsx.js';
import { readXlsx } from '../src/catalog-import.js';
import { exportWorkbook, exportCsv, exportTsv } from '../src/xlsprofile.js';
import { circuitSource } from '../src/datagrid.js';
import { examplePanel } from '../src/panel.js';
import { registry, setHost, registerFormulaFunction, formulaFunctionDefs } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { calcFormula, functionCatalog, searchFunctions, displayValue, VC_FUNCTIONS } from '../src/ext/formula.js';
import { attachFormulas, persistFormulas, setCalcColumn, removeCalcColumn, calcDefs, gridColumns, exportView, state } from '../src/ext/datagrid.js';
import { ERR } from '../src/formula/values.js';
import { VECTORS } from './formula-vectors.js';
import { SHEET, FCOL } from './formula-fixture.js';
import { findSoffice, tmpDir } from './_env.js';

const COLS = [
  { key: 'id', label: 'Kimlik', type: 'text', readOnly: true },
  { key: 'p', label: 'Güç', unit: 'kW', type: 'num', min: 0 },
  { key: 'i', label: 'Ib', unit: 'A', type: 'num', nullable: true },
  { key: 'ad', label: 'Ad', type: 'text' },
  { key: 'on', label: 'Açık', type: 'bool' },
];
function mk({ n = 4, calc = [], formulas = {} } = {}) {
  const ref = { layer: null };
  const rows = Array.from({ length: n }, (_, i) => ({ key: `k${i}`, id: `D${i + 1}`, p: i + 1, i: (i + 1) * 2, ad: `Devre ${i}`, on: false }));
  const m = new GridModel({ columns: [...COLS, ...calc.map((d) => calcColumn(d, ref))], rows });
  const L = new FormulaLayer(m, { calc, formulas, rowNames: (r) => [r.id], aliases: ['Devre'] });
  ref.layer = L;
  return { m, L, rows };
}
const sheetXml = (bytes, k = 1) => strFromU8(unzipSync(bytes)[`xl/worksheets/sheet${k}.xml`]);

test('hücre formülü: sonuç bekleyen düzenleme olur, girdi değişince yeniden hesaplanır', () => {
  const { m, L } = mk();
  const r = m.applyBatch([{ vr: 0, c: 2, text: '=[Güç]*1000/230' }]);
  assert.deepEqual(r, { applied: 1, skipped: 0, errors: [] });
  assert.ok(Math.abs(m.value(0, 2) - 1000 / 230) < 1e-12);
  assert.ok(m.isEdited(0, 2));
  assert.equal(L.formulaAt(0, 2), '=[Güç]*1000/230');
  assert.deepEqual(L.cellInfo(0, 2), { cls: 'fx', title: '=[Güç]*1000/230' });
  m.applyBatch([{ vr: 0, c: 1, text: '2,3' }]);
  assert.equal(m.value(0, 2), 10);
  // A1 başvurusu: 1. satır başlık, veri satırı i → i+2; sütun harfi ızgara sırası
  assert.equal(L.a1(1, 2), 'C3');
  m.applyBatch([{ vr: 1, c: 2, text: '=C2*2+B3' }]);
  assert.equal(m.value(1, 2), 22);
  // satır adıyla başka satırın alanı; metin sütununda sayı Türkçe yazılır
  m.applyBatch([{ vr: 3, c: 3, text: '=[D2.Ib]/4&" A"' }]);
  assert.equal(m.value(3, 3), '5,5 A');
  // başlık hücresi sütun etiketidir
  m.applyBatch([{ vr: 2, c: 3, text: '=B1&"!"' }]);
  assert.equal(m.value(2, 3), 'Güç!');
  // mantıksal sütun
  m.applyBatch([{ vr: 0, c: 4, text: '=[Ib]>5' }]);
  assert.equal(m.value(0, 4), true);
  assert.equal(L.formulaCount, 5);
  assert.match(L.gridOptions().statusExtra(m), /5 formül/);
});

test('hatalar: sözdizimi uygulanmaz, tür uyuşmazlığı işaretlenir, salt okunur atlanır, \'= düz metin', () => {
  const { m, L } = mk();
  let r = m.applyBatch([{ vr: 0, c: 3, text: '=TOPLA(' }]);
  assert.equal(r.applied, 0);
  assert.match(r.errors[0].error, /^Formül: /);
  assert.equal(L.formulaAt(0, 3), null);
  r = m.applyBatch([{ vr: 0, c: 0, text: '=1' }]);
  assert.equal(r.skipped, 1);
  r = m.applyBatch([{ vr: 0, c: 1, text: '="abc"' }]);
  assert.equal(r.applied, 1, 'formül kaydedilir');
  assert.equal(m.value(0, 1), 1, 'geçersiz sonuç yazılmaz, özgün değer kalır');
  assert.equal(L.cellInfo(0, 1).text, '#DEĞER!');
  assert.match(L.cellInfo(0, 1).title, /Güç/);
  m.applyBatch([{ vr: 1, c: 1, text: '=1/0' }]);
  assert.equal(L.cellInfo(1, 1).text, '#SAYI/0!');
  m.applyBatch([{ vr: 0, c: 3, text: "'=metin" }]);
  assert.equal(m.value(0, 3), '=metin');
  assert.equal(L.formulaAt(0, 3), null);
  // formüllü hücreye düz değer formülü kaldırır
  m.applyBatch([{ vr: 1, c: 1, text: '7' }]);
  assert.equal(L.formulaAt(1, 1), null);
  assert.equal(m.value(1, 1), 7);
});

test('döngü: #DÖNGÜ! işareti; kırılınca değerler düzelir', () => {
  const { m, L } = mk();
  m.applyBatch([{ vr: 0, c: 2, text: '=C3+1' }, { vr: 1, c: 2, text: '=C2+1' }]);
  assert.equal(L.cellInfo(0, 2).text, '#DÖNGÜ!');
  assert.equal(L.cellInfo(1, 2).text, '#DÖNGÜ!');
  assert.match(L.cellInfo(1, 2).cls, /fe/);
  m.applyBatch([{ vr: 1, c: 2, text: '10' }]);
  assert.equal(m.value(0, 2), 11);
  assert.deepEqual(L.cellInfo(0, 2), { cls: 'fx', title: '=C3+1' });
});

test('ızgara geri al / yinele formül metnini de döndürür; yapıştırma formül kurar', () => {
  const { m, L } = mk();
  m.applyBatch([{ vr: 0, c: 2, text: '=[Güç]*10' }]);
  assert.equal(m.value(0, 2), 10);
  m.applyBatch([{ vr: 0, c: 2, text: '=[Güç]*20' }]);
  assert.equal(m.value(0, 2), 20);
  m.undo();
  assert.equal(L.formulaAt(0, 2), '=[Güç]*10');
  assert.equal(m.value(0, 2), 10);
  m.undo();
  assert.equal(L.formulaAt(0, 2), null);
  assert.equal(m.value(0, 2), 2);
  m.redo(); m.redo();
  assert.equal(L.formulaAt(0, 2), '=[Güç]*20');
  assert.equal(m.value(0, 2), 20);
  // Excel'den yapıştırma: '=' ile başlayan hücreler formül
  m.sel = { ranges: [{ r0: 1, c0: 2, r1: 1, c1: 2 }], active: { r: 1, c: 2 } };
  m.paste('=B3*3\n=B4*3');
  assert.equal(L.formulaAt(1, 2), '=B3*3');
  assert.equal(m.value(2, 2), 9);
});

test('aşağı doldur göreli başvuruları kaydırır; mutlak ve özellik başvurusu sabit', () => {
  const { m, L } = mk();
  m.applyBatch([{ vr: 0, c: 2, text: '=B2*$B$2+[Güç]' }]);
  m.sel = { ranges: [{ r0: 0, c0: 2, r1: 3, c1: 2 }], active: { r: 0, c: 2 } };
  m.fillDown();
  assert.deepEqual([1, 2, 3].map((v) => L.formulaAt(v, 2)), ['=B3*$B$2+[Güç]', '=B4*$B$2+[Güç]', '=B5*$B$2+[Güç]']);
  assert.deepEqual([0, 1, 2, 3].map((v) => m.value(v, 2)), [2, 4, 6, 8]);
  m.undo();
  assert.equal(L.formulaAt(2, 2), null);
});

test('sıralama satır başvurularını değiştirmez (kaynak sırası)', () => {
  const { m, L } = mk();
  m.applyBatch([{ vr: 0, c: 3, text: '=[D4.Güç]&""' }]);
  m.setSort([{ key: 'p', dir: 'desc' }]);
  const vr = m.viewIndexOfKey('k0');
  assert.equal(vr, 3);
  assert.equal(L.formulaAt(vr, 3), '=[D4.Güç]&""');
  assert.equal(m.value(vr, 3), '4');
  assert.equal(L.rowLabel(vr), '2');
});

test('hesap sütunu: salt okunur, her satırda göreli formül; kalıcılık (serialize / load)', () => {
  const calc = [{ key: 'fx:1', label: 'Iz', formula: '=[Ib]*1,25' }, { key: 'fx:2', label: 'Pay', formula: '=B2/TOPLA($B$2:$B$5)' }, { key: 'fx:3', label: 'Kötü', formula: '=1+' }];
  const { m, L } = mk({ calc });
  assert.deepEqual([0, 1, 2, 3].map((v) => m.value(v, 5)), [2.5, 5, 7.5, 10]);
  assert.deepEqual([0, 1, 2, 3].map((v) => m.value(v, 6)), [0.1, 0.2, 0.3, 0.4]);
  assert.equal(m.value(0, 7), '#AD?');
  assert.equal(m.isReadOnly(0, 5), true);
  m.applyBatch([{ vr: 0, c: 2, text: '10' }]);
  assert.equal(m.value(0, 5), 12.5);
  // hücre formülü hesap sütununa başvurabilir
  m.applyBatch([{ vr: 1, c: 3, text: '=F3&" A"' }]);
  assert.equal(m.value(1, 3), '5 A');
  const saved = L.serialize();
  assert.deepEqual(saved, { k1: { ad: '=F3&" A"' } });
  const b = mk({ calc, formulas: JSON.parse(JSON.stringify(saved)) });
  assert.equal(b.m.value(1, 3), '5 A');
  assert.equal(b.L.loadErrors.length, 0);
  const c = mk({ formulas: { k0: { ad: '=1+' }, kYok: { ad: '=1' }, k1: { yok: '=1' } } });
  assert.equal(c.L.loadErrors.length, 1);
  assert.equal(c.L.formulaCount, 0);
});

test('XLSX formülü: İngilizce dosya dili, sütun yeniden eşleme, özellik → A1, yabancı işlev yalnız değer', () => {
  const calc = [{ key: 'fx:1', label: 'Iz', formula: '=YUVARLA([Ib]*1,25;1)' }];
  const { m, L, rows } = mk({ calc });
  m.applyBatch([{ vr: 0, c: 3, text: '=EĞER([Ib]>1;"büyük";"küçük")' }, { vr: 1, c: 3, text: '=EĞERYOKSA(DÜŞEYARA(3;B2:C5;2;YANLIŞ);"-")&""' }, { vr: 2, c: 3, text: '=TOPLA(B:B)&""' }]);
  const cols = m.columns;
  assert.deepEqual(L.xlsxFormula(rows[0], cols[3], cols), { f: 'IF(C2>1,"büyük","küçük")', v: 'büyük' });
  assert.deepEqual(L.xlsxFormula(rows[1], cols[3], cols), { f: '_xlfn.IFNA(VLOOKUP(3,B2:C5,2,FALSE),"-")&""', v: '6' });
  assert.equal(L.xlsxFormula(rows[2], cols[3], cols), null, 'tüm sütun başvurusu başlığı da içerir → yalnız değer');
  assert.deepEqual(L.xlsxFormula(rows[3], cols[5], cols), { f: 'ROUND(C5*1.25,1)', v: 10 });
  // dışa aktarılan sütun sırası farklı: başvurular yeniden eşlenir; eksik sütun → null
  const sub = [cols[0], cols[2], cols[3], cols[5]];
  assert.deepEqual(L.xlsxFormula(rows[0], cols[3], sub), { f: 'IF(B2>1,"büyük","küçük")', v: 'büyük' });
  assert.equal(L.xlsxFormula(rows[1], cols[3], sub), null, 'B sütunu (Güç) dışa aktarılmıyor');
  // VoltCAD işlevi Excel'de yok → yalnız değer
  const L2 = new FormulaLayer(new GridModel({ columns: COLS, rows: [{ key: 'a', id: 'a', p: 1, i: 1, ad: '', on: false }] }), { functions: VC_FUNCTIONS, formulas: { a: { ad: '=VC.ADET("*")&""' } } });
  assert.equal(L2.xlsxFormula(L2.model.rows[0], COLS[3], COLS), null);
});

test('writeXlsx formül hücresi: <f>, önbellek türleri, fullCalcOnLoad; okuma önbellek değerini alır', () => {
  const bytes = writeXlsx([{ name: 'F', header: 1, rows: [['a', 'b', 'c', 'd', 'e'], [2, { f: '=A2*2', v: 4 }, { f: 'A2&"x"', v: '2x' }, { f: 'A2>1', v: true }, { f: '1/0', v: { error: '#DIV/0!' } }]] }]);
  const xml = sheetXml(bytes);
  assert.match(xml, /<c r="B2"><f>A2\*2<\/f><v>4<\/v><\/c>/);
  assert.match(xml, /<c r="C2" t="str"><f>A2&amp;&quot;x&quot;<\/f><v>2x<\/v><\/c>/);
  assert.match(xml, /<c r="D2" t="b"><f>A2&gt;1<\/f><v>1<\/v><\/c>/);
  assert.match(xml, /<c r="E2" t="e"><f>1\/0<\/f><v>#DIV\/0!<\/v><\/c>/);
  assert.match(strFromU8(unzipSync(bytes)['xl/workbook.xml']), /<calcPr calcId="\d+" fullCalcOnLoad="1"\/>/);
  assert.deepEqual(readXlsx(bytes).rows[1], [2, 4, '2x', 'TRUE', '']);
  // formülsüz kitapta calcPr yok (önceki çıktı değişmez)
  assert.doesNotMatch(strFromU8(unzipSync(writeXlsx([{ name: 'X', rows: [[1]] }]))['xl/workbook.xml']), /calcPr/);
});

test('VERITABLO: devre kaynağında [Devre.Ib] / [TP-1/3.Ib], profil dışa aktarma formülleri, CSV değer', () => {
  const project = { list: [examplePanel()], cur: 0 };
  const H = { doc: new CadDocument(), project: () => project, saveProject: () => { H.saves = (H.saves || 0) + 1; }, toast: () => {} };
  setHost(H);
  const src = circuitSource(project);
  const st = state();
  delete st.formulas[src.key]; delete st.calc[src.key];
  assert.equal(setCalcColumn(src, { label: 'Iz gerek', formula: '[Devre.Ib]*1,25', unit: 'A' }, H).ok, true);
  assert.equal(setCalcColumn(src, { label: 'x', formula: '=1+' }, H).ok, false);
  const defs = calcDefs(src);
  assert.deepEqual(defs.map((d) => [d.key, d.formula]), [['fx:1', '=[Devre.Ib]*1,25']]);
  const ref = { layer: null };
  const m = new GridModel({ columns: gridColumns(src, defs, ref), rows: src.rows });
  const L = attachFormulas(m, src, { calc: defs, layerRef: ref, H });
  const ib = m.colIndex('calc:I'), fx = m.colIndex('fx:1'), desc = m.colIndex('desc');
  assert.ok(ib >= 0 && fx >= 0 && desc >= 0);
  for (let vr = 0; vr < 4; vr++) assert.ok(Math.abs(m.value(vr, fx) - m.value(vr, ib) * 1.25) < 1e-9);
  const r = m.applyBatch([{ vr: 0, c: desc, text: '="Klima Ib="&YUVARLA([TP-1/3.Ib];1)&" A"' }]);
  assert.deepEqual(r.errors, []);
  assert.equal(m.value(0, desc), `Klima Ib=${String(Math.round(m.value(2, ib) * 10) / 10).replace('.', ',')} A`);
  persistFormulas(src, L, H);
  assert.equal(st.formulas.circuits['0|0'].desc, '="Klima Ib="&YUVARLA([TP-1/3.Ib];1)&" A"');
  assert.ok(H.saves >= 2);
  // dışa aktarma: hesap sütunu ve hücre formülü XLSX'e formül olarak
  const { src: xsrc, formula } = exportView(src, L);
  const prof = { id: 'p', name: 'p', source: 'circuits', sheet: 'Devreler', columns: null };
  const bytes = exportWorkbook(xsrc, prof, { value: (row, col) => m.rowValue(row, col), formula });
  const xml = sheetXml(bytes);
  assert.match(xml, /<f>[A-Z]+2\*1\.25<\/f>/, 'hesap sütunu formülü');
  assert.match(xml, /<f>&quot;Klima Ib=&quot;&amp;ROUND\([A-Z]+4,1\)&amp;&quot; A&quot;<\/f>/, 'özellik başvurusu A1 olur');
  const csv = exportCsv(xsrc, prof, { value: (row, col) => m.rowValue(row, col), formula });
  assert.ok(!/\[object Object\]/.test(csv) && csv.includes('Klima Ib='));
  assert.ok(!/\[object Object\]/.test(exportTsv(xsrc, prof, { formula })));
  assert.equal(removeCalcColumn(src, 'fx:1', H), true);
  assert.equal(calcDefs(src).length, 0);
  delete st.formulas.circuits;
});

test('FORMUL komutu, işlev kataloğu ve eklenti işlevleri (registerFormulaFunction)', () => {
  for (const c of ['FORMULA', 'FORMUL', 'FORMULHESAP']) assert.equal(registry.commands[c], 'formulaCalc');
  assert.equal(typeof registry.actions.formulaCalc, 'function');
  assert.ok(registry.menu.some((m) => m.kbd === 'FORMUL'));
  assert.deepEqual(calcFormula('=YUVARLA(230*16*0,8/1000;2)'), { ok: true, value: 2.94, text: '2,94' });
  assert.equal(calcFormula('=1/0').text, '#SAYI/0!');
  assert.equal(calcFormula('=1+').ok, false);
  assert.equal(calcFormula('').ok, false);
  assert.equal(displayValue(true), 'DOĞRU');
  assert.equal(displayValue(ERR.CYCLE, 'en'), '#CYCLE!');
  // VC.ADET: blok yerleşimi sayısı
  const doc = new CadDocument();
  doc.addEntities('x', [
    { type: 'INSERT', layer: 'PRIZ', name: 'PRIZ-2', insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 1, yScale: 1, rotation: 0 },
    { type: 'INSERT', layer: 'PRIZ', name: 'PRIZ-1', insertionPoint: { x: 1, y: 0, z: 0 }, xScale: 1, yScale: 1, rotation: 0 },
    { type: 'INSERT', layer: 'AYD', name: 'LAMBA', insertionPoint: { x: 2, y: 0, z: 0 }, xScale: 1, yScale: 1, rotation: 0 },
  ]);
  const H = { doc };
  assert.equal(calcFormula('=VC.ADET("PRIZ*")', { H }).value, 2);
  assert.equal(calcFormula('=VC.QTY("*";"AYD")', { H }).value, 1);
  assert.equal(calcFormula('=VC.PARAMETRE("yok")', { H }).value.code, '#NAME?');
  // eklenti işlevi
  const off = registerFormulaFunction({ en: 'VC.TEST3', tr: 'VC.ÜÇKAT', min: 1, max: 1, help: 'test', fn: ([x], ctx) => ctx.scalar(x) * 3 });
  assert.equal(calcFormula('=VC.ÜÇKAT(2)+VC.TEST3(1)').value, 9);
  assert.ok(formulaFunctionDefs().some((d) => d.en === 'VC.TEST3'));
  assert.ok(searchFunctions('üçkat').some((d) => d.en === 'VC.TEST3' && d.vc));
  off();
  assert.equal(calcFormula('=VC.TEST3(2)').value.code, '#NAME?');
  assert.throws(() => registerFormulaFunction({ en: 'X' }), /gerekli/);
  const cat = functionCatalog();
  assert.ok(cat.length >= 120);
  assert.ok(searchFunctions('duseyara').some((d) => d.en === 'VLOOKUP'));
  assert.ok(searchFunctions('VLOOKUP').some((d) => d.tr === 'DÜŞEYARA'));
});

// LibreOffice (soffice) kuruluysa: vektör formülleri önbelleksiz XLSX'e yazılır, LibreOffice yeniden hesaplayıp CSV'ye
// dönüştürür; sonuçlar motorla karşılaştırılır. Kurulu değilse atlanır (Excel denetimi: tools/formula-excel-check.ps1).
const SOFFICE = findSoffice();
// LibreOffice'in Excel'den bilerek ayrıldığı yerler (motor Excel'e uyar; vektörlerin beklenen değerleri Excel'indir). Yalnız bu
// formüllerde ve yalnız bu sonuç kabul edilir; başka bir değer yine hatadır. HATA: hata kodu (metni sürüme göre değişir).
const HATA = /^(#|Err:|Hata:)/;
const LO_FARKI = new Map([
  // hücredeki DOĞRU / YANLIŞ LibreOffice'te 1 / 0 sayısıdır: aralık toplamına, en küçüğe ve sayıma girer
  ['=SUM(A1:A8)', 151], ['=TOPLA(A:A)', 151], ['=MİN(A1:A8)', 1], ['=BAĞ_DEĞ_SAY(A1:A8)', 6],
  ['="a"<DOĞRU', false], // aynı nedenle mantıksal değer metinden küçüktür
  ['=TOPLA("3";DOĞRU;2)', HATA], ['=MIN(5;"3";DOĞRU)', HATA], // doğrudan yazılan metin sayıya çevrilmez
  ['=FIND("";"abc")', HATA], // boş metin aranmaz
  ['=SAYIYAÇEVİR("12,5")', HATA], // ayraç verilmedi: yerel ayarın ayracı geçerlidir (burada nokta)
]);
test('LibreOffice yeniden hesabı motorla aynı sonucu verir', { skip: !SOFFICE && 'LibreOffice (soffice) bulunamadı' }, () => {
  const dir = tmpDir('vc-formula-');
  try {
    const rows = [];
    const list = VECTORS.filter(([f]) => !/METNEÇEVİR|TEXT\(|SAYIDÜZENLE|FIXED|&/.test(f)); // yerel ayara bağlı metin biçimleri hariç
    for (let i = 0; i < Math.max(list.length, SHEET.length); i++) {
      const row = [];
      for (let c = 0; c < FCOL; c++) row.push(SHEET[i]?.[c] ?? null);
      if (i < list.length) row.push({ f: toText(parse(list[i][0]), { xlsx: true }), v: null });
      rows.push(row);
    }
    const x = join(dir, 'v.xlsx');
    writeFileSync(x, writeXlsx([{ name: 'V', rows, header: 0 }]));
    // Kendi profili ve ondalık noktalı (C) yerel ayar: Türkçe sistemde CSV'ye "0,5" yazılır; açık duran LibreOffice de profili kilitler
    execFileSync(SOFFICE, [`-env:UserInstallation=${pathToFileURL(join(dir, 'profil')).href}`, '--headless', '--convert-to', 'csv:Text - txt - csv (StarCalc):44,34,76', '--outdir', dir, x], { timeout: 120000, env: { ...process.env, LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8', LANGUAGE: '' } });
    const lines = readFileSync(join(dir, 'v.csv'), 'utf8').split(/\r?\n/);
    const bad = [];
    list.forEach(([f, exp], i) => {
      const cell = (lines[i] || '').split(',').slice(FCOL).join(',').replace(/^"|"$/g, '');
      const want = typeof exp === 'object' && exp ? null : exp;
      if (want == null) return; // hata kodlarının CSV metni sürüme göre değişir
      const num = /^-?[\d.]+%$/.test(cell) ? parseFloat(cell) / 100 : cell === '' ? NaN : Number(cell); // "=-3%" hücresi yüzde biçimini alır: "-3.00%"
      const is = (w) => (w instanceof RegExp ? w.test(cell) : typeof w === 'number' ? Math.abs(num - w) <= 1e-9 * Math.max(1, Math.abs(w)) : typeof w === 'boolean' ? /^(TRUE|FALSE|DOĞRU|YANLIŞ)$/i.test(cell) && /^(TRUE|DOĞRU)$/i.test(cell) === w : cell === w);
      if (!is(want) && !(LO_FARKI.has(f) && is(LO_FARKI.get(f)))) bad.push(`${f} → ${cell} (beklenen ${JSON.stringify(want)})`);
    });
    assert.deepEqual(bad, []);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
