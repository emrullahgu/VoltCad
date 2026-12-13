// VERITABLO inceleme düzeltmeleri: ANSI (Windows-1254) sekmeli/CSV içe aktarma, eşit olmayan ölçekli INSERT gidiş-dönüşü,
// anahtarla toplu düzenlemenin doğrusal maliyeti.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { GridModel } from '../src/ui/grid.js';
import { attributeSource, entitySource } from '../src/datagrid.js';
import { BUILTIN_PROFILES, normalizeProfile, exportTsv, exportCsv, readTable, diffTable } from '../src/xlsprofile.js';
import { budget } from './_env.js';

const attrib = (tag, text) => ({ type: 'ATTRIB', layer: '0', tag, text, startPoint: { x: 0, y: 0, z: 0 }, textHeight: 2.5, rotation: 0 });
function mkDoc(ins) {
  const doc = new CadDocument();
  doc.blocks.set('PRIZ', { name: 'PRIZ', basePoint: { x: 0, y: 0, z: 0 }, entities: [{ type: 'ATTDEF', tag: 'DEVRE', text: '' }] });
  doc.addEntities('başlangıç', ins);
  doc.undoStack.length = 0;
  let h = 0x100;
  for (const id of doc.order) doc.items.get(id).e.handle = (h++).toString(16).toUpperCase();
  return doc;
}
const insert = (extra = {}, attrs = []) => ({ type: 'INSERT', layer: 'SEMBOL', name: 'PRIZ', insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0, attribs: attrs, ...extra });

// Windows-1254 kodlayıcı (yalnız test için: ASCII + Türkçe harfler)
const CP1254 = { 'Ş': 0xde, 'ş': 0xfe, 'Ğ': 0xd0, 'ğ': 0xf0, 'İ': 0xdd, 'ı': 0xfd, 'Ç': 0xc7, 'ç': 0xe7, 'Ö': 0xd6, 'ö': 0xf6, 'Ü': 0xdc, 'ü': 0xfc };
function toCp1254(s) {
  const out = [];
  for (const ch of s.replace(/^﻿/, '')) {
    if (ch.charCodeAt(0) < 0x80) out.push(ch.charCodeAt(0));
    else if (CP1254[ch] != null) out.push(CP1254[ch]);
    else throw new Error(`cp1254 dışı: ${ch}`);
  }
  return new Uint8Array(out);
}

test('ANSI (Windows-1254) kaydedilmiş sekmeli metin / CSV: Türkçe harfler bozulmaz, değişmemiş dosya düzenleme üretmez', () => {
  const doc = mkDoc([insert({}, [attrib('DEVRE', 'ŞALTER-Ğ')]), insert({}, [attrib('DEVRE', 'İç ışık')])]);
  const prof = normalizeProfile(BUILTIN_PROFILES.find((p) => p.id === 'oznitelik'));
  const src = attributeSource(doc);
  const t = readTable('a.txt', toCp1254(exportTsv(src, prof)));
  assert.ok(t.sheets[0].rows.flat().includes('ŞALTER-Ğ'));
  assert.equal(diffTable(attributeSource(doc), t.sheets[0].rows).edits.length, 0);
  // düzenlenmiş ANSI dosya doğru metni yazar
  const ed = readTable('a.txt', toCp1254(exportTsv(src, prof).replace('İç ışık', 'Dış ışık')));
  assert.deepEqual(diffTable(attributeSource(doc), ed.sheets[0].rows).edits.map((e) => e.value), ['Dış ışık']);
  // CSV ANSI
  const c = readTable('a.csv', toCp1254(exportCsv(src, prof)));
  assert.equal(diffTable(attributeSource(doc), c.sheets[0].rows).edits.length, 0);
  // UTF-8 ve UTF-16LE BOM'lu dosyalar da okunur
  const utf8 = new TextEncoder().encode(exportTsv(src, prof));
  assert.equal(diffTable(attributeSource(doc), readTable('a.txt', utf8).sheets[0].rows).edits.length, 0);
  const s16 = exportTsv(src, prof);
  const u16 = new Uint8Array(2 + s16.length * 2); u16[0] = 0xff; u16[1] = 0xfe;
  for (let i = 0; i < s16.length; i++) { u16[2 + i * 2] = s16.charCodeAt(i) & 0xff; u16[3 + i * 2] = s16.charCodeAt(i) >> 8; }
  assert.equal(diffTable(attributeSource(doc), readTable('a.txt', u16).sheets[0].rows).edits.length, 0);
});

test('eşit olmayan X/Y ölçekli INSERT: değişmemiş TXT/CSV gidiş-dönüşü hata ve düzenleme üretmez', () => {
  const doc = mkDoc([insert({ xScale: 1, yScale: 2 }), insert({ xScale: 3, yScale: 3 })]);
  const prof = normalizeProfile(BUILTIN_PROFILES.find((p) => p.id === 'bloklar'));
  const src = entitySource(doc, { type: 'INSERT' });
  assert.ok(src.columns.some((c) => c.key === 'qp:sc'));
  for (const [name, text] of [['a.txt', exportTsv(src, prof)], ['a.csv', exportCsv(src, prof)]]) {
    const d = diffTable(entitySource(doc, { type: 'INSERT' }), readTable(name, text).sheets[0].rows);
    assert.deepEqual(d.errors, [], name);
    assert.equal(d.edits.length, 0, name);
  }
  // tekdüze ölçekli satırda boş bırakılan ölçek hücresi hâlâ hata
  const rows = readTable('a.txt', exportTsv(src, prof)).sheets[0].rows;
  const ci = rows[0].findIndex((h) => /Ölçek/i.test(h));
  assert.ok(ci >= 0);
  rows[2][ci] = '';
  const d = diffTable(entitySource(doc, { type: 'INSERT' }), rows);
  assert.equal(d.errors.length, 1);
  assert.equal(d.errors[0].col, 'qp:sc');
});

test('applyBatch anahtarla verilen öğelerde doğrusal: 100 000 satır × 100 000 düzenleme hızlı, hata satırı doğru', () => {
  const N = 100000;
  const rows = Array.from({ length: N }, (_, i) => ({ id: `r${i}`, v: i }));
  const m = new GridModel({ columns: [{ key: 'id', type: 'text', readOnly: true }, { key: 'v', type: 'num' }], rows, key: (r) => r.id });
  const items = rows.map((r) => ({ key: r.id, colKey: 'v', value: r.v + 1 }));
  items[N - 1] = { key: `r${N - 1}`, colKey: 'v', text: 'x' };
  const t0 = Date.now();
  const res = m.applyBatch(items, 'İçe aktar');
  const ms = Date.now() - t0;
  assert.equal(res.applied, N - 1);
  assert.equal(res.errors.length, 1);
  assert.equal(res.errors[0].vr, m.viewIndexOfKey(`r${N - 1}`));
  assert.ok(ms < budget(1500), `süre ${ms} ms`);
});
