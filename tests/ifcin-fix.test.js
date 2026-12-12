// IFC içe aktarma (ifcin) inceleme düzeltmeleri: ODAUF / ODAYUZEY'in çizimde ODA yokken getRooms'a (IFC mahallerine)
// düşmesi, IFCKALDIR geri alındığında model kaydının da geri gelmesi, oda kimliklerinde model kimliği. Sahte ana makine.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registry, setHost, getRooms } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { sampleIfc } from '../src/ifc/sample.js';
import { roomsFromSummary, spaceRoomInput, roomId, ROOM_ID_PREFIX } from '../src/ifc/spaces.js';
import { loadIfc, cutStorey, removeModel, ifcState } from '../src/ext/ifc.js';
import '../src/ext/room.js';

function node(tag, attrs, ...kids) {
  return { tag, attrs: attrs || {}, style: {}, value: attrs?.value ?? '', checked: !!attrs?.checked, kids: kids.flat().filter((k) => k != null),
    replaceChildren(...k) { this.kids = k.flat().filter((x) => x != null); }, append(...k) { this.kids.push(...k.flat().filter((x) => x != null)); } };
}
const textOf = (n) => (n == null ? '' : typeof n === 'string' ? n : [...(n.kids || []), ...(n.items || [])].map(textOf).join(''));

function setup() {
  const doc = new CadDocument();
  doc.units = 4;
  const msgs = [], dlgs = [];
  const app = { message: (m, bad) => msgs.push([m, !!bad]) };
  const ed = { doc, sel: new Set(), app };
  const H = {
    app, editor: ed, get doc() { return doc; }, get modelDoc() { return doc; }, h: node, toast: () => {}, fmt: (v, d = 2) => (+v).toFixed(d),
    project: () => ({ ext: {} }), saveProject: () => {}, unitMm: () => 1, renderLayers: () => {},
    openDlg: (build) => new Promise((resolve) => {
      const f = { items: [], append(...x) { this.items.push(...x.flat().filter((k) => k != null)); } };
      let done = false;
      build(f, (v) => { if (!done) { done = true; resolve(v); } }, () => {});
      dlgs.push(f);
      if (!done) { done = true; resolve(null); }
    }),
  };
  setHost(H);
  return { doc, ed, app, msgs, dlgs };
}
const bytes = () => new TextEncoder().encode(sampleIfc({ schema: 'IFC4', unit: 'mm' }).text);
const ifcEnts = (doc) => [...doc.items.values()].map((it) => it.e).filter((e) => e._ifc);

test('ODAUF / ODAYUZEY: çizimde ODA yokken IFC mahallerini (getRooms) kullanır', async () => {
  const { doc, ed, app, msgs, dlgs } = setup();
  const m = await loadIfc('ornek.ifc', bytes());
  await cutStorey(m, { storey: m.summary.storeys[0].gid });
  assert.equal(getRooms({ doc }).filter((r) => r.id.startsWith(ROOM_ID_PREFIX)).length, 3);
  registry.actions.roomuf(ed, app);
  assert.ok(!msgs.some(([t]) => /Çizimde oda yok/.test(t)), msgs.map((x) => x[0]).join(' | '));
  assert.equal(dlgs.length, 1, 'ODAUF diyaloğu açılır');
  const txt = textOf({ kids: dlgs[0].items });
  assert.match(txt, /Z03 Toplantı Odası/);
  msgs.length = 0;
  await registry.actions.roomsurf(ed, app);
  assert.ok(!msgs.some(([t]) => /Çizimde oda yok/.test(t)), 'ODAYUZEY de IFC odalarını görür');
  assert.match(textOf({ kids: dlgs[1].items }), /3 oda/);
  // IFC odası yoksa eski ileti
  removeModel(m);
  msgs.length = 0;
  registry.actions.roomuf(ed, app);
  assert.ok(msgs.some(([t, bad]) => /Çizimde oda yok/.test(t) && bad));
});

test('IFCKALDIR geri alınınca model kaydı da geri gelir; yinele yeniden kaldırır', async () => {
  const { doc } = setup();
  const m = await loadIfc('ornek.ifc', bytes());
  await cutStorey(m, { storey: m.summary.storeys[0].gid });
  const n = ifcEnts(doc).length;
  assert.ok(n > 0);
  assert.equal(removeModel(m), n);
  assert.equal(ifcState(doc).models.length, 0);
  assert.equal(getRooms({ doc }).filter((r) => r.id.startsWith(ROOM_ID_PREFIX)).length, 0);
  doc.undo();
  assert.equal(ifcEnts(doc).length, n);
  assert.equal(ifcState(doc).models.length, 1, 'model kaydı geri alındı');
  assert.equal(ifcState(doc).models[0], m);
  assert.equal(getRooms({ doc }).filter((r) => r.id.startsWith(ROOM_ID_PREFIX)).length, 3, 'odalar da geri gelir');
  await assert.rejects(() => cutStorey(m, { storey: m.summary.storeys[1].gid }), /IFCYENILE/, '3B ağ bırakıldı');
  doc.redo();
  assert.equal(ifcEnts(doc).length, 0);
  assert.equal(ifcState(doc).models.length, 0);
  // kaldırma yeniden geri alınıp yeniden kaldırılabilir (yetim nesne kalmaz)
  doc.undo();
  assert.equal(removeModel(ifcState(doc).models[0]), n);
  assert.equal(ifcEnts(doc).length, 0);
  // altlığı olmayan model de geri alınabilir
  const m2 = await loadIfc('ornek.ifc', bytes());
  assert.equal(removeModel(m2), 0);
  assert.equal(ifcState(doc).models.length, 0);
  doc.undo();
  assert.deepEqual(ifcState(doc).models.map((x) => x.id), [m2.id]);
});

test('oda kimliği model kimliğini içerir: aynı dosya iki model olarak yüklenince kimlikler çakışmaz', async () => {
  const { doc } = setup();
  const a = await loadIfc('ornek.ifc', bytes());
  const b = await loadIfc('ornek.ifc', bytes());
  assert.notEqual(a.id, b.id);
  const z0 = a.summary.storeys[0].gid;
  await cutStorey(a, { storey: z0 });
  await cutStorey(b, { storey: z0 });
  const ids = getRooms({ doc }).filter((r) => r.id.startsWith(ROOM_ID_PREFIX)).map((r) => r.id);
  assert.equal(ids.length, 6);
  assert.equal(new Set(ids).size, 6, 'kimlikler benzersiz');
  assert.ok(ids.every((id) => id.startsWith(`${ROOM_ID_PREFIX}${a.id}:`) || id.startsWith(`${ROOM_ID_PREFIX}${b.id}:`)));
  // saf işlev: model verilmezse eski biçim
  const sp = a.summary.spaces.find((s) => s.storey === z0);
  assert.equal(roomId(sp.gid), ROOM_ID_PREFIX + sp.gid);
  assert.equal(roomId(sp.gid, 'm1'), `${ROOM_ID_PREFIX}m1:${sp.gid}`);
  assert.equal(spaceRoomInput(sp, { model: 'm1' }).input.id, `${ROOM_ID_PREFIX}m1:${sp.gid}`);
  assert.ok(roomsFromSummary(a.summary, { model: 'm1', storeys: [z0] }).every((r) => r.room.id.startsWith(`${ROOM_ID_PREFIX}m1:`)));
});
