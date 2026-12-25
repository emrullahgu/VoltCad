// rc5: PANO / METRAJ penceresinden yerleştirme kipi ve programın çizdiği tek hat şemasının metrajda ikinci kez sayılmaması
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { LibreDwg, Dwg_File_Type } from '@mlightcad/libredwg-web';
import { cizim } from './_senaryo.js';
import { setup, openDialog } from './_diyalog.js';
import { getHost, setHost } from '../src/ext-api.js';
import { panelDialog, boqDialog } from '../src/ui/panel-ui.js';
import { examplePanel, newPanel, panelEntities, riserEntities } from '../src/panel.js';
import { projectBoq } from '../src/boq.js';
import { costQuantities } from '../src/boqcost.js';
import { CadDocument } from '../src/document.js';
import { ensureSymbolBlock } from '../src/symbols.js';
import { normalizeLibredwg } from '../src/normalize.js';
import { writeDxf2004 } from '../src/dxf2004.js';

// sahte pencereyle eklentilerin yoklama sayaçları da başlar; süreci açık tutmasınlar
const si = globalThis.setInterval;
globalThis.setInterval = (...a) => { const q = si(...a); q.unref?.(); return q; };

const MCB = 'Anahtarlı otomatik sigorta', KAK = 'Kaçak akım rölesi';
const pano = () => { const p = examplePanel(); p.name = 'ADP'; return p; };
const boqSym = (list, doc) => Object.fromEntries(projectBoq(list, doc).rows.filter((r) => r.grp === 'Semboller / bloklar').map((r) => [r.item, r.qty]));
const costSym = (list, doc, o) => Object.fromEntries(costQuantities(list, doc, null, o).rows.filter((r) => r.cat === 'Semboller / bloklar').map((r) => [r.item, r.qty]));
const both = (list, doc) => { const a = boqSym(list, doc); assert.deepEqual(costSym(list, doc), a, 'METRAJ ve MALIYET aynı'); return a; };
function sema(h = 2.5, at = [100, 50]) {
  const doc = new CadDocument(), list = [pano()];
  const ids = doc.addEntities('şema', panelEntities(doc, list[0], at, h, list, null).entities);
  return { doc, list, ids, n: [...doc.items.values()].filter((i) => i.e.type === 'INSERT').length };
}
const mcb = (x, y, s = 1, layer = 'E-TEK-HAT') => ({ type: 'INSERT', layer, colorIndex: 256, name: 'VC_MCB', insertionPoint: { x, y, z: 0 }, xScale: s, yScale: s, zScale: s, rotation: 0 });
const unmark = (doc) => { for (const { e } of doc.items.values()) delete e._sema; };

test('yerleştirme kipi: pencere düğmesi → araç → çizim; Esc ve başlamayan komuttan sonra kip kalmaz', async () => {
  const c = cizim(), ed = getHost().editor, app = ed.app, placed = [];
  app.placePanel = (p, mode) => placed.push(mode || 'sld');
  const host = setup([pano()]);
  host.app = app; host.editor = ed; setHost(host);
  const press = async (dlg, label) => { const f = await openDialog(host, dlg); f.querySelectorAll('button').find((b) => b.textContent === label).fire('click'); };
  await press(panelDialog, 'Kolon şeması');
  assert.equal(ed.tool?.name, 'panelplace');
  assert.match(ed.tool.prompt, /^KOLON ŞEMASI/);
  ed.tool.onPoint([0, 0]);
  await press(boqDialog, 'Çizime tablo olarak yerleştir'); ed.tool.onPoint([0, 0]);
  assert.deepEqual(placed, ['riser', 'boq']);
  // araç açıkken düğmeye yeniden basılır
  await press(panelDialog, 'Kolon şeması'); await press(panelDialog, 'Kolon şeması'); ed.tool.onPoint([0, 0]);
  assert.equal(placed.at(-1), 'riser');
  // Esc: sonraki olağan yerleştirme tek hat
  await press(panelDialog, 'Kolon şeması'); ed.cancel();
  ed.run('panelplace'); ed.tool.onPoint([0, 0]);
  assert.equal(placed.at(-1), 'sld');
  // komut başlamadı (ör. engellendi)
  const run = ed.run; ed.run = () => {};
  await press(panelDialog, 'Kolon şeması'); ed.run = run;
  ed.run('panelplace'); ed.tool.onPoint([0, 0]);
  assert.equal(placed.at(-1), 'sld');
  assert.ok(c);
});

test('tek hat şemasının sembolleri malzeme sayılmaz, kullanıcının sembolleri sayılır', () => {
  const { doc, list, ids, n } = sema();
  assert.ok(n > 3);
  assert.deepEqual(both(list, doc), {});
  assert.ok(projectBoq(list, doc).notes.some((q) => q.includes(`malzeme sayılmadı: ${n} adet`)));
  assert.ok(costQuantities(list, doc).notes.some((q) => q.includes(`${n} adet`)));
  doc.addEntities('kolon', riserEntities(doc, list, [0, 900], 2.5).entities);
  // bilerek konan sembol, prizler; şemanın yanında ve aynı katmanda
  ensureSymbolBlock(doc, 'VC_PRIZ_TOPRAKLI');
  doc.addEntities('x', [mcb(-50, 0, 12.5), { ...mcb(-80, 0), name: 'VC_PRIZ_TOPRAKLI', layer: 'E-PRIZ' }]);
  assert.deepEqual(both(list, doc), { [MCB]: 1, 'Topraklı priz': 1 });
  // kopyalanmış, döndürülmüş ve ölçeklenmiş şema da şemadır
  const a = 0.7, k = 3;
  doc.transformIds('kopya', ids, [k * Math.cos(a), k * Math.sin(a), -k * Math.sin(a), k * Math.cos(a), 5000, 0], true);
  assert.deepEqual(both(list, doc), { [MCB]: 1, 'Topraklı priz': 1 });
  // şemadan tek başına plana kopyalanan sembol gerçektir
  const one = ids.find((id) => doc.items.get(id).e.name === 'VC_KAK');
  doc.transformIds('kopya', [one], [1, 0, 0, 1, -3000, 0], true);
  assert.deepEqual(both(list, doc), { [KAK]: 1, [MCB]: 1, 'Topraklı priz': 1 });
});

test('blok içine alınmış şema iç içe sayımda da sayılmaz', () => {
  const { doc, list } = sema();
  const ents = [...doc.items.values()].map((i) => structuredClone(i.e));
  const d2 = new CadDocument();
  ensureSymbolBlock(d2, 'VC_MCB'); ensureSymbolBlock(d2, 'VC_KAK');
  d2.blocks.set('SEMA', { name: 'SEMA', basePoint: { x: 0, y: 0 }, entities: ents });
  d2.addEntities('x', [{ ...mcb(0, 0), name: 'SEMA' }]);
  assert.deepEqual(costSym(list, d2, { nested: true }), { SEMA: 1 });
});

test('işaretsiz eski şema tanınır; emin olunamayan sembol sayılır ve bildirilir', () => {
  for (const h of [2.5, 250, 0.1]) {
    const { doc, list } = sema(h, [437000, 4420000]);
    unmark(doc);
    assert.deepEqual(both(list, doc), {}, `h=${h}`);
  }
  const { doc, list } = sema(); unmark(doc);
  // kullanıcının kendi çizdiği hat: iki ucu bağlı ama üretici izi yok
  const ln = (y1, y2) => ({ type: 'LINE', layer: 'E-TEK-HAT', colorIndex: 256, startPoint: { x: -900, y: y1, z: 0 }, endPoint: { x: -900, y: y2, z: 0 } });
  doc.addEntities('x', [mcb(-900, 0, 10), ln(5, 30), ln(-5, -30)]);
  assert.deepEqual(both(list, doc), { [MCB]: 1 });
  assert.ok(projectBoq(list, doc).notes.some((q) => q.startsWith('DİKKAT: tek hat katmanındaki 1 ')));
});

test('pano verisi olmayan çizimde (panosuz DXF) şemanın cihazları metrajdan düşmez', () => {
  for (const old of [false, true]) {
    const { doc, n } = sema();
    if (old) unmark(doc);
    for (const list of [[], [newPanel()]]) {
      const a = both(list, doc);
      assert.equal(a[MCB] + a[KAK], n);
      assert.ok(!projectBoq(list, doc).notes.some((q) => q.includes('malzeme sayılmadı')));
      assert.equal(projectBoq(list, doc).notes.some((q) => q.startsWith('DİKKAT: tek hat katmanındaki')), !!list.length);
    }
  }
});

test('eski çizim: kullanıcının aynı yazı oranıyla çizdiği tek hat sayılır; aynalanmış şema tanınır', () => {
  const { doc, list, ids } = sema(); unmark(doc);
  const ln = (y1, y2) => ({ type: 'LINE', layer: 'E-TEK-HAT', colorIndex: 256, startPoint: { x: -900, y: y1, z: 0 }, endPoint: { x: -900, y: y2, z: 0 } });
  doc.addEntities('x', [mcb(-900, 0, 12.5), ln(6.25, 30), ln(-6.25, -30),
    { type: 'TEXT', layer: 'E-TEK-HAT', colorIndex: 256, text: 'C16', startPoint: { x: -892, y: 1 }, endPoint: { x: -892, y: 1 }, textHeight: 2.5, rotation: 0 }]);
  assert.deepEqual(both(list, doc), { [MCB]: 1 });
  doc.transformIds('ayna', ids, [-1, 0, 0, 1, -5000, 0], true);
  doc.transformIds('çevir', ids, [0, 1, -1, 0, 0, 9000], true);
  assert.deepEqual(both(list, doc), { [MCB]: 1 });
});

test('birden çok pano, taşıma, silme, geri al / yinele', () => {
  const doc = new CadDocument(), p2 = pano(); p2.name = 'TP-2'; p2.mainRcd = 300;
  const list = [pano(), p2], ids = [];
  list.forEach((p, i) => ids.push(doc.addEntities('şema', panelEntities(doc, p, [i * 900, 0], 2.5, list, null).entities)));
  doc.addEntities('x', [mcb(-50, 0, 7.5)]);
  const ok = () => assert.deepEqual(both(list, doc), { [MCB]: 1 });
  ok();
  doc.transformIds('taşı', ids[0], [1, 0, 0, 1, 33, -4000]); ok();
  doc.undo(); ok(); doc.redo(); ok();
  doc.deleteIds('sil', ids[1]); ok(); doc.undo(); ok(); doc.redo(); ok();
});

test('işaret .vcad (JSON) ve DXF gidiş-dönüşünde kalır', async () => {
  const { doc, list, n } = sema();
  doc.addEntities('x', [mcb(-50, 0, 12.5)]);
  const marked = (d) => [...d.items.values()].filter((i) => i.e._sema === '1').length;
  const j = new CadDocument();
  ensureSymbolBlock(j, 'VC_MCB'); ensureSymbolBlock(j, 'VC_KAK');
  j.addEntities('aç', JSON.parse(JSON.stringify([...doc.items.values()].map((i) => i.e))));
  assert.equal(marked(j), n); assert.deepEqual(both(list, j), { [MCB]: 1 });
  const lib = await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
  const out = writeDxf2004(doc), buf = Buffer.from(typeof out === 'string' ? out : out.text ?? out.dxf, 'latin1');
  const ptr = lib.dwg_read_data(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length), Dwg_File_Type.DXF);
  const db = normalizeLibredwg(lib.convert(ptr)); lib.dwg_free(ptr);
  const d = new CadDocument();
  d.load({ header: db.header, layers: db.tables.LAYER.entries, ltypes: db.tables.LTYPE.entries,
    blocks: db.tables.BLOCK_RECORD.entries.map((b) => ({ name: b.name, basePoint: b.basePoint, entities: b.entities || [], handle: b.handle })), entities: db.entities, layouts: [] }, 'geri.dxf');
  assert.equal(marked(d), n);
  assert.deepEqual(both(list, d), { [MCB]: 1 });
});
