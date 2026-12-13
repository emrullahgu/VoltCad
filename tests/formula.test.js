// Formül motoru (src/formula/*): sözcük çözümleyici, Pratt ayrıştırıcı, değerlendirici, işlev vektörleri (Excel
// sonuçları), bağımlılık grafiği, döngü tespiti ve 10⁴ hücrelik zincir başarımı.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tokenize, FormulaSyntaxError, colIndex, colLetters, errorCode, foldName } from '../src/formula/lexer.js';
import { parse, toText, shiftAst, walk, MAX_DEPTH } from '../src/formula/parser.js';
import { evaluate } from '../src/formula/eval.js';
import { FormulaEngine, evaluateFormula, cellKey, keyCell } from '../src/formula/deps.js';
import { lookupFunction, listFunctions, registerFunction, compileCriterion, formatNumber } from '../src/formula/functions.js';
import { ERR, isErr, errText, textToNumber, numToText, roundHalfAway, compareValues } from '../src/formula/values.js';
import { VECTORS } from './formula-vectors.js';
import { evalOnSheet, plain } from './formula-fixture.js';
import { budget } from './_env.js';

const near = (a, b) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= 1e-12 * Math.max(1, Math.abs(b));

test('işlev vektörleri: en az 200 formül Excel sonucuyla aynı', () => {
  assert.ok(VECTORS.length >= 200, `vektör sayısı ${VECTORS.length}`);
  const bad = [];
  VECTORS.forEach(([f, exp], i) => {
    let got;
    try { got = plain(evalOnSheet(f, i)); } catch (err) { got = `istisna: ${err.message}`; }
    if (JSON.stringify(got) !== JSON.stringify(exp) && !near(got, exp)) bad.push(`${i + 1}: ${f} → ${JSON.stringify(got)} (Excel: ${JSON.stringify(exp)})`);
  });
  assert.deepEqual(bad, []);
  // vektörler tüm yerleşik işlevleri kapsar
  const used = new Set();
  for (const [f] of VECTORS) walk(parse(f), (n) => { if (n.t === 'fn') used.add(n.name); });
  const missing = listFunctions().filter((d) => !used.has(d.en)).map((d) => d.en);
  assert.deepEqual(missing, [], 'her yerleşik işlevin en az bir vektörü var');
});

test('Türkçe ve İngilizce işlev adları, ASCII yazım; işlev tablosu', () => {
  for (const [a, b] of [['TOPLA', 'SUM'], ['EĞER', 'IF'], ['EGER', 'IF'], ['DÜŞEYARA', 'VLOOKUP'], ['DUSEYARA', 'VLOOKUP'], ['YUVARLA', 'ROUND'],
    ['eğerhata', 'IFERROR'], ['ÇOKETOPLA', 'SUMIFS'], ['COKETOPLA', 'SUMIFS'], ['İNDİS', 'INDEX'], ['INDIS', 'INDEX'], ['KAÇINCI', 'MATCH'], ['_xlfn.IFNA', 'IFNA']]) {
    assert.equal(lookupFunction(a)?.en, b, a);
  }
  assert.equal(lookupFunction('YOKBÖYLE'), null);
  const all = listFunctions();
  assert.ok(all.length >= 120, `${all.length} işlev`);
  for (const d of all) { assert.ok(d.en && d.tr, d.en); assert.equal(lookupFunction(d.tr), d); }
  assert.equal(foldName('düşeyara'), 'DUSEYARA');
});

test('sözcük çözümleyici: ondalık virgül, ayırıcılar, başvurular, hata değişmezleri', () => {
  const t = tokenize('=TOPLA(A1:$B$2;3,5;"a""b")+[Devre.Ib]*1,25%');
  assert.deepEqual(t.map((x) => x.type), ['name', 'lp', 'ref', 'op', 'ref', 'sep', 'num', 'sep', 'str', 'rp', 'op', 'prop', 'op', 'num', 'op', 'eof']);
  assert.equal(t[6].value, 3.5);
  assert.equal(t[8].value, 'a"b');
  assert.equal(t[11].value, 'Devre.Ib');
  assert.deepEqual([t[4].ac, t[4].ar, t[4].c, t[4].r], [true, true, 1, 1]);
  // İngilizce yerel ayar: ',' ayırıcı, '.' ondalık
  const e = tokenize('=SUM(1.5,2)', { locale: 'en' });
  assert.deepEqual(e.map((x) => x.type), ['name', 'lp', 'num', 'sep', 'num', 'rp', 'eof']);
  // Türkçede '.' ondalık da kabul edilir; ',' ayırıcı değildir
  assert.equal(evaluateFormula('=2.5*2'), 5);
  assert.throws(() => parse('=TOPLA(1,2,3)'), FormulaSyntaxError);
  assert.equal(evaluateFormula('=TOPLA(1;2,5)'), 3.5);
  assert.equal(evaluateFormula('=SUM(1,2.5)', { locale: 'en' }), 3.5);
  // LOG10( işlevdir, başvuru değil; A1B ad değil başvuru da değil
  assert.equal(tokenize('=LOG10(100)')[0].type, 'name');
  assert.equal(tokenize("='Pano 1'!B3")[0].sheet, 'Pano 1');
  assert.equal(tokenize('=A:C')[0].type, 'colrange');
  assert.equal(errorCode('#SAYI/0!'), '#DIV/0!');
  assert.equal(errorCode('#DÖNGÜ!'), '#CYCLE!');
  assert.equal(errorCode('#dongu!'), '#CYCLE!');
  assert.equal(colIndex('XFD'), 16383);
  assert.equal(colIndex('XFE'), -1);
  assert.equal(colLetters(27), 'AB');
  for (const bad of ['="abc', '=#XYZ', '=1+{1;2}', '=A1 @', "='x'A1", '=[abc', '=[]']) assert.throws(() => tokenize(bad), FormulaSyntaxError, bad);
});

test('ayrıştırıcı: öncelik, birleşim, hatalar, derinlik sınırı', () => {
  const ev = (f) => evaluateFormula(f);
  assert.equal(ev('=2+3*4^2'), 50);
  assert.equal(ev('=-2^2'), 4, 'tekli eksi üsten önce bağlanır (Excel)');
  assert.equal(ev('=2^3^2'), 64, 'üs soldan birleşimli (Excel)');
  assert.equal(ev('=1+2&3'), '33');
  assert.equal(ev('=1+1=2'), true);
  assert.equal(ev('=200*10%%'), 0.2);
  assert.equal(ev('=((((1))))'), 1);
  for (const [f, re] of [['=', /eksik/], ['=1+', /eksik/], ['=(1', /\)/], ['=1)', /Fazladan/], ['=TOPLA(1;', /eksik/], ['=YUVARLA(1)', /en az 2/], ['=PI(1)', /en çok 0/],
    ['=1;2', /ayırıcı/], ['=A1:5', /iki hücre/], ['=*3', /Beklenmeyen/]]) {
    assert.throws(() => parse(f), (err) => err instanceof FormulaSyntaxError && re.test(err.message), f);
  }
  const deep = '=' + '('.repeat(MAX_DEPTH + 5) + '1' + ')'.repeat(MAX_DEPTH + 5);
  assert.throws(() => parse(deep), /derin/);
  assert.throws(() => parse('=' + '1+'.repeat(5000) + '1'), /uzun/);
  // bilinmeyen işlev ayrıştırılır, hesapta #AD?
  assert.equal(evaluateFormula('=YOKBÖYLE(1)').code, '#NAME?');
  assert.equal(evaluateFormula('=adsız').code, '#NAME?');
});

test('yazıcı: Türkçe ↔ İngilizce ↔ XLSX dosya biçimi, gidiş-dönüş', () => {
  const src = '=EĞER(TOPLA($A$1:A3;1,5)>2;YUVARLA([Devre.Ib]*1,25;1);ÇAPRAZARA("x";B:B;C:C;"-"))';
  const ast = parse(src);
  assert.equal(toText(ast, { locale: 'tr', names: 'tr' }), 'EĞER(TOPLA($A$1:A3;1,5)>2;YUVARLA([Devre.Ib]*1,25;1);ÇAPRAZARA("x";B:B;C:C;"-"))');
  assert.equal(toText(ast, { locale: 'en', names: 'en' }), 'IF(SUM($A$1:A3,1.5)>2,ROUND([Devre.Ib]*1.25,1),XLOOKUP("x",B:B,C:C,"-"))');
  assert.equal(toText(ast, { xlsx: true, prop: () => 'D7' }), 'IF(SUM($A$1:A3,1.5)>2,ROUND(D7*1.25,1),_xlfn.XLOOKUP("x",B:B,C:C,"-"))');
  // gidiş-dönüş: yazılan metin yeniden ayrıştırılınca aynı değeri verir
  for (const [f] of VECTORS.slice(0, 120)) {
    const a = parse(f);
    const en = toText(a, { locale: 'en', names: 'en' });
    const tr = toText(a, { locale: 'tr', names: 'tr' });
    assert.deepEqual(plain(evaluate(parse(en, { locale: 'en' }), ctx0())), plain(evaluate(a, ctx0())), en);
    assert.deepEqual(plain(evaluate(parse(tr), ctx0())), plain(evaluate(a, ctx0())), tr);
  }
  assert.equal(toText(parse('=1E+21*2')), '1E+21*2');
  assert.equal(toText(parse('=2,5E-7'), { locale: 'tr' }), '2,5E-7');
  assert.equal(toText(parse('=DOĞRU'), { names: 'tr' }), 'DOĞRU');
  assert.equal(toText(parse("='Pano 1'!A1+Veri!B2")), "'Pano 1'!A1+Veri!B2");
});
function ctx0() { return { locale: 'tr', pos: { sheet: 0, r: 0, c: 9 }, getCell: () => 1, bounds: () => ({ rows: 20, cols: 10 }), sheetIndex: (n) => (n == null ? 0 : -1) }; }

test('göreli başvuru kaydırma (kopyalama / aşağı doldurma)', () => {
  const a = parse('=A2*$B$1+TOPLA(C$2:C5)+[Ib]');
  assert.equal(toText(shiftAst(a, 3, 1)), 'B5*$B$1+TOPLA(D$2:D8)+[Ib]');
  assert.equal(toText(shiftAst(parse('=A1+B:B'), -1, 1)), '#REF!+C:C');
});

test('değerler: metin ↔ sayı, yuvarlama, karşılaştırma, gösterim', () => {
  assert.equal(textToNumber('1.234,5'), 1234.5);
  assert.equal(textToNumber(' 12,5 '), 12.5);
  assert.equal(textToNumber('50%'), 0.5);
  assert.equal(textToNumber('1,234.5'), 1234.5);
  assert.equal(textToNumber('abc'), null);
  assert.equal(numToText(1234.5), '1234,5');
  assert.equal(numToText(1234.5, 'en'), '1234.5');
  assert.equal(numToText(0.1 + 0.2), '0,3');
  assert.equal(numToText(1e20), '1E+20');
  assert.equal(roundHalfAway(2.675, 2), 2.68);
  assert.equal(roundHalfAway(-0.5, 0), -1);
  assert.equal(compareValues('ı', 'I'), 0, 'Türkçe büyük harf: ı → I');
  assert.equal(compareValues('i', 'İ'), 0);
  assert.equal(compareValues(null, 0), 0);
  assert.equal(compareValues(5, 'a'), -1);
  assert.equal(errText(ERR.CYCLE), '#DÖNGÜ!');
  assert.equal(errText(ERR.DIV0), '#SAYI/0!');
  assert.equal(errText(ERR.DIV0, 'en'), '#DIV/0!');
  assert.equal(formatNumber(1234.5, '#,##0.00', 'en'), '1,234.50');
  assert.equal(formatNumber(0.1234, '0,0%', 'tr'), '12,3%');
  const f = compileCriterion('>=2');
  assert.deepEqual([1, 2, 3, 'x', null].map(f), [false, true, true, false, false]);
});

test('özellik başvurusu ([Devre.Ib]) ev sahibi çözücüyle', () => {
  const cells = { '0,1,2': 16 };
  const resolveProp = (path) => (path === 'Devre.Ib' ? { sheet: 0, r: 1, c: 2 } : path === 'Un' ? { value: 400 } : ERR.NAME);
  const opt = { getCell: (s, r, c) => cells[`${s},${r},${c}`] ?? null, resolveProp };
  assert.equal(evaluateFormula('=[Devre.Ib]*1,25', opt), 20);
  assert.equal(evaluateFormula('=[Un]/KAREKÖK(3)', opt), 400 / Math.sqrt(3));
  assert.equal(evaluateFormula('=[Yok]+1', opt).code, '#NAME?');
  assert.equal(evaluateFormula('=[Devre.Ib]').code, '#NAME?', 'çözücü yoksa #AD?');
});

test('ek işlev tablosu (VoltCAD / eklenti işlevleri) yerleşikleri değiştirmez', () => {
  const extra = new Map();
  registerFunction({ en: 'VC.KARE', tr: 'VC.KARESİ', min: 1, max: 1, fn: ([x]) => x * x }, extra);
  assert.equal(evaluateFormula('=VC.KARESİ(4)+1', { functions: extra }), 17);
  assert.equal(evaluateFormula('=VC.KARE(4)').code, '#NAME?', 'tablo verilmezse bilinmez');
  assert.equal(lookupFunction('VC.KARE'), null);
});

test('motor: bağımlılık, aralık, kaldırma, toplu kurma', () => {
  const vals = new Map();
  const changed = [];
  const e = new FormulaEngine({ getValue: (s, r, c) => vals.get(cellKey(s, r, c)) ?? null, onValue: (k, v, cell) => changed.push([cell.r, cell.c, v]) });
  vals.set(cellKey(0, 0, 0), 2);
  vals.set(cellKey(0, 1, 0), 3);
  assert.equal(e.setFormula({ r: 0, c: 1 }, '=A1*10').ok, true);
  e.setFormula({ r: 1, c: 1 }, '=TOPLA(A1:A5)+B1');
  e.setFormula({ r: 2, c: 1 }, '=B2/2');
  assert.equal(e.value({ r: 2, c: 1 }), 12.5);
  vals.set(cellKey(0, 3, 0), 5); // aralık içine yeni değer
  changed.length = 0;
  const ch = e.touch([{ r: 3, c: 0 }]);
  assert.equal(e.value({ r: 1, c: 1 }), 30);
  assert.equal(e.value({ r: 2, c: 1 }), 15);
  assert.equal(ch.size, 2);
  assert.deepEqual(changed.map((x) => x.slice(0, 2)), [[1, 1], [2, 1]], 'öncül önce, yalnız değişenler bildirilir');
  // değişmeyen değer bildirimi yok
  changed.length = 0;
  e.touch([{ r: 9, c: 0 }]);
  assert.equal(changed.length, 0);
  // kaldırma: bağımlılar ev sahibinin değerine döner
  vals.set(cellKey(0, 0, 1), 7);
  e.removeFormula({ r: 0, c: 1 });
  assert.equal(e.value({ r: 1, c: 1 }), 17);
  assert.equal(e.has({ r: 0, c: 1 }), false);
  // sözdizimi hatası yazılmaz
  const r = e.setFormula({ r: 5, c: 5 }, '=1+');
  assert.equal(r.ok, false);
  assert.ok(r.error);
  assert.equal(e.has({ r: 5, c: 5 }), false);
  // toplu kurma: ters sırada kurulan zincir doğru hesaplanır
  const e2 = new FormulaEngine({ getValue: () => 1 });
  e2.batch(() => { for (let i = 50; i >= 1; i--) e2.setFormula({ r: i, c: 0 }, `=A${i}+1`); });
  assert.equal(e2.value({ r: 50, c: 0 }), 51);
  assert.deepEqual(keyCell(cellKey(2, 300, 17)), { sheet: 2, r: 300, c: 17 });
});

test('döngü tespiti: #DÖNGÜ! hücreleri ve bağımlılarına yayılım; döngü kırılınca düzelir', () => {
  const e = new FormulaEngine({ getValue: () => null });
  e.setFormula({ r: 0, c: 0 }, '=B1+1');
  e.setFormula({ r: 0, c: 1 }, '=C1+1');
  e.setFormula({ r: 0, c: 3 }, '=A1*2'); // döngüye bağlı (döngüde değil)
  assert.equal(e.value({ r: 0, c: 0 }), 2);
  e.setFormula({ r: 0, c: 2 }, '=A1+1'); // A1 → B1 → C1 → A1
  for (const c of [0, 1, 2]) assert.equal(e.value({ r: 0, c }), ERR.CYCLE, `sütun ${c}`);
  assert.equal(e.value({ r: 0, c: 3 }).code, '#CYCLE!', 'hata bağımlıya yayılır');
  assert.equal(errText(e.value({ r: 0, c: 0 })), '#DÖNGÜ!');
  assert.equal(e.cycles().length, 4);
  // kendine başvuru
  e.setFormula({ r: 5, c: 5 }, '=F6+1');
  assert.equal(e.value({ r: 5, c: 5 }), ERR.CYCLE);
  // aralık üzerinden döngü
  e.setFormula({ r: 9, c: 0 }, '=TOPLA(A1:A20)');
  assert.equal(e.value({ r: 9, c: 0 }), ERR.CYCLE);
  // kır
  e.setFormula({ r: 0, c: 2 }, '=5');
  assert.equal(e.value({ r: 0, c: 0 }), 7);
  assert.equal(e.value({ r: 0, c: 3 }), 14);
  e.removeFormula({ r: 5, c: 5 });
  assert.equal(e.cycles().length, 1, 'yalnız A10 kalır (kendi aralığında)');
  // EĞER içinde de döngü yapısaldır (Excel gibi)
  const e2 = new FormulaEngine();
  e2.setFormula({ r: 0, c: 0 }, '=EĞER(YANLIŞ;A2;1)');
  e2.setFormula({ r: 1, c: 0 }, '=A1');
  assert.equal(e2.value({ r: 0, c: 0 }), ERR.CYCLE);
});

test('başarım: 10⁴ hücrelik zincirde tek girdi değişikliği < 50 ms', () => {
  const vals = new Map([[0, 1]]);
  const e = new FormulaEngine({ getValue: (s, r, c) => (r === 0 && c === 0 ? vals.get(0) : null) });
  const N = 10000;
  const t0 = performance.now();
  e.batch(() => { for (let i = 1; i < N; i++) e.setFormula({ r: i, c: 0 }, `=A${i}+1`); });
  const build = performance.now() - t0;
  assert.equal(e.value({ r: N - 1, c: 0 }), N);
  const times = [];
  for (let k = 2; k <= 6; k++) {
    vals.set(0, k);
    const t = performance.now();
    const ch = e.touch([{ r: 0, c: 0 }]);
    times.push(performance.now() - t);
    assert.equal(ch.size, N - 1);
    assert.equal(e.value({ r: N - 1, c: 0 }), N - 1 + k);
  }
  times.sort((a, b) => a - b);
  const med = times[2];
  assert.ok(med < budget(50), `ortanca yeniden hesap ${med.toFixed(1)} ms (kurulum ${build.toFixed(0)} ms)`);
  // zincir ortasındaki değişiklik yalnız aşağı akışı hesaplar
  e.setFormula({ r: 9000, c: 0 }, '=A9000+2');
  assert.equal(e.stats.lastCount, 1000);
  assert.equal(e.value({ r: N - 1, c: 0 }), N - 1 + 6 + 1);
  // geniş yelpaze: 10⁴ hücre tek aralığa bağlı
  const e2 = new FormulaEngine({ getValue: (s, r, c) => (c === 0 ? r : null) });
  e2.batch(() => { for (let i = 0; i < N; i++) e2.setFormula({ r: i, c: 1 }, `=A${i + 1}*2+TOPLA($A$1:$A$10)`); });
  const t = performance.now();
  e2.touch([{ r: 3, c: 0 }]);
  assert.ok(performance.now() - t < budget(200), 'yelpaze');
  assert.equal(e2.value({ r: 5, c: 1 }), 10 + 45);
});

test('güvenlik: eval / Function yok, prototip adları işlev değil', () => {
  for (const f of ['=constructor(1)', '=__proto__(1)', '=toString()', '=hasOwnProperty("a")']) {
    const v = evaluateFormula(f);
    assert.ok(isErr(v) && v.code === '#NAME?', f);
  }
  assert.throws(() => parse('=alert`1`'), FormulaSyntaxError);
});
