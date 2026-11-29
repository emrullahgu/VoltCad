// Canlı sayım tablosu → DXF 2004 → libredwg geri okuma: ayarlar (VOLTCAD XDATA) geri kurulur, tablo yeniden canlanır
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { LibreDwg, Dwg_File_Type } from '@mlightcad/libredwg-web';
import { normalizeLibredwg } from '../src/normalize.js';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { ensureSymbolBlock } from '../src/symbols.js';
import { registry } from '../src/ext-api.js';
import { createCountTable, refreshCountTables, countBlocks } from '../src/count.js';
import '../src/ext/dxfcompat.js'; // VOLTCAD XDATA yazıcısı + geri yükleme
import '../src/ext/count.js'; // COUNT komutları + yükleme kancası

const ins = (name, x, y, extra = {}) => ({ type: 'INSERT', layer: 'E-PRIZ', colorIndex: 256, name, insertionPoint: { x, y, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0, ...extra });

test('COUNT komutları ve sekme kaydı', () => {
  for (const c of ['COUNT', 'SAY', 'COUNTAREA', 'SAYALAN', 'COUNTBOUNDARY', 'SAYSINIR', 'COUNTTABLE', 'SAYTABLO', 'COUNTUPDATE', 'SAYGUNCELLE', 'COUNTCLOSE', 'SAYKAPAT', 'COUNTLIST', 'SAYLISTE']) assert.ok(registry.commands[c], c);
  assert.ok(registry.actions.count && registry.actions.counttable && registry.tools.countpick && registry.tools.countarea && registry.tools.countboundary);
  assert.ok(registry.tabs.some((t) => t.key === 'count'));
});

test('Sayım tablosu DXF 2004 gidiş-dönüş: ayarlar XDATA ile korunur, yüklemede tablo yeniden canlanır', async () => {
  const lib = await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
  const doc = new CadDocument();
  ensureSymbolBlock(doc, 'VC_SPOT');
  doc.addEntities('x', [ins('VC_SPOT', 0, 0, { attribs: [{ type: 'ATTRIB', layer: '0', tag: 'PANO', text: 'TP-1', startPoint: { x: 0, y: 0 }, textHeight: 1 }] }), ins('VC_SPOT', 10, 0), ins('VC_SPOT', 900, 0)]);
  const { name, insert } = createCountTable(doc, { scope: 'window', window: [-50, -50, 50, 50], attrs: 'PANO', nested: false }, [200, 200], { h: 3, title: 'SAYIM ÖZETİ' });
  doc.addEntities('t', [insert]);
  const txt = writeDxf2004(doc);
  assert.ok(txt.includes('_countTable'));
  assert.ok(/AcDbRegAppTableRecord\r?\n\s*2\r?\nVOLTCAD\r?\n/.test(txt)); // APPID kaydı
  const buf = Buffer.from(txt, 'latin1');
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length);
  const ptr = lib.dwg_read_data(ab, Dwg_File_Type.DXF);
  const raw = normalizeLibredwg(lib.convert(ptr)); lib.dwg_free(ptr);
  const db = { header: raw.header, layers: raw.tables.LAYER.entries, ltypes: raw.tables.LTYPE.entries, blocks: raw.tables.BLOCK_RECORD.entries, entities: raw.entities };
  const d2 = new CadDocument();
  d2.load(db, 'geri.dxf');
  const blk = d2.blocks.get(name);
  assert.ok(blk, 'tablo bloğu okunmalı');
  assert.deepEqual(blk._countTable, { v: 1, scope: 'window', window: [-50, -50, 50, 50], polygon: null, nested: false, states: true, byLayer: false, attrs: ['PANO'], h: 3, title: 'SAYIM ÖZETİ' });
  // yükleme sonrası ilk güncelleme tabloyu yeniden kurar; tablo sayılmaz
  assert.deepEqual(refreshCountTables(d2), [name]);
  assert.equal(countBlocks(d2).total, 3);
  const texts = () => blk.entities.filter((e) => e.type === 'TEXT').map((e) => e.text);
  assert.ok(texts().includes('SAYIM ÖZETİ') && texts().includes('TP-1') && texts().includes('2'));
  // canlı: pencereye yeni sembol → tablo güncellenir
  d2.addEntities('y', [ins('VC_SPOT', 20, 20)]);
  assert.deepEqual(refreshCountTables(d2), [name]);
  assert.ok(texts().includes('3'));
  // yeniden yazımda XDATA yine var (başlık yazısı yeniden kuruldu)
  assert.ok(writeDxf2004(d2).includes('_countTable'));
});
