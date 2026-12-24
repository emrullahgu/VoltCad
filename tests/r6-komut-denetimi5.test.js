// Komut denetimi incelemesi: gizli nesne çıktısı, belge yeniden kullanımı, OOPS sırası, şeffaf komut, büyük kopya, TIME ve VIEW okuma.
// Belge: docs/features/komut-denetimi.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { LibreDwg, Dwg_File_Type, Dwg_Object_Type } from '@mlightcad/libredwg-web';
import { parseDrawing as parseCore } from '../src/parsecore.js';
import { CadDocument } from '../src/document.js';
import { Editor } from '../src/editor.js';
import { gv } from '../src/cmdvars.js';
import { exportSvg } from '../src/exporters.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { keywordConflicts, matchKeyword, normKw } from '../src/prompt.js';
import { X2_SETS } from '../src/commands/express2.js';
import { TC_SETS, timeOf, timeText, editMs, julian } from '../src/ext/cmdparity.js';
import { flattenEntity } from '../src/ext/cmdparity2.js';
import '../src/ext/editcmds.js';
import '../src/ext/cmdparity3.js';
import '../src/ext/cmdparity4.js';
import '../src/ext/views.js';
import '../src/ext/actrec.js';
import '../src/ext/dxfcompat.js';
import '../src/ext/dxfpass.js';
import '../src/ext/dxfpatch.js';

const B = { layer: '0', colorIndex: 256 };
const line = (a, b, c, d, o = {}) => ({ type: 'LINE', ...B, startPoint: { x: a, y: b, z: 0 }, endPoint: { x: c, y: d, z: 0 }, ...o });
const text = (s, x, y) => ({ type: 'TEXT', ...B, text: s, startPoint: { x, y }, textHeight: 2, rotation: 0, xScale: 1, halign: 0, valign: 0, styleName: 'STANDARD' });
function rig(ents = []) {
  const doc = new CadDocument(), ids = ents.length ? doc.addEntities('x', ents) : [], msgs = [];
  const renderer = { canvas: { addEventListener() {} }, selection: new Set(), view: { s: 10, cx: 0, cy: 0 }, W: 800, H: 600, viewRect: () => [-1000, -1000, 1000, 1000], toScreen: (x, y) => [x, y], toWorld: (x, y) => [x, y], request() {}, requestOverlay() {}, zoomExtents() {}, zoomBox() {} };
  const ed = new Editor({ renderer, doc, message: (m, e) => msgs.push([m, !!e]), prompt() {}, onTool() {} });
  const R = { ed, doc, ids, msgs, go(...q) { for (const s of q) { if (typeof s === 'string') ed.input(s); else ed.tool.onPoint(s); } return R; }, sel(...l) { ed.sel.clear(); for (const i of l) ed.sel.add(i); return R; }, all: () => doc.order.map((id) => doc.items.get(id).e) };
  return R;
}
let lib = null;
async function open(name, data) {
  lib ||= await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
  const buf = data ?? fs.readFileSync(new URL('../samples/' + name, import.meta.url)), doc = new CadDocument();
  doc.load(parseCore(lib, { Dwg_File_Type, Dwg_Object_Type }, name, buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length)), name);
  return doc;
}

test('HIDEOBJECTS: gizli nesne SVG çıktısına girmez', () => {
  const R = rig([line(0, 0, 1, 1), line(5, 5, 6, 9)]), n = () => (exportSvg(R.doc).match(/M/g) || []).length;
  const all = n(); R.sel(R.ids[1]).go('HIDEOBJECTS'); assert.equal(n(), all - 1);
});

test('belge yeniden yüklenince önceki çizimin gizlenenleri, silinenleri ve süresi taşınmaz', () => {
  const R = rig([line(0, 0, 1, 1), line(2, 2, 3, 3)]);
  R.sel(R.ids[0]).go('ERASE'); R.sel(R.ids[1]).go('HIDEOBJECTS'); timeOf(R.doc).acc = 9e6;
  const other = JSON.parse(JSON.stringify(rig([line(7, 7, 8, 8)]).doc.toNative())); delete other.docExt.time;
  R.doc.loadNative(other, 'b.vcad');
  assert.equal(R.doc._isoHidden, null); assert.ok(editMs(timeOf(R.doc)) < 5000);
  R.go('OOPS'); assert.equal(R.doc.order.length, 1, 'eski çizimin nesnesi yeni çizime girmez');
});

test('OOPS: nesneler çizim sırasındaki yerine döner; kısa ve toplu silmede aynı', () => {
  for (const n of [5, 200]) {
    const R = rig(Array.from({ length: n }, (_, i) => line(i, 0, i, 1))), was = [...R.doc.order];
    R.sel(...R.ids.filter((_, i) => i % 2 === 0)).go('ERASE'); R.go('OOPS'); assert.deepEqual(R.doc.order, was, String(n));
    R.doc.undo(); assert.equal(R.doc.order.length, Math.floor(n / 2));
  }
});

test('OOPS: ERASE adımına kancanın eklediği değişiklik engellemez; tanımı silinen blok geri gelmez', async () => {
  const { registry } = await import('../src/ext-api.js'), R = rig([line(0, 0, 1, 1), line(2, 2, 3, 3)]);
  const hook = { after: (doc, ch) => (ch.some((c) => !c.after) ? [{ id: R.ids[1], before: line(2, 2, 3, 3), after: line(2, 2, 4, 4) }] : []) };
  (registry.txHooks ||= []).push(hook);
  try { R.sel(R.ids[0]).go('ERASE'); } finally { registry.txHooks.splice(registry.txHooks.indexOf(hook), 1); }
  R.go('OOPS'); assert.ok(R.doc.items.has(R.ids[0]));
  R.doc.blocks.set('B1', { name: 'B1', basePoint: { x: 0, y: 0, z: 0 }, entities: [line(0, 0, 1, 1)] });
  const [ins] = R.doc.addEntities('i', [{ type: 'INSERT', ...B, name: 'B1', insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 }]);
  R.sel(ins).go('ERASE'); R.doc.blocks.delete('B1'); R.go('OOPS');
  assert.ok(!R.doc.items.has(ins)); assert.ok(R.msgs.at(-1)[1]);
});

test('ADDSELECTED: şeffaf komut arada çalışsa da kaynak özellikleri kalır, sonra sızmaz', () => {
  const R = rig([line(0, 0, 1, 1, { layer: 'K' })]);
  R.sel(R.ids[0]).go('ADDSELECTED', '10,10', "'ZOOM"); R.ed.newEntityProps(); R.go('E', '20,20', '');
  assert.equal(R.all().at(-1).layer, 'K'); assert.equal(R.ed.newEntityProps().layer, '0');
});

test('COPYM: aşırı büyük kopya reddedilir; Dizi satır × sütun', () => {
  const R = rig(Array.from({ length: 300 }, (_, i) => line(i, 0, i, 1)));
  R.sel(...R.ids).go('COPYM', '0,0', 'D', '100,0', '32767'); assert.equal(R.doc.order.length, 300); assert.ok(R.msgs.some(([, e]) => e)); R.ed.cancel();
  const Q = rig([line(0, 0, 1, 0)]); Q.sel(...Q.ids).go('COPYM', '0,0', 'A', '2', '3', '5', '-7', 'X');
  assert.deepEqual(Q.all().map((e) => [e.startPoint.x + 0, e.startPoint.y + 0]).sort((a, b) => a[1] - b[1] || b[0] - a[0]), [[0, 0], [-7, 0], [-14, 0], [0, 5], [-7, 5], [-14, 5]]);
  assert.equal(Q.doc.undoStack.length, 2, 'tek adım');
});

test('TCOUNT: Bul ve değiştir yalnız eşleşen yazıları numaralar', () => {
  const R = rig([text('P-#', 0, 0), text('boş', 5, 0), text('S-#', 9, 0)]);
  R.sel(...R.ids).go('TCOUNT', 'X', '3,1', 'F', '#'); assert.deepEqual(R.all().map((e) => e.text), ['P-3', 'boş', 'S-4']); assert.equal(R.ed.tool, null);
  for (const set of [...X2_SETS, ...TC_SETS]) { assert.deepEqual(keywordConflicts(set), []); for (const k of set) for (const lang of ['tr', 'en']) assert.equal(matchKeyword(normKw(k).enA, set, { lang })?.id, normKw(k).id, `${lang} ${k.key}`); }
});

test('FLATTEN: öznitelik kotu ve kalınlığı da sıfırlanır', () => {
  const f = flattenEntity({ type: 'INSERT', ...B, name: 'A', insertionPoint: { x: 0, y: 0, z: 0 }, attribs: [{ type: 'ATTRIB', elevation: 4, text: { text: 'a', startPoint: { x: 1, y: 1, z: 9 }, thickness: 3 } }] });
  assert.deepEqual([f.attribs[0].elevation, f.attribs[0].text.thickness, f.attribs[0].text.startPoint.z], [0, 0, 0]);
});

test('SCREENSIZE nokta; LIMMIN / LIMMAX yazılabilir', () => {
  const R = rig(); assert.deepEqual(gv(R.ed, 'SCREENSIZE'), [800, 600]);
  R.go('LIMMAX', '841,594'); assert.deepEqual(gv(R.ed, 'LIMMAX'), [841, 594]); assert.deepEqual(gv(R.ed, 'LIMMIN'), [0, 0]); assert.deepEqual(R.doc.header.LIMMAX, { x: 841, y: 594 });
});

test('TIME: DXF ve DWG başlığındaki tarih okunur; yeni çizimin tarihi bilinir; VoltCAD şablon tarihi gerçek sayılmaz', async () => {
  const d = await open('example_2000.dxf'), q = timeOf(d);
  assert.ok(q.known); assert.ok(Math.abs(julian(q.created) - 2454762.899421296) < 2e-8); assert.ok(Math.abs(julian(q.updated) - 2459037.485694445) < 2e-8);
  assert.ok(timeOf(await open('example_2000.dwg')).known);
  assert.equal(timeOf(await open('a.dxf', Buffer.from(writeDxf2004(rig([line(0, 0, 1, 1)]).doc)))).known, false);
  const n = new CadDocument(); n.load({ layers: [{ name: '0', colorIndex: 7 }], blocks: [], entities: [], header: { INSUNITS: 4 } }, 'yeni'); assert.ok(timeOf(n).known); assert.doesNotMatch(timeText(n), /bilinmiyor/);
});

test('VIEW: DWG dosyasındaki görünüm okunur ve aynı çizimin DXF kaydıyla eşleşir', async () => {
  const a = (await open('example_2000.dwg')).views.get('TEST'), b = (await open('example_2000.dxf')).views.get('TEST');
  for (const k of ['w', 'h', 'cx', 'cy', 'twist', 'lens']) assert.ok(Math.abs(a[k] - b[k]) < 1e-6 * Math.max(1, Math.abs(b[k])), `${k}: ${a[k]} ≈ ${b[k]}`);
  assert.deepEqual([a.dir, a.target, a.paper], [b.dir, b.target, b.paper]);
});

test('FILL kapalı ve QTEXT açık .vcad dosyasında saklanır; varsayılan değer dosyaya yazılmaz', () => {
  const R = rig([line(0, 0, 1, 1)]); assert.equal(R.doc.toNative().docExt.actrec?.sysvars?.FILLMODE, undefined);
  R.go('FILL', 'OFF'); R.go('QTEXT', 'ON');
  const d = new CadDocument(); d.loadNative(JSON.parse(JSON.stringify(R.doc.toNative())), 'x.vcad');
  assert.deepEqual([d.header.FILLMODE, d.header.QTEXTMODE], [0, 1]);
});
