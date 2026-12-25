// r6-blok — paletten eklemede öznitelik penceresi, RENAME penceresi; dosya: eklemesiz blok tanımı ve yeniden adlandırılan
// tablo kayıtları kaynak DXF yaması (dxf/patchwriter.js) ile kaybolmaz.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { installDom, makeHost, h } from './_dom.js';

const { body } = installDom();
const every = globalThis.setInterval; // değişken yoklaması (actrec.js startPolling) sınama sürecini açık tutmasın
globalThis.setInterval = (...x) => { const id = every(...x); id.unref?.(); return id; };
const { LibreDwg, Dwg_File_Type, Dwg_Object_Type } = await import('@mlightcad/libredwg-web');
const { parseDrawing } = await import('../src/parsecore.js');
const { CadDocument } = await import('../src/document.js');
const { writeDxf2004 } = await import('../src/dxf2004.js');
const PW = await import('../src/dxf/patchwriter.js');
const { parseSource, sourceTables } = await import('../src/dxf/sourcedoc.js');
for (const m of ['dxfcompat', 'dxfpass', 'dxfpatch', 'dimstyle', 'actrec', 'xref', 'vcad2']) await import(`../src/ext/${m}.js`);
const { renameInDrawing } = await import('../src/block/rename.js');
const { makeAttdef } = await import('../src/block/core.js');
const { setHost } = await import('../src/ext-api.js');
const { SYSVARS } = await import('../src/sysvars.js');
const { Editor } = await import('../src/editor.js');
const C = await import('../src/ext/contentsrc.js');
await import('../src/ext/blockcmds.js');

const lib = await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
const open = (txt) => { const b = Buffer.from(txt, 'latin1'), d = new CadDocument(); d.load(parseDrawing(lib, { Dwg_File_Type, Dwg_Object_Type }, 'k.dxf', b.buffer.slice(b.byteOffset, b.byteOffset + b.length)), 'k'); return d; };
const sample = (f) => open(fs.readFileSync(new URL(`../samples/${f}`, import.meta.url), 'latin1'));
const names = (txt, table) => { const S = parseSource(txt), T = sourceTables(S).find((x) => x.name === table); return new Map([...T.byName].map(([k, i]) => [k, S.recs[i].h])); };
const line = () => ({ type: 'LINE', layer: '0', colorIndex: 256, startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 1, y: 0, z: 0 } });
const tick = () => new Promise((r) => setTimeout(r, 0));

test('eklemesi olmayan blok tanımı DXF kaydında kaybolmaz (yalnız PURGE siler); anonim blok yazılmaz', () => {
  const d = new CadDocument();
  for (const [n, e] of [['IC', [line()]], ['KULLANILMAYAN', [line(), { type: 'INSERT', layer: '0', name: 'IC', insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 }]], ['*U7', [line()]]]) d.blocks.set(n, { name: n, basePoint: { x: 0, y: 0, z: 0 }, entities: e });
  const back = open(writeDxf2004(d));
  assert.equal(back.blocks.get('KULLANILMAYAN')?.entities.length, 2); assert.ok(back.blocks.has('IC')); assert.ok(!back.blocks.has('*U7'));
});

test('RENAME sonrası yama: çizgi tipi ve yazı stili kaynak kaydında (aynı tutamaç) yeni adı alır, eski ad kalmaz; blok eklemeleri izler', () => {
  let d = sample('layout_test.dxf');
  const was = names(d._srcDxf.text, 'STYLE');
  assert.equal(renameInDrawing({ model: d }, 'textStyles', 'OpenSansCondensed-Light', 'Notlar').error, undefined); // başlıktaki $TEXTSTYLE bu stile başvurur
  let out = writeDxf2004(d), now = names(out, 'STYLE');
  assert.equal(PW.lastPatchReport.mode, 'patch');
  assert.ok(!now.has('OPENSANSCONDENSED-LIGHT')); assert.equal(now.get('NOTLAR'), was.get('OPENSANSCONDENSED-LIGHT')); assert.equal(now.size, was.size);
  d = sample('example_2000.dxf');
  const n0 = [...d.items.values()].filter((it) => it.e.type === 'INSERT' && it.e.name === 'bloko').length;
  renameInDrawing({ model: d }, 'blocks', 'BLOKO', 'Kapı 90');
  const back = open(writeDxf2004(d));
  assert.ok(back.blocks.has('Kapı 90')); assert.ok(!back.blocks.has('bloko')); assert.equal([...back.items.values()].filter((it) => it.e.name === 'Kapı 90').length, n0); assert.ok(n0 > 0);
});

function host(doc, answer) {
  for (const n of ['ATTREQ', 'ATTDIA']) SYSVARS.set(n, 1);
  const renderer = { canvas: { addEventListener() {} }, selection: new Set(), view: { s: 1, cx: 0, cy: 0 }, W: 800, H: 600, request() {}, requestOverlay() {}, toWorld: (x, y) => [x, y], toScreen: (x, y) => [x, y], viewRect: () => [0, 0, 1, 1] };
  const ed = new Editor({ doc, renderer, message() {}, prompt() {}, onTool() {}, onSelection() {} });
  setHost(makeHost(doc, ed, { renderer, openDlg: (build) => new Promise((res) => { const f = h('form'); body.replaceChildren(f); build(f, res, () => {}); answer(f); }) }));
  return ed;
}
const btn = (f, s) => f.querySelectorAll('button').find((b) => b.textContent === s);

test('paletten öznitelikli blok: değer penceresi açılır; Vazgeç eklemeyi iptal eder; ATTDIA 0 komut satırından sorar', async () => {
  const doc = new CadDocument();
  doc.blocks.set('A', { name: 'A', basePoint: { x: 0, y: 0, z: 0 }, entities: [line(), makeAttdef({ tag: 'NO', prompt: 'Numara', value: '1', pt: [0, 0] })] });
  let ok = true, shown = 0;
  const ed = host(doc, (f) => { shown++; const i = f.querySelector('input'); assert.equal(i.value, '1'); i.value = '77'; i.fire('input'); btn(f, ok ? 'Tamam' : 'Vazgeç').click(); });
  assert.ok(C.placeBlock(null, 'A')); ed.tool.onPoint([5, 5]); await tick();
  const ins = () => [...doc.items.values()].map((it) => it.e);
  assert.deepEqual(ins().map((e) => e.attribs[0].text), ['77']); assert.equal(ed.tool, null);
  ok = false; C.placeBlock(null, 'A'); ed.tool.onPoint([5, 5]); await tick(); assert.equal(ins().length, 1); assert.equal(ed.tool, null);
  ok = true; C.placeBlock(null, 'A', { pickPoint: false, x: 3, y: 4 }); await tick(); assert.equal(ins().length, 2); assert.equal(ins()[1].insertionPoint.x, 3); assert.equal(shown, 3);
  SYSVARS.set('ATTDIA', 0); C.placeBlock(null, 'A'); ed.tool.onPoint([5, 5]); ed.input('9'); assert.equal(ins()[2].attribs[0].text, '9'); assert.equal(shown, 3);
  SYSVARS.set('ATTDIA', 1);
});

test('RENAME penceresi: tür seçilir, ad değişir; var olan ad pencerede hata verir', async () => {
  const doc = new CadDocument();
  for (const n of ['A', 'B']) doc.blocks.set(n, { name: n, basePoint: { x: 0, y: 0, z: 0 }, entities: [line()] });
  const ed = host(doc, (f) => {
    const [, list] = f.querySelectorAll('select'), [, neu] = f.querySelectorAll('input');
    list.value = 'A'; list.fire('change'); neu.value = 'b'; btn(f, 'Tamam').click();
    assert.match(f.querySelectorAll('p').map((p) => p.textContent).join(), /zaten var/); assert.ok(doc.blocks.has('A'));
    neu.value = 'C'; btn(f, 'Yeniden adlandır').click(); assert.deepEqual([...doc.blocks.keys()], ['C', 'B']);
    btn(f, 'Tamam').click();
  });
  ed.run('RENAME'); await tick(); doc.undo(); assert.deepEqual([...doc.blocks.keys()], ['A', 'B']);
});
