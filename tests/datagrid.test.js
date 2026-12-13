// VERITABLO ızgara modeli (src/ui/grid.js): değer ayrıştırma, TSV, sıralama / süzgeç, seçim, düzenleme, yapıştırma,
// aşağı doldurma, yerel geri al / yinele, 100 000 satır başarımı.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GridModel, parseNumber, parseBool, parseCell, formatCell, parseTsv, toTsv, compileFilter, compareCells, numText } from '../src/ui/grid.js';
import { budget } from './_env.js';

const COLS = [
  { key: 'id', label: 'Kimlik', type: 'text', readOnly: true },
  { key: 'ad', label: 'Ad', type: 'text' },
  { key: 'p', label: 'Güç', type: 'num', min: 0 },
  { key: 'n', label: 'Adet', type: 'int', nullable: true },
  { key: 'on', label: 'Açık', type: 'bool' },
  { key: 'faz', label: 'Faz', type: 'enum', options: ['L1', 'L2', 'L3', { value: '3F', label: 'Üç faz' }] },
];
const mk = (n = 5) => new GridModel({
  columns: COLS,
  rows: Array.from({ length: n }, (_, i) => ({ key: `k${i}`, id: `K${i}`, ad: `Devre ${i}`, p: i * 1.5, n: i, on: i % 2 === 0, faz: ['L1', 'L2', 'L3'][i % 3] })),
});

test('sayı ayrıştırma: Türkçe / İngilizce yazım, binlik ayırıcı, üstel, boş ve geçersiz', () => {
  assert.equal(parseNumber('2,5'), 2.5);
  assert.equal(parseNumber('2.5'), 2.5);
  assert.equal(parseNumber('1.234,5'), 1234.5);
  assert.equal(parseNumber('1,234.5'), 1234.5);
  assert.equal(parseNumber('1 234,5'), 1234.5);
  assert.equal(parseNumber('1.234.567'), 1234567);
  assert.equal(parseNumber('-3e-2'), -0.03);
  assert.equal(parseNumber('-,5'), -0.5);
  assert.equal(parseNumber(''), null);
  assert.ok(Number.isNaN(parseNumber('12a')));
  assert.equal(parseNumber(7), 7);
  assert.equal(numText(0.1 + 0.2), '0.3', 'kayan nokta gürültüsü atılır');
  assert.equal(numText(2.5, true), '2,5');
});

test('mantıksal ve hücre ayrıştırma; doğrulama hataları', () => {
  for (const t of ['evet', 'EVET', 'x', '1', 'TRUE', 'doğru', 'yes']) assert.equal(parseBool(t), true, t);
  for (const t of ['hayır', '0', 'FALSE', '', 'yanlış', 'no']) assert.equal(parseBool(t), false, t);
  assert.equal(parseBool('belki'), null);
  assert.deepEqual(parseCell(COLS[2], '2,5'), { ok: true, value: 2.5 });
  assert.equal(parseCell(COLS[2], '-1').ok, false, 'min');
  assert.equal(parseCell(COLS[2], '').ok, false, 'boş sayı izinsiz');
  assert.deepEqual(parseCell(COLS[3], ''), { ok: true, value: null }, 'nullable');
  assert.equal(parseCell(COLS[3], '2,5').ok, false, 'tam sayı');
  assert.deepEqual(parseCell(COLS[5], 'üç faz'), { ok: true, value: '3F' }, 'seçenek etiketiyle');
  assert.deepEqual(parseCell(COLS[5], 'l2'), { ok: true, value: 'L2' });
  assert.match(parseCell(COLS[5], 'L4').error, /geçerli değil/);
  const v = { key: 'x', type: 'text', validate: (s) => (s.length > 3 ? 'en çok 3' : null) };
  assert.match(parseCell(v, 'abcd').error, /en çok 3/);
  assert.equal(formatCell(COLS[5], '3F'), 'Üç faz');
  assert.equal(formatCell(COLS[5], '3F', { copy: true }), '3F');
  assert.equal(formatCell(COLS[4], true), 'evet');
  assert.equal(formatCell({ type: 'num', digits: 2 }, 1 / 3), '0,33');
});

test('Excel TSV: tırnak, sekme ve satır sonu içeren hücreler; sondaki satır sonu; bozuk tırnak', () => {
  assert.deepEqual(parseTsv('a\tb\r\nc\td\r\n'), [['a', 'b'], ['c', 'd']]);
  assert.deepEqual(parseTsv('a\tb\nc\td'), [['a', 'b'], ['c', 'd']]);
  assert.deepEqual(parseTsv('"çok\nsatır"\t"x""y"\r\nz\t'), [['çok\nsatır', 'x"y'], ['z', '']]);
  assert.deepEqual(parseTsv('"a\tb"\tc'), [['a\tb', 'c']]);
  assert.deepEqual(parseTsv('5" ekran\tx'), [['5" ekran', 'x']], 'tırnak ortada: düz metin');
  assert.deepEqual(parseTsv('"açık tırnak\tx'), [['"açık tırnak', 'x']], 'kapanmayan tırnak: olduğu gibi');
  assert.deepEqual(parseTsv('\t\t'), [['', '', '']]);
  assert.deepEqual(parseTsv(''), []);
  assert.deepEqual(parseTsv('tek'), [['tek']]);
  const rows = [['a', 'b\tc'], ['x"y', 'çok\nsatır'], ['', '1,5']];
  assert.deepEqual(parseTsv(toTsv(rows)), rows, 'gidiş-dönüş');
});

test('süzgeç ifadeleri ve karşılaştırma', () => {
  const f = (e, v, t = String(v ?? '')) => compileFilter(e)(v, t);
  assert.equal(f('dev', 'Devre 1'), true);
  assert.equal(f('!dev', 'Devre 1'), false);
  assert.equal(f('=devre 1', 'Devre 1'), true);
  assert.equal(f('>2', 3), true);
  assert.equal(f('>2', 2), false);
  assert.equal(f('<=2,5', 2.5), true);
  assert.equal(f('<>3', 3), false);
  assert.equal(f('d*1', 'Devre 1'), true);
  assert.equal(f('(boş)', null, ''), true);
  assert.equal(f('(dolu)', 'x'), true);
  assert.equal(compileFilter('  '), null);
  assert.ok(compareCells('Devre 2', 'Devre 10') < 0, 'doğal sıra');
  assert.ok(compareCells(null, 'a') > 0, 'boş sonda');
  assert.ok(compareCells('ı', 'i') < 0, 'Türkçe sıra: ı < i');
});

test('sıralama (çok anahtar, boşlar sonda), süzgeç, hızlı arama, yalnız değişenler', () => {
  const m = new GridModel({ columns: COLS, rows: [
    { key: 'a', ad: 'b', p: 3, faz: 'L1' }, { key: 'b', ad: 'a', p: 1, faz: 'L2' }, { key: 'c', ad: 'c', p: null, faz: 'L1' }, { key: 'd', ad: 'a', p: 2, faz: 'L1' },
  ] });
  m.setSort([{ key: 'p', dir: 'asc' }]);
  assert.deepEqual(m.view.map((i) => m.rows[i].key), ['b', 'd', 'a', 'c']);
  m.toggleSort('p'); // desc
  assert.deepEqual(m.view.map((i) => m.rows[i].key), ['a', 'd', 'b', 'c'], 'boş azalan sırada da sonda');
  m.setSort([{ key: 'ad', dir: 'asc' }, { key: 'p', dir: 'desc' }]);
  assert.deepEqual(m.view.map((i) => m.rows[i].key), ['d', 'b', 'a', 'c']);
  m.toggleSort('ad'); m.toggleSort('ad');
  assert.deepEqual(m.sort, [], 'üçüncü tıklama sıralamayı kaldırır');
  m.setFilter('faz', 'L1');
  assert.equal(m.rowCount, 3);
  m.setQuickFilter('c');
  assert.deepEqual(m.view.map((i) => m.rows[i].key), ['c']);
  m.setQuickFilter(''); m.setFilter('faz', '');
  assert.equal(m.rowCount, 4);
  m.applyBatch([{ key: 'b', colKey: 'ad', text: 'yeni' }]);
  m.setOnlyEdited(true);
  assert.deepEqual(m.view.map((i) => m.rows[i].key), ['b']);
});

test('seçim: tıklama, Shift genişletme, Ctrl ek aralık, klavye ve kenara atlama, satır seçimi', () => {
  const m = mk(10);
  m.select(2, 1);
  m.select(4, 3, { extend: true });
  assert.deepEqual(m.primary(), { r0: 2, r1: 4, c0: 1, c1: 3 });
  assert.ok(m.isSelected(3, 2) && !m.isSelected(5, 2));
  m.select(8, 0, { add: true });
  assert.equal(m.rects().length, 2);
  assert.deepEqual(m.selectedViewRows(), [2, 3, 4, 8]);
  m.select(0, 0);
  m.move(1, 0); m.move(0, 1);
  assert.deepEqual(m.sel.active, { r: 1, c: 1 });
  m.move(1, 0, { edge: true });
  assert.deepEqual(m.sel.active, { r: 9, c: 1 });
  m.move(0, 1, { extend: true, edge: true });
  assert.deepEqual(m.primary(), { r0: 9, r1: 9, c0: 1, c1: 5 });
  m.move(-50, 0);
  assert.equal(m.sel.active.r, 0, 'sınıra kırpılır');
  m.selectRows(3, 5);
  assert.deepEqual(m.primary(), { r0: 3, r1: 5, c0: 0, c1: 5 });
  m.setFilter('ad', 'Devre 1');
  assert.equal(m.rowCount, 1);
  assert.deepEqual(m.sel.active, { r: 0, c: 1 }, 'süzgeç sonrası seçim görünüme kırpılır');
});

test('düzenleme: doğrulama, salt okunur, özgün değere dönüş, değişiklik listesi, yerel geri al / yinele', () => {
  const m = mk(3);
  assert.deepEqual(m.setCell(0, 0, 'X'), { ok: false, error: 'Salt okunur hücre' });
  assert.equal(m.setCell(1, 2, '-5').ok, false, 'min ihlali uygulanmaz');
  assert.equal(m.value(1, 2), 1.5);
  assert.equal(m.setCell(1, 2, '4,25').ok, true);
  assert.equal(m.value(1, 2), 4.25);
  assert.ok(m.isEdited(1, 2));
  m.setCell(1, 5, 'Üç faz');
  assert.deepEqual(m.changes(), [{ key: 'k1', row: m.rows[1], index: 1, fields: { p: { from: 1.5, to: 4.25 }, faz: { from: 'L2', to: '3F' } } }]);
  assert.equal(m.editCount, 2);
  m.setCell(1, 2, '1,5');
  assert.ok(!m.isEdited(1, 2), 'özgün değere dönünce düzenleme silinir');
  assert.equal(m.undo(), 'Hücre');
  assert.equal(m.value(1, 2), 4.25);
  m.undo(); m.undo();
  assert.equal(m.editCount, 0);
  assert.equal(m.undo(), null);
  m.redo(); m.redo();
  assert.equal(m.value(1, 5), '3F');
  assert.equal(m.editCount, 2);
  m.select(1, 2); m.select(1, 5, { extend: true });
  m.revertSelection();
  assert.equal(m.editCount, 0, 'seçimi özgün değere döndür');
  m.setCell(2, 1, 'yeni');
  m.discard();
  assert.equal(m.editCount, 0);
  assert.equal(m.canUndo, false);
});

test('Excel yapıştırma: tek hücre seçime yayılır, blok, döşeme, kırpma, salt okunur ve hatalı hücreler', () => {
  const m = mk(6);
  // tek hücre → tüm seçim
  m.select(0, 2); m.select(3, 2, { extend: true });
  let r = m.paste('9,5\r\n');
  assert.equal(r.applied, 4);
  assert.deepEqual([0, 1, 2, 3].map((i) => m.value(i, 2)), [9.5, 9.5, 9.5, 9.5]);
  // blok yapıştırma sol üstten; ilk sütun salt okunur → atlanır
  m.select(1, 0);
  r = m.paste('X\tAd A\t1\r\nY\tAd B\t2\r\n');
  assert.equal(r.skipped, 2);
  assert.equal(r.applied, 4);
  assert.deepEqual([m.value(1, 1), m.value(2, 1), m.value(1, 2), m.value(2, 2)], ['Ad A', 'Ad B', 1, 2]);
  assert.deepEqual(m.primary(), { r0: 1, r1: 2, c0: 0, c1: 2 }, 'yapıştırılan alan seçilir');
  // döşeme: 4×1 seçim, 2×1 pano
  m.select(0, 3); m.select(3, 3, { extend: true });
  m.paste('7\n8');
  assert.deepEqual([0, 1, 2, 3].map((i) => m.value(i, 3)), [7, 8, 7, 8]);
  // kırpma: son satırdan 3 satır
  m.select(5, 1);
  r = m.paste('a\nb\nc');
  assert.equal(r.clipped, true);
  assert.equal(r.applied, 1);
  // geçersiz değer uygulanmaz, hata döner
  m.select(0, 2);
  r = m.paste('abc\t4\n');
  assert.equal(r.errors.length, 1);
  assert.match(r.errors[0].error, /geçersiz sayı/);
  assert.equal(m.value(0, 3), 4, 'geçerli hücre yine uygulanır');
  // bool ve enum metinleri
  m.select(0, 4);
  m.paste('hayır\tÜç faz');
  assert.equal(m.value(0, 4), false);
  assert.equal(m.value(0, 5), '3F');
  // yapıştırma tek geri alma adımı
  const n = m.editCount;
  m.undo();
  assert.ok(m.editCount < n);
});

test('kopyalama TSV (ondalık virgül, seçenek değeri), aşağı doldurma, temizleme, seçim özeti', () => {
  const m = mk(4);
  m.select(1, 1); m.select(2, 5, { extend: true });
  assert.equal(m.copy(), 'Devre 1\t1,5\t1\thayır\tL2\r\nDevre 2\t3\t2\tevet\tL3');
  assert.equal(m.copy({ headers: true }).split('\r\n')[0], 'Ad\tGüç\tAdet\tAçık\tFaz');
  // aşağı doldur: ilk satır altına
  m.select(0, 1); m.select(3, 2, { extend: true });
  m.fillDown();
  assert.deepEqual([1, 2, 3].map((i) => m.value(i, 1)), ['Devre 0', 'Devre 0', 'Devre 0']);
  assert.deepEqual([1, 2, 3].map((i) => m.value(i, 2)), [0, 0, 0]);
  // tek satır: üstten
  m.undo();
  m.select(2, 5);
  m.fillDown();
  assert.equal(m.value(2, 5), 'L2');
  // temizle: nullable sayı boşalır, zorunlu sayı hata verir
  m.select(0, 2); m.select(0, 3, { extend: true });
  const r = m.clearSelection();
  assert.equal(r.applied, 1);
  assert.equal(r.errors.length, 1);
  assert.equal(m.value(0, 3), null);
  m.select(1, 2); m.select(3, 3, { extend: true });
  const st = m.selectionStats();
  assert.equal(st.numeric, 6);
  assert.equal(st.sum, 1.5 + 3 + 4.5 + 1 + 2 + 3);
});

test('setRows: kimliği kalan satırların bekleyen düzenlemeleri korunur', () => {
  const m = mk(3);
  m.setCell(0, 1, 'A'); m.setCell(2, 1, 'C');
  m.setRows([m.rows[2], { key: 'yeni', id: 'Y', ad: 'y', p: 1, faz: 'L1' }]);
  assert.equal(m.editCount, 1);
  assert.equal(m.value(0, 1), 'C');
});

test('100 000 satır: süzgeç + sıralama + yapıştırma hızlı ve doğru', () => {
  const N = 100000;
  const rows = new Array(N);
  for (let i = 0; i < N; i++) rows[i] = { key: i, id: `N${i}`, ad: `Satır ${N - i}`, p: (i * 7919) % 1000, n: i, on: i % 3 === 0, faz: ['L1', 'L2', 'L3'][i % 3] };
  const t0 = Date.now();
  const m = new GridModel({ columns: COLS, rows });
  m.setSort([{ key: 'p', dir: 'desc' }, { key: 'n', dir: 'asc' }]);
  m.setFilter('faz', 'L2');
  const dt = Date.now() - t0;
  assert.equal(m.rowCount, Math.floor(N / 3) + (N % 3 > 1 ? 1 : 0));
  for (let i = 1; i < 200; i++) assert.ok(m.value(i - 1, 2) >= m.value(i, 2));
  assert.ok(dt < budget(5000), `süre ${dt} ms`);
  m.select(0, 1); m.select(9999, 1, { extend: true });
  const t1 = Date.now();
  const r = m.paste('X');
  assert.equal(r.applied, 10000);
  assert.ok(Date.now() - t1 < budget(3000));
  assert.equal(m.changes().length, 10000);
});
