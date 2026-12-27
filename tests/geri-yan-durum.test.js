// Nesne dışı durum (katman, değişken, çizim ayarı, pano projesi) komutla birlikte geri alınır: src/sidestate.js
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { prepared, release, settle } from './_geri-duzenek.js';
import { settleSide } from '../src/sidestate.js';
import { SYSVARS } from '../src/sysvars.js';
import { registry } from '../src/ext-api.js';
import { importBytes } from '../src/ext/ifc.js';
import { sampleIfc } from '../src/ifc/sample.js';

after(release);
const lines = (W) => W.all('LINE').length;

test('birkaç nesne ekleyen komutun açtığı katman, son nesneyle değil komutla birlikte gider ve geri gelir', async () => {
  const W = await prepared(), n = W.doc.items.size;
  W.go('YKUC', '0,0', '3', '50,0', '3', ''); W.ed.cancel(true);
  assert.ok(W.doc.items.size > n + 1 && W.doc.layers.has('YK-CUBUK'));
  assert.equal(W.doc.undoStack.length, 1);
  W.go('U'); assert.equal(W.doc.items.size, n); assert.equal(W.doc.layers.has('YK-CUBUK'), false);
  W.go('REDO'); assert.ok(W.doc.items.size > n + 1 && W.doc.layers.has('YK-CUBUK'));
});

test('süren komutta Geri al, komutun açtığı katmanı silmez; komut geri alınınca katman gider', async () => {
  const W = await prepared(), n = lines(W);
  W.go('L', '0,0', '9,0'); W.doc.addLayer('YENI', '#ff0000');
  W.go('U'); assert.equal(lines(W), n); assert.ok(W.doc.layers.has('YENI'));
  W.go('9,9', ''); assert.equal(lines(W), n + 1); assert.equal(W.doc.undoStack.length, 1);
  W.go('U'); assert.equal(lines(W), n); assert.equal(W.doc.layers.has('YENI'), false);
});

test('adım açmadan değişen katman kendi adımıdır: birleşmiş önceki komut geri alınmaz', async () => {
  const W = await prepared(), n = lines(W);
  W.go('L', '0,0', '9,0', '9,9', '');
  W.doc.layers.get('DUVAR').color = '#00ffff';
  W.go('U'); assert.equal(W.doc.layers.get('DUVAR').color, '#ff0000'); assert.equal(lines(W), n + 2);
  W.go('U'); assert.equal(lines(W), n);
  W.go('REDO', 'REDO'); assert.equal(W.doc.layers.get('DUVAR').color, '#00ffff'); assert.equal(lines(W), n + 2);
});

test('yakınlaştırma geri alma adımı açmaz (kendiliğinden yazı yüksekliği değişse de)', async () => {
  const W = await prepared();
  W.go('L', '0,0', '9,0', '');
  W.app.renderer.view.s = 7; W.go('REGEN');
  assert.equal(W.doc.undoStack.length, 1);
});

test('kendi kancası ekleme yapan adım yinelenince iki kez eklenmez', async () => {
  const W = await prepared(), { doc } = W;
  settleSide(doc);
  const r = { id: 'r1', name: 'A', cables: [] }, L = () => (doc.vcErc ||= {}), put = () => { L()['IN|IN'] = (L()['IN|IN'] || 0) + 1; }, cut = () => { delete doc.vcErc; };
  const hook = { key: 'erc', save: (d) => d.vcErc, load: (d, v) => { if (v) d.vcErc = v; else delete d.vcErc; } }, i = registry.nativeHooks.findIndex((k) => k.key === 'erc'), old = registry.nativeHooks[i];
  registry.nativeHooks[i] = hook;
  try {
    put(); doc.commit(r.name, [], { undo: cut, redo: put }); settleSide(doc);
    doc.undo(); assert.equal(doc.vcErc, undefined);
    doc.redo(); assert.deepEqual(doc.vcErc, { 'IN|IN': 1 });
  } finally { registry.nativeHooks[i] = old; }
});

test('pano projesi: geri al değişen alanı yazar, sonradan elle değişen alana dokunmaz ve bunu söyler', async () => {
  const W = await prepared(), P = W.project, c = P.list[1].circuits[0];
  settleSide(W.doc);
  c.P = 5; c.desc = 'Salon'; settleSide(W.doc);
  assert.equal(W.doc.undoStack.length, 1);
  W.doc.undo(); assert.deepEqual([c.P, c.desc], [1.2, 'Aydınlatma']);
  W.doc.redo(); assert.deepEqual([c.P, c.desc], [5, 'Salon']);
  assert.equal(P.list[1].circuits[0], c, 'açık pencerenin tuttuğu kayıt aynı nesnedir');
  const op = W.doc.undoStack[0];
  c.P = 7; settleSide(W.doc);
  op.hooks.undo(); assert.deepEqual([c.P, c.desc], [7, 'Aydınlatma']);
  assert.match(W.msg, /1 proje alanı/);
});

test('silinip geri gelen alanın sırası değişse de önceki adımlar geri alınır', async () => {
  const W = await prepared();
  settleSide(W.doc);
  W.project.ext = { deneme: { a: 1, b: { x: 1, y: 2 } } }; settleSide(W.doc);
  delete W.project.ext.deneme.b; settleSide(W.doc);
  W.project.ext.deneme.b = { y: 2, x: 1 }; delete W.project.ext.deneme.a; settleSide(W.doc);
  for (let i = 0; i < 3; i++) W.doc.undo();
  assert.equal(W.project.ext.deneme, undefined);
});

test('yeni paftanın açtığı PENCERE katmanı paftanın adımındadır: boş pafta geri alınabilir', async () => {
  const W = await prepared();
  W.go('LAYOUT', 'N', 'P9'); await settle(); W.ed.cancel(true); settleSide(W.ed.doc);
  assert.equal(W.doc.layouts.length, 2);
  W.app.setLayout(-1); W.go('U');
  assert.equal(W.doc.layouts.length, 1); assert.equal(W.doc.layers.has('PENCERE'), false);
});

test('sekme değişimi: başka sekmede değişen oturum değişkeni bu çizimde adım açmaz', async () => {
  const W = await prepared();
  settleSide(W.doc);
  SYSVARS.set('FILLETRAD', SYSVARS.get('FILLETRAD', { editor: W.ed, app: W.app, doc: W.doc }) + 3);
  W.doc.emit('load', { switch: true });
  settleSide(W.doc);
  assert.equal(W.doc.undoStack.length, 0);
});

test('IFC modeli eklemek geri alınabilir: Ctrl+Z önceki çizim adımına dokunmaz', async () => {
  const W = await prepared(), n = lines(W);
  W.go('L', '0,0', '9,0', '');
  importBytes('a.ifc', new TextEncoder().encode(sampleIfc().text)).catch(() => {});
  for (let i = 0; i < 200 && !W.doc._ifc?.models.length; i++) await settle();
  assert.equal(W.doc._ifc.models.length, 1);
  W.go('U'); assert.equal(W.doc._ifc.models.length, 0); assert.equal(W.doc.layers.has('IFC-3B'), false); assert.equal(lines(W), n + 1);
  W.go('REDO'); assert.equal(W.doc._ifc.models.length, 1);
});

test('geçerli katman değişikliği kendi adımıdır; geri alınan komutun katmanı geçerliyse 0 olur', async () => {
  const W = await prepared(), n = W.doc.items.size;
  W.go('YKUC', '0,0', '3', ''); W.ed.cancel(true);
  W.ed.currentLayer = 'YK-CUBUK';
  W.go('U'); assert.equal(W.ed.currentLayer, '0'); assert.ok(W.doc.items.size > n);
  W.ed.currentLayer = 'YK-CUBUK'; registry.sideState.accept(W.doc); // adımsız değişti (ortak çalışma)
  W.go('U'); assert.equal(W.doc.items.size, n); assert.equal(W.doc.layers.has('YK-CUBUK'), false); assert.equal(W.ed.currentLayer, '0');
});
