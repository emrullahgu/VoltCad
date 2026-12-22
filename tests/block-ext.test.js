// Ü3.9 bloklar eklentisi (src/ext/blocks.js): kayıtlar, X kancası, BEDIT gizleme süzgeci ve oturum akışı (DOM'suz sahte ana makine)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registry, setHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { explodeEntity } from '../src/modify.js';
import { resolveCommand } from '../src/editor.js';
import { classifyCommand } from '../src/review/mode.js';
import { makeAttdef } from '../src/block/core.js';
const ext = await import('../src/ext/blocks.js');

const line = (x0, y0, x1, y1) => ({ type: 'LINE', layer: '0', startPoint: { x: x0, y: y0, z: 0 }, endPoint: { x: x1, y: y1, z: 0 } });
function host(doc) {
  const msgs = [];
  const ed = { doc, sel: new Set(), currentLayer: '0', newEntityProps: () => ({ layer: '0', colorIndex: 256, lineType: '', isVisible: true }), selectionChanged() {}, run() {} };
  setHost({ editor: ed, get doc() { return doc; }, modelDoc: doc, app: { message: (s) => msgs.push(s) }, toast: (s) => msgs.push(s), renderer: { request() {}, zoomBox() {} } });
  return { ed, msgs };
}

test('Komutlar kayıtlı, iç adlar inceleme modunda sınıflı (yasak)', () => {
  for (const [alias, name] of [['BLOCKDLG', 'blockdlg'], ['INSERTDLG', 'insertdlg'], ['ATTDEF', 'attdef'], ['EATTEDIT', 'eattedit'], ['BATTMAN', 'battman'], ['ATTSYNC', 'attsync'],
    ['BEDIT', 'bedit'], ['BSAVE', 'bsave'], ['BCLOSE', 'bclose'], ['WBLOCK', 'wblock'], ['W', 'wblock'], ['PURGEDLG', 'purgedlg'], ['AUDIT', 'audit'], ['BLOCKPROPS', 'blockprops']]) {
    assert.equal(resolveCommand(alias), name, alias);
    assert.equal(typeof registry.actions[name], 'function', name);
    assert.equal(classifyCommand(name), 'deny', name);
  }
  assert.ok(registry.tabs.some((x) => x.key === 'blocks'));
});

test('Parçalanamaz blok: X / EXPLODE parçalamaz; diğer bloklar çekirdekle parçalanır', () => {
  const d = new CadDocument();
  d.blocks.set('P', { name: 'P', basePoint: { x: 0, y: 0 }, entities: [line(0, 0, 1, 0)], explodable: false });
  d.blocks.set('Q', { name: 'Q', basePoint: { x: 0, y: 0 }, entities: [line(0, 0, 1, 0)] });
  const ins = (name) => ({ type: 'INSERT', layer: '0', name, insertionPoint: { x: 0, y: 0 }, xScale: 1, yScale: 1, rotation: 0 });
  assert.deepEqual(explodeEntity(d, ins('P')), []);
  assert.equal(explodeEntity(d, ins('Q')).length, 1);
});

test('BEDIT oturumu: eklemeler gizlenir, BSAVE tanımı yazar ve gizlemeyi kaldırır; geri alma oturumu geri getirir', () => {
  const d = new CadDocument();
  d.blocks.set('B', { name: 'B', basePoint: { x: 0, y: 0, z: 0 }, entities: [line(0, 0, 10, 0), makeAttdef({ tag: 'T', pt: [0, 1] })] });
  const [insId] = d.addEntities('i', [{ type: 'INSERT', layer: '0', name: 'B', insertionPoint: { x: 50, y: 0 }, xScale: 1, yScale: 1, rotation: 0 }]);
  const { ed } = host(d);
  assert.ok(d.items.get(insId).prims.length > 0);
  assert.equal(ext._startBedit(ed, 'B', d.items.get(insId).e, insId), true);
  assert.equal(ext.beditSession().name, 'B');
  assert.equal(d.items.get(insId).prims.length, 0, 'düzenlenen bloğun eklemesi gizli');
  assert.equal(ext._startBedit(ed, 'B'), false, 'ikinci oturum açılmaz');
  const copyId = [...ed.sel][0];
  d.modifyIds('uzat', [copyId], (e) => { e.endPoint = { x: 80, y: 0, z: 0 }; return e; });
  assert.equal(ext._bsave(ed), true);
  assert.equal(ext.beditSession(), null);
  assert.equal(d.blocks.get('B').entities[0].endPoint.x, 30);
  assert.ok(d.items.get(insId).prims.length > 0, 'gizleme kalktı');
  assert.deepEqual([...d.items.keys()], [insId]);
  d.undo(); // BSAVE geri alınır → oturum geri gelir
  assert.equal(ext.beditSession()?.name, 'B');
  assert.equal(d.blocks.get('B').entities[0].endPoint.x, 10);
  d.undo(); // uzatma
  d.undo(); // oturum başlangıcı → kapanır
  assert.equal(ext.beditSession(), null);
  assert.deepEqual([...d.items.keys()], [insId]);
  assert.ok(d.items.get(insId).prims.length > 0);
});

test('INSERT yerleştirme: öznitelik değerleri ve birim çevirme', () => {
  const d = new CadDocument(); d.units = 4;
  d.blocks.set('M', { name: 'M', basePoint: { x: 0, y: 0 }, units: 5, entities: [line(0, 0, 1, 0), makeAttdef({ tag: 'NO', value: '?', pt: [0, 1] })] });
  const { ed } = host(d);
  assert.equal(ext._placeOne(ed, { name: 'M', sx: 1, sy: 1, sz: 1, uniform: true, rotDeg: 90, explode: false, unitScale: true, values: { NO: 'P1' } }, [5, 5]), true);
  const e = [...d.items.values()][0].e;
  assert.equal(e.xScale, 10); // cm → mm
  assert.ok(Math.abs(e.rotation - Math.PI / 2) < 1e-12);
  assert.equal(e.attribs[0].text, 'P1');
  assert.equal([...ed.sel].length, 1);
});
