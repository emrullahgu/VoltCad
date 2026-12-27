// Geri alma bağımsız denetimi (rc.7): bulunan her kusurun kalıcı sınaması. Düzenek: tests/_geri-duzenek.js
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { prepared, release, settle } from './_geri-duzenek.js';
import { settleSide } from '../src/sidestate.js';
import { extData, registry } from '../src/ext-api.js';
import { adoptCurrent } from '../src/props/current.js';
import { ensureAttdefs, setAttr } from '../src/electrical.js';
import { ensureSymbolBlock } from '../src/symbols.js';
import { undoBegin, undoEnd } from '../src/undomem.js';
import { allForms, makeLayouts, setBuiltinForms } from '../src/ext/reports.js';

after(release);
const labels = (W) => W.doc.undoStack.map((o) => o.label);
const bekle = (ms) => new Promise((r) => setTimeout(r, ms));

test('geçerli renk, UCS ve kayıtlı ölçü stili de geri alınır: Ctrl+Z altındaki çizgiyi almaz', async () => {
  const W = await prepared(), n = W.doc.items.size, dim = () => JSON.stringify(registry.nativeHooks.find((k) => k.key === 'dimstyle').save(W.doc));
  W.go('L', '0,0', '9,0', '');
  const isler = [
    [() => W.go('CECOLOR', '3'), () => W.ed.currentColor, 256, 3],
    [() => W.go('UCS', '10,20', ''), () => W.ed.ucs || null, null, { o: [10, 20], a: 0 }],
    [() => W.go('-DIMSTYLE', 'S', 'DENEME'), dim],
  ];
  for (const [is, bak, a = bak(), b] of isler) {
    assert.deepEqual(bak(), a); is(); W.ed.cancel(true); settleSide(W.doc);
    const son = bak(); assert.notDeepEqual(son, a); if (b) assert.deepEqual(son, b);
    assert.equal(W.doc.undoStack.length, 2, labels(W).join(' | '));
    W.go('U'); assert.deepEqual(bak(), a); assert.equal(W.doc.items.size, n + 1, 'çizgi yerinde');
    W.go('REDO'); assert.deepEqual(bak(), son);
    W.go('U');
  }
});

test('paftadayken geri alınan model UCS\'si modele yazılır, paftanınkine değil', async () => {
  const W = await prepared();
  W.go('UCS', '10,20', ''); W.ed.cancel(true); settleSide(W.doc);
  W.app.setLayout(0); W.doc.undo();
  assert.equal(W.ed.modelUcs(), null); assert.equal(W.ed.ucs ?? null, null);
  W.doc.redo(); assert.deepEqual(W.ed.modelUcs(), { o: [10, 20], a: 0 }); assert.equal(W.ed.ucs ?? null, null, 'paftanın kendi UCS\'si');
  W.app.setLayout(-1); assert.deepEqual(W.ed.ucs, { o: [10, 20], a: 0 });
});

test('dosyaya yazılmayan adım (DXF\'te UCS) geri alınınca çizim kaydedilmemiş sayılmaz; birleşik adımda da', async () => {
  const W = await prepared(); W.app.fileName = 'a.dxf'; settleSide(W.doc); W.doc.dirty = false;
  W.go('UCS', '10,20', ''); W.ed.cancel(true); settleSide(W.doc);
  assert.equal(W.doc.undoStack.length, 1); assert.equal(W.doc.dirty, false);
  W.go('U'); assert.equal(W.doc.dirty, false); W.go('REDO'); assert.equal(W.doc.dirty, false);
  undoBegin(W.doc); for (const u of ['1,1', '5,5']) { W.go('UCS', u, ''); W.ed.cancel(true); settleSide(W.doc); } undoEnd(W.doc);
  assert.equal(W.doc.undoStack.length, 2); W.doc.dirty = false; // kaydedildi
  W.go('U'); assert.equal(W.doc.dirty, false); assert.deepEqual(W.ed.ucs.o, [10, 20]);
  W.go('L', '0,0', '9,0', ''); W.doc.dirty = false; W.go('U'); assert.equal(W.doc.dirty, true, 'çizim değişince sorulur');
});

test('açılan dosyanın geçerli katmanı, rengi ve yazı yüksekliği adım açmaz', async () => {
  const W = await prepared();
  W.doc.emit('load', {}); W.doc.dirty = false;
  adoptCurrent(W.ed, W.doc, { layer: 'DUVAR', color: 4, textSize: 7 }); settleSide(W.doc);
  assert.deepEqual(labels(W), []); assert.equal(W.doc.dirty, false);
  W.go('U'); assert.deepEqual([W.ed.currentLayer, W.ed.currentColor, W.app.textHeight], ['DUVAR', 4, 7]);
});

test('ortak çalışma: katman rengi geri alınınca eşin aynı katmanda değiştirdiği çizgi kalınlığı kalır', async () => {
  const W = await prepared(), L = W.doc.layers.get('DUVAR');
  settleSide(W.doc);
  L.color = '#00ffff'; settleSide(W.doc);
  L.lw = 50; W.doc.commit('eş', [], {}, { remote: true });
  W.go('U'); assert.deepEqual([L.color, L.lw], ['#ff0000', 50]);
  W.go('REDO'); assert.deepEqual([L.color, L.lw], ['#00ffff', 50]);
  L.off = true; settleSide(W.doc); W.go('U'); assert.ok(!L.off); W.go('REDO'); assert.equal(L.off, true);
});

test('sembole öznitelik yazan iş, bloğa eklediği öznitelik tanımlarıyla birlikte geri alınır', async () => {
  const W = await prepared(), { doc } = W;
  ensureSymbolBlock(doc, 'VC_PRIZ_TOPRAKLI');
  const b = doc.blocks.get('VC_PRIZ_TOPRAKLI'), n = b.entities.length;
  const [id] = doc.addEntities('ekle', [{ type: 'INSERT', layer: '0', colorIndex: 256, name: b.name, insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 }]);
  settleSide(doc);
  ensureAttdefs(doc, b.name); doc.modifyIds('GUC', [id], (e) => { setAttr(doc, e, 'GUC', '100'); }); settleSide(doc);
  const m = doc.blocks.get(b.name).entities.length;
  assert.ok(m > n); assert.equal(b.entities.length, n, 'eski tanım yerinde değişmez');
  W.go('U'); assert.equal(doc.blocks.get(b.name).entities.length, n);
  W.go('REDO'); assert.equal(doc.blocks.get(b.name).entities.length, m);
});

test('rapor paftaları tek adımdır: geri al yalnız üretilenleri kaldırır, yeniden üretimde silinen eskiler döner', async () => {
  setBuiltinForms({ '../../forms/cihaz-listesi.vform': fs.readFileSync(new URL('../forms/cihaz-listesi.vform', import.meta.url), 'utf8') });
  const W = await prepared(), adlar = () => W.doc.layouts.map((l) => l.name), forms = [allForms().get('cihaz-listesi')];
  settleSide(W.doc);
  const r = makeLayouts(W.host, forms); settleSide(W.doc);
  assert.ok(r.added.length); assert.equal(W.doc.undoStack.length, 1, labels(W).join(' | '));
  const eski = W.doc.layouts.slice(1);
  makeLayouts(W.host, forms); settleSide(W.doc); assert.notEqual(W.doc.layouts[1], eski[0]);
  W.doc.layouts.push({ name: 'BENIM', tab: 9, min: { x: 0, y: 0 }, max: { x: 9, y: 9 }, entities: [], viewports: [] });
  W.go('U'); assert.equal(W.doc.layouts[1], eski[0]); assert.ok(adlar().includes('BENIM'), 'arada eklenen pafta kalır');
  W.go('U'); assert.deepEqual(adlar(), ['A3', 'BENIM']); assert.equal(W.doc.layers.has('VC-RAPOR'), false);
  W.go('REDO', 'REDO'); assert.equal(W.doc.layouts.length, 2 + r.added.length); assert.equal(new Set(adlar()).size, adlar().length);
});

test('geri almadan sonra açık sekmenin yeniden oluşturduğu ayar Yinele\'yi silmez; ayarın başlangıç sayılması da değişiklik değildir', async () => {
  const W = await prepared(), c = W.project.list[1].circuits[0];
  settleSide(W.doc);
  c.P = 5; settleSide(W.doc);
  W.go('U'); extData('deneme', { mod: 'k' }).saat = 8760; await settle(); settleSide(W.doc);
  assert.deepEqual([W.doc.undoStack.length, W.doc.redoStack.length], [0, 1]);
  W.go('REDO'); assert.equal(c.P, 5);
  const x = W.project.ext.deneme; await bekle(1100); // kayıt gelmedi: içerik artık başlangıçtır (src/ext-api.js noteDefault)
  settleSide(W.doc); assert.equal(W.doc.undoStack.length, 1);
  c.P = 6; settleSide(W.doc); W.go('U'); assert.equal(c.P, 5); assert.equal(W.project.ext.deneme, x, 'kayıt yeniden yazılmaz');
  x.saat = 4000; settleSide(W.doc); assert.equal(W.doc.undoStack.length, 2, 'kullanıcının değeri adımdır');
  W.go('U'); assert.notEqual(W.project.ext.deneme?.saat, 4000); assert.equal(c.P, 5);
});

test('Alta / Üste düğmeleri: main.js eklentinin geri alınabilir sıra değişikliğini ezmez', async () => {
  const src = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  assert.ok(src.includes('app.drawOrder ||= ')); // hatch3.js installHatch3 setHost anında kurar; main.js ondan sonra çalışır
  const { installHatch3 } = await import('../src/ext/hatch3.js'), W = await prepared();
  installHatch3(W.host); settleSide(W.doc);
  const once = [...W.doc.order]; W.ed.sel.clear(); W.ed.sel.add(once[0]); W.app.drawOrder('front');
  assert.equal(W.doc.order.at(-1), once[0]); assert.equal(W.doc.undoStack.length, 1);
  W.go('U'); assert.deepEqual(W.doc.order, once);
});

test('tablonun modelden kurulan bloğu kendi adımı olmaz: önizleme bloğu silinince de tek Ctrl+Z tabloyu geri alır', async () => {
  const { newTable } = await import('../src/table/model.js'), { tableInsert } = await import('../src/table/hooks.js'), PV = '*U99999999';
  const W = await prepared(), { doc } = W, n = doc.items.size;
  settleSide(doc);
  doc.addEntities('Tablo', [tableInsert(doc, newTable({ rows: 2, cols: 2 }), [0, 0])]);
  settleSide(doc);
  doc.blocks.set(PV, { name: PV, basePoint: { x: 0, y: 0 }, entities: [], _tkey: 'preview' }); // sürükleme önizlemesi (src/table/hooks.js preview)
  settleSide(doc); assert.equal(doc.undoStack.length, 1, labels(W).join(' | '));
  doc.blocks.delete(PV); settleSide(doc); assert.equal(doc.undoStack.length, 1, labels(W).join(' | ')); // 5 sn sonra silinir
  W.go('U'); assert.equal(doc.items.size, n);
  W.go('REDO'); const e = doc.items.get(doc.order.at(-1)).e; assert.ok(doc.blocks.get(e.name)?.entities.length, 'blok yeniden kurulur');
});

test('açılışta yüklenen dış referans ve kayıtta yenilenen yolu adım değildir: Ctrl+Z referansı boşaltmaz, bekleyen iş kaybolmaz', async () => {
  const { attachXref, buildXrefContent, applySilently } = await import('../src/xref.js'), W = await prepared(), { doc } = W;
  const kaynak = { header: {}, ltypes: [], styles: [], blocks: [], layers: [{ name: 'DUVAR', colorIndex: 1 }], entities: [{ type: 'LINE', layer: 'DUVAR', colorIndex: 256, startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 9, y: 0, z: 0 } }] };
  settleSide(doc); doc.dirty = false;
  applySilently(doc, () => attachXref(doc, 'PLAN', buildXrefContent(kaynak, 'PLAN', { doc }), { path: '.\\plan.dxf', pathType: 'relative', file: 'plan.dxf' }));
  doc.blocks.get('PLAN')._xref.found = 'C:\\is\\plan.dxf';
  settleSide(doc); assert.deepEqual(labels(W), []); assert.equal(doc.dirty, false);
  W.go('L', '0,0', '9,0', '');
  doc.layers.get('DUVAR').color = '#00ffff'; // henüz adımı yok
  for (const k of registry.savePathHooks) k('C:\\is\\alt\\a.dxf');
  const yol = doc.blocks.get('PLAN')._xref.path; assert.match(yol, /^\.\.[\\/]plan\.dxf$/);
  settleSide(doc); assert.equal(doc.undoStack.length, 2, labels(W).join(' | '));
  W.go('U'); assert.equal(doc.layers.get('DUVAR').color, '#ff0000'); W.go('U'); assert.equal(doc.undoStack.length, 0);
  assert.equal(doc.blocks.get('PLAN')._xref.path, yol); assert.ok(doc.blocks.get('PLAN').entities.length); assert.ok(doc.layers.has('PLAN|DUVAR'));
});

test('hesap penceresinde yeni yazılan değer, iş biter bitmez basılan Ctrl+Z ile de geri alınır; sekmenin yeniden oluşturduğu ayar Yinele\'ye engel olmaz', async () => {
  const W = await prepared(), ext = () => W.project.ext?.yeniayar;
  settleSide(W.doc);
  extData('yeniayar', { saat: 8760 }).saat = 7; await settle(); settleSide(W.doc);
  assert.equal(W.doc.undoStack.length, 1);
  W.doc.undo(); assert.equal(ext(), undefined);
  extData('yeniayar', { saat: 8760 }); await settle(); settleSide(W.doc); assert.equal(W.doc.redoStack.length, 1);
  W.doc.redo(); assert.equal(ext().saat, 7);
});
