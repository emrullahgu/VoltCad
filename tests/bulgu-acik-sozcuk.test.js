// Arayüzün gösterdiği sözcük ve başlık yazılınca çalışır: ızgara süzgeci, seçicilik tablosu; Latin dışı cihaz adları karışmaz
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadCatalogs } from '../tools/i18n-extract.mjs';
import { compileFilter } from '../src/ui/grid.js';
import { parseSelectivityTable, mergeTable, lookupSelectivity } from '../src/tcc/tables.js';

const kat = loadCatalogs(process.cwd()), dil = Object.entries(kat).map(([l, c]) => [l, c.merged]);
const bul = (m, re) => Object.entries(m).filter(([k]) => re.test(k)).map(([, v]) => v);
const sonuc = (w) => ['', 'x'].map((t) => compileFilter(w)(t, t));

test('süzgeç ipucundaki (boş) / (dolu) karşılıkları her dilde çalışır', () => {
  assert.equal(dil.length, 12);
  for (const [l, m] of dil) {
    const hints = bul(m, /^Süzgeç: metin \(içerir\)/); assert.equal(hints.length, 1, l);
    const w = hints[0].slice(hints[0].indexOf('a*b')).match(/[(（][^()（）]+[)）]/g);
    assert.deepEqual(w.map(sonuc), [[true, false], [false, true]], `${l} ${w}`);
    for (const x of bul(m, /^\(boş\)$/)) assert.deepEqual(sonuc(x), [true, false], `${l} ${x}`);
  }
  for (const w of ['(BOŞ)', '(VIDE)', '(VUOTO)', '(Empty)', '（空）', '( leer )']) assert.deepEqual(sonuc(w), [true, false], w);
  assert.deepEqual(['(yok)', '(x) boş'].map((w) => compileFilter(w)('', '')), [false, false]); assert.equal(compileFilter('(a)')('b (A)', 'b (A)'), true);
});

test('seçicilik CSV: pencerenin gösterdiği başlık her dilde tanınır; kaynak ve tarih kaybolmaz', () => {
  for (const [l, m] of dil) {
    const [h] = bul(m, /^up_id;down_id/), r = parseSelectivityTable(`${h.split(/\s/)[0]}\nQ1;Q2;5;;Katalog 7;2026-01-02`, { source: 'dosya.csv', date: '2026-12-26' });
    assert.deepEqual(r.rows.map((x) => [x.up, x.source, x.date]), [['Q1', 'Katalog 7', '2026-01-02']], l);
  }
});

test('Latin dışı cihaz adları birbirinin yerine geçmez', () => {
  const { rows } = parseSelectivityTable('up;down;Is_kA\nГлавный;Ввод;5\nСекция;Отход;9\n主开关;出线;3');
  assert.equal(mergeTable([], rows).length, 3);
  assert.equal(lookupSelectivity(rows, { name: 'Секция' }, { name: 'отход' }).Is_kA, 9);
  assert.equal(lookupSelectivity(rows, { name: 'Насос' }, { name: 'Щит' }), null);
  assert.equal(lookupSelectivity([{ up: '—', down: '—', Is_kA: 5 }], { name: '?' }, { name: '!' }), null);
});
