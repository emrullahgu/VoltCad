// Ü3.7 Yazı: MTEXT biçim kodları (src/text/mtext.js) ve TEXT kodları (src/text/textcodes.js)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseMText, cellsPlain, serializeMText, editMTextPlain, applyFormat, stackRange, unstackAt, formatAt, mtextPlain,
  plainDiff, spliceCells, hasFormatting, plainToMText, mtextStats,
} from '../src/text/mtext.js';
import { parseText, serializeText, editTextPlain, textPlain } from '../src/text/textcodes.js';
import { cleanMText } from '../src/geometry.js';

const SAMPLES = [
  '{\\fArial|b1|i0|c162|p34;KALIN} normal\\P{\\C1;kırmızı} \\S1/2; son',
  '\\pxqc;Başlık\\P\\H2.5x;büyük{\\L alt}çizgi',
  'a\\\\b\\{c\\}',
  '%%c20 %%d %<\\AcVar Date \\f "%tc1">% x',
  '\\A1;{\\H0.7x;\\S+0.1^-0.2;}',
  'sütun 1\\Nsütun 2\\Psatır',
  '{\\c16711680;\\Q15;\\W0.8;\\T1.2;eğik} \\Ksilik\\k \\Oüst\\o \\U+00D8 \\~x',
  'ham \\M+C8140 kod',
];

test('MTEXT: ayrıştır → yaz → ayrıştır aynı düz metni ve biçimi verir', () => {
  for (const s of SAMPLES) {
    const p = parseMText(s);
    const back = serializeMText(p.cells, p.pp0);
    const p2 = parseMText(back);
    assert.equal(cellsPlain(p2.cells), cellsPlain(p.cells), s);
    assert.equal(p2.pp0, p.pp0);
    assert.deepEqual(p2.cells.map((c) => [c.ch, c.f && JSON.stringify(Object.entries(c.f).sort()), c.stack && JSON.stringify(c.stack), c.pp || '']),
      p.cells.map((c) => [c.ch, c.f && JSON.stringify(Object.entries(c.f).sort()), c.stack && JSON.stringify(c.stack), c.pp || '']), s);
  }
});

test('MTEXT: düz metin geometry.cleanMText ile uyumlu (yaygın kodlar; kaçışlı { } burada doğru açılır)', () => {
  for (const s of ['{\\fArial|b1;KALIN} normal\\P{\\C1;kırmızı}', '\\H2.5x;büyük{\\L alt}', '%%c20 %%d']) {
    assert.equal(mtextPlain(s), cleanMText(s));
  }
});

test('biçim kaybı hatası: düz metin düzenlemesi biçimi korur', () => {
  const s = '{\\fArial|b1;KALIN} normal\\P{\\C1;kırmızı} son';
  // değişiklik yok → bayt bayt aynı
  assert.equal(editMTextPlain(s, 'KALIN normal\nkırmızı son'), s);
  // biçimli kelimenin sonuna yazı: aynı biçimi alır
  assert.equal(editMTextPlain(s, 'KALINX normal\nkırmızı son'), '{\\fArial|b1;KALINX} normal\\P{\\C1;kırmızı} son');
  // biçimli kelimenin içinden silme
  assert.equal(editMTextPlain(s, 'KAL normal\nkırmızı son'), '{\\fArial|b1;KAL} normal\\P{\\C1;kırmızı} son');
  // biçimsiz kısma ekleme: diğer biçimler yerinde
  const out = editMTextPlain(s, 'KALIN normal metin\nkırmızı son');
  assert.match(out, /\{\\fArial\|b1;KALIN\}/);
  assert.match(out, /\{\\C1;kırmızı\}/);
  assert.equal(mtextPlain(out), 'KALIN normal metin\nkırmızı son');
  // paragraf ekleme
  assert.equal(mtextPlain(editMTextPlain(s, 'KALIN normal\nyeni\nkırmızı son')), 'KALIN normal\nyeni\nkırmızı son');
});

test('paragraf kodları (\\p) ve yığınlar düzenlemede korunur', () => {
  const s = '\\pxqc;Başlık\\P\\pxql;{\\H0.7x;\\S1/2;} adet';
  const out = editMTextPlain(s, 'Başlık!\n1/2 adet');
  assert.ok(out.startsWith('\\pxqc;Başlık!'));
  assert.match(out, /\\P\\pxql;/);
  assert.match(out, /\\S1\/2;/);
  // yığının içine yazmak onu düz metne açar (veri kaybı yok)
  const out2 = editMTextPlain('x \\S1/2; y', 'x 13/2 y');
  assert.equal(mtextPlain(out2), 'x 13/2 y');
  // yığının hemen arkasına yazmak yığını korur
  assert.equal(editMTextPlain('x \\S1/2; y', 'x 1/2! y'), 'x \\S1/2;! y');
  assert.doesNotMatch(out2, /\\S/);
});

test('plainDiff ve spliceCells: ortak önek/sonek; aralık değiştirme', () => {
  assert.deepEqual(plainDiff('abcdef', 'abXYef'), { start: 2, endOld: 4, endNew: 4, text: 'XY' });
  assert.deepEqual(plainDiff('aaa', 'aaaa'), { start: 3, endOld: 3, endNew: 4, text: 'a' });
  const c = parseMText('{\\C1;red} plain').cells;
  const r = spliceCells(c, 0, 3, 'kırmızı', { inherit: 'first' });
  assert.equal(serializeMText(r), '{\\C1;kırmızı} plain');
});

test('applyFormat, formatAt, yığınlama ve yığın açma', () => {
  const c = parseMText('hello world').cells;
  const f = applyFormat(c, 6, 11, { C: '1', L: true, H: '2' });
  assert.equal(serializeMText(f), 'hello {\\H2;\\C1;\\Lworld}');
  assert.deepEqual(formatAt(f, 7), { C: '1', L: true, H: '2' });
  const g = applyFormat(f, 6, 11, { L: false });
  assert.equal(serializeMText(g), 'hello {\\H2;\\C1;world}');
  const s = stackRange(parseMText('a 1/2 b').cells, 2, 5);
  assert.equal(serializeMText(s), 'a \\S1/2; b');
  assert.equal(serializeMText(stackRange(parseMText('a 1/2 b').cells, 2, 5, '#')), 'a \\S1#2; b');
  assert.equal(stackRange(parseMText('abc').cells, 0, 3), null);
  assert.equal(serializeMText(unstackAt(s, 3)), 'a 1/2 b');
});

test('yardımcılar: hasFormatting, plainToMText, mtextStats', () => {
  assert.equal(hasFormatting('düz\\Pmetin'), false);
  assert.equal(hasFormatting('{\\C1;x}'), true);
  assert.equal(hasFormatting('a\\\\b'), false);
  assert.equal(plainToMText('a{b}\nc\\d'), 'a\\{b\\}\\Pc\\\\d');
  assert.equal(mtextPlain(plainToMText('a{b}\nc\\d')), 'a{b}\nc\\d');
  assert.deepEqual(mtextStats('a\\Pb\\Nc \\S1/2; {\\C1;x}'), { paras: 2, cols: 2, stacks: 1, formatted: 1 });
});

test('TEXT kodları: %%u, özel karakterler korunur', () => {
  assert.equal(textPlain('%%uALTI%%u %%c20 %%d %%p1 %%%'), 'ALTI Ø20 ° ±1 %');
  assert.equal(serializeText(parseText('%%uALTI%%u %%c20')), '%%uALTI%%u %%c20');
  assert.equal(editTextPlain('%%uALTI%%u %%c20', 'ALTIN Ø20'), '%%uALTIN%%u %%c20');
  assert.equal(editTextPlain('%%uALTI%%u %%c20', 'ALTI Ø25'), '%%uALTI%%u %%c25');
  assert.equal(editTextPlain('a\\Pb', 'a\\Pb'), 'a\\Pb'); // TEXT'te ters eğik çizgi düz karakter
  assert.equal(editTextPlain('x', 'satır1\nsatır2'), 'satır1 satır2');
});

const { MTextBuffer } = await import('../src/text/buffer.js');
const { layoutMText } = await import('../src/text/mtextlayout.js');
const colors = (s) => layoutMText({ text: s }, { measure: (x, h) => x.length * h, baseH: 1 }).glyphs.map((g) => [g.str, g.color, g.h]);

test('çakışan kodlar: son yazılan geçerli (\\C ↔ \\c, \\f ↔ \\F), çizimde ve düzenlemede', () => {
  assert.deepEqual(colors('\\c255;red\\C3;green').map((x) => x.slice(0, 2)), [['red', '#ff0000'], ['green', '#00ff00']]);
  assert.deepEqual(colors('\\C3;green\\c255;red').map((x) => x.slice(0, 2)), [['green', '#00ff00'], ['red', '#ff0000']]);
  assert.equal(editMTextPlain('\\c255;red\\C3;green', 'red green'), '{\\c255;red }{\\C3;green}');
  assert.equal(editMTextPlain('\\C3;green\\c255;red', 'greenred!'), '{\\C3;green}{\\c255;red!}');
  assert.equal(editMTextPlain('\\Ftxt;a\\fArial;b', 'abc'), '{\\Ftxt;a}{\\fArial;bc}');
  assert.equal(editMTextPlain('\\fArial;a\\Ftxt;b', 'abc'), '{\\fArial;a}{\\Ftxt;bc}');
});

test('göreli yükseklik o anki yükseklikle çarpılır; düzenleme etkin yükseklikleri değiştirmez', () => {
  assert.equal(editMTextPlain('\\H5;abc{\\H0.5x;def}', 'abcdefg'), '{\\H5;abc}{\\H2.5;defg}');
  assert.equal(editMTextPlain('\\H0.7x;a{\\H0.5x;b}c', 'abcd'), '{\\H0.7x;a}{\\H0.35x;b}{\\H0.7x;cd}');
  for (const s of ['\\H5;abc{\\H0.5x;def}', '\\H0.7x;a{\\H0.5x;b}c', 'x\\H2x;y\\H2x;z']) {
    const hs = (q) => colors(q).flatMap(([str, , h]) => [...str].map((ch) => [ch, +h.toFixed(9)]));
    assert.deepEqual(hs(editMTextPlain(s, mtextPlain(s) + '!')).slice(0, -1), hs(s));
  }
  assert.deepEqual(colors('x\\H2x;y\\H2x;z').map((x) => x[2]), [1, 2, 4]);
});

test('paragraf silinince sonraki paragrafın sürdürdüğü hiza korunur; \\N ardındaki \\p kodu yerinde', () => {
  assert.equal(editMTextPlain('A\\P\\pxqc;B\\PC', 'AB\nC'), 'AB\\P\\pxqc;C');
  assert.equal(editMTextPlain('A\\P\\pxqc;B\\P\\pxqr;C', 'AB\nC'), 'AB\\P\\pxqr;C');
  assert.equal(editMTextPlain('\\pxqc;A\\N\\pxql;B', 'A\nB!'), '\\pxqc;A\\N\\pxql;B!');
});

test('arabellek: tek paragraf hizalama sonrakini etkilemez; varsayılana dönüş', () => {
  const b = new MTextBuffer('A\\PB\\PC');
  b.paraAlign(2, 'c');
  assert.equal(b.toMText(), 'A\\P\\pxqc;B\\P\\pxql;C');
  assert.deepEqual([0, 2, 4].map((p) => b.paraAlignAt(p)), [null, 'c', 'l']);
  const d = new MTextBuffer('\\pxqc;A\\PB\\PC');
  assert.deepEqual([0, 2, 4].map((p) => d.paraAlignAt(p)), ['c', 'c', 'c']);
  d.paraAlign(2, null);
  assert.equal(d.toMText(), '\\pxqc;A\\P\\pxql;B\\P\\pxqc;C');
  const e = new MTextBuffer('A\\PB', { attachmentPoint: 3 });
  e.paraAlign(0, 'l');
  assert.equal(e.toMText(), '\\pxql;A\\P\\pxqr;B');
});

test('arabellek: seçim yokken biçim, sonra yazılana uygulanır (Enter ile sürer, imleç taşınınca bırakılır)', () => {
  const b = new MTextBuffer('');
  b.toggleFontFlag(0, 0, 'b');
  assert.equal(b.dirty, false);
  assert.equal(b.caretFormat(0).f, 'Arial|b1|i0');
  for (const s of ['K', 'KA', 'KA\n', 'KA\nB']) b.setPlain(s);
  assert.equal(b.toMText(), '{\\fArial|b1|i0;KA}\\P{\\fArial|b1|i0;B}');
  const c = new MTextBuffer('aa');
  c.format(1, 1, { C: '1' }); // yinelenen harf: fark konumu kayar ama biçim imlece uygulanır
  c.setPlain('aaa');
  assert.equal(c.toMText(), 'a{\\C1;a}a');
  const d = new MTextBuffer('ab');
  d.format(1, 1, { C: '1' }); d.caretMoved(2); d.setPlain('abc');
  assert.equal(d.toMText(), 'abc');
  // biçimli metinde kapatma
  const e = new MTextBuffer('{\\Lab}');
  e.format(2, 2, { L: false }); e.setPlain('abc');
  assert.equal(e.toMText(), '{\\Lab}c');
});
