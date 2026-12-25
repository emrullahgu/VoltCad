// Beşinci bağımsız incelemede bulunan düzenleme kusurları.
import test from 'node:test';
import assert from 'node:assert/strict';
import { LibreDwg, Dwg_File_Type, Dwg_Object_Type } from '@mlightcad/libredwg-web';
import { parseDrawing } from '../src/parsecore.js';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { buildClip, encodeClip, decodeClip, planPaste, commitPaste, commitPasteBlock } from '../src/clipboard/clip.js';
import { dsState, createStyle, applyStyleToDim, currentName } from '../src/dimstyle.js';
import { wblockNative, docFromNative } from '../src/block/wblock.js';
import { installFrom } from '../src/content.js';
import { stageTables, tableTx } from '../src/tabletx.js';
import { buildMLeader, normalizeStyle, styleTable } from '../src/mleader.js';
import { applyPatternTo } from '../src/ext/hatch3.js';
import { ENT, rig, snap } from './senaryo/surucu.mjs';

const lib = await LibreDwg.create();
const quiet = (fn) => { const k = ['log', 'warn', 'error'], s = k.map((x) => console[x]); for (const x of k) console[x] = () => {}; try { return fn(); } finally { k.forEach((x, i) => { console[x] = s[i]; }); } };
const viaDxf = (doc) => quiet(() => { const d = new CadDocument(); d.load(parseDrawing(lib, { Dwg_File_Type, Dwg_Object_Type }, 'a.dxf', new TextEncoder().encode(writeDxf2004(doc)).buffer), 'a.dxf'); return d; });
const over = (clip) => decodeClip(encodeClip(clip).text); // başka pencere: yalnız metin geçer
const kopya = (o) => JSON.parse(JSON.stringify(o ?? null));

/** MIMARI stilli ölçü: 5 mm yazı, 3 mm ok, kendi yazı stili ve ok bloğu */
function kaynak() {
  const { doc } = rig(); doc.units = 4;
  const S = dsState(doc); createStyle(S.tbl, 'MIMARI');
  Object.assign(S.tbl.MIMARI, { DIMTXT: 5, DIMASZ: 3, DIMTXSTY: 'OLCUYAZI', DIMBLK: 'OKUM', DIMDEC: 1 });
  doc.textStyles.set('OLCUYAZI', { name: 'OLCUYAZI', font: 'romans.shx', widthFactor: 0.8 });
  doc.blocks.set('OKUM', { name: 'OKUM', basePoint: { x: 0, y: 0, z: 0 }, entities: [ENT.line(0, 0)] });
  const [id] = doc.addEntities('ölçü', [applyStyleToDim(ENT.dimLin(0, 0), S.tbl.MIMARI)]);
  return { doc, id };
}

test('PANO: ölçü stili, yazı stili ve ok bloğu öteki çizime ölçüyle gider; geri al siler, yinele ve kayıt korur', () => {
  const { doc: A, id } = kaynak(), B = new CadDocument(); B.units = 4;
  const once = kopya(B._dimStyles);
  commitPaste(B, planPaste(B, over(buildClip(A, [id]))), [0, 0], 'Yapıştır');
  const st = B._dimStyles?.tbl?.MIMARI;
  assert.ok(st, 'stil gelmedi');
  assert.deepEqual([st.DIMTXT, st.DIMASZ, st.DIMDEC], [5, 3, 1]);
  assert.ok(B.textStyles.has('OLCUYAZI') && B.blocks.has('OKUM'));
  assert.equal(currentName(B), 'Standard');
  B.undo(); assert.ok(!B._dimStyles?.tbl?.MIMARI && !B.blocks.has('OKUM') && !B.textStyles.has('OLCUYAZI')); assert.equal(once, null);
  B.redo(); assert.equal(B._dimStyles.tbl.MIMARI.DIMTXT, 5);
  assert.equal(viaDxf(B)._dimStyles.tbl.MIMARI?.DIMTXT, 5);
});

test('PANO: hedefteki aynı adlı ölçü stili korunur; birim değişince stilin uzunlukları ölçüyle birlikte çevrilir', () => {
  const { doc: A, id } = kaynak(), clip = over(buildClip(A, [id]));
  const B = new CadDocument(); B.units = 4; createStyle(dsState(B).tbl, 'mimari'); B._dimStyles.tbl.mimari.DIMTXT = 9;
  commitPaste(B, planPaste(B, clip), [0, 0], 'Yapıştır');
  assert.deepEqual(Object.keys(B._dimStyles.tbl).sort(), ['Standard', 'mimari']); assert.equal(B._dimStyles.tbl.mimari.DIMTXT, 9);
  const M = new CadDocument(); M.units = 6; // metre
  commitPaste(M, planPaste(M, clip), [0, 0], 'Yapıştır');
  const e = M.items.get(M.order[0]).e, s = M._dimStyles.tbl.MIMARI;
  assert.ok(Math.abs(e._dimTxt - 0.005) < 1e-12 && Math.abs(s.DIMTXT - e._dimTxt) < 1e-12 && Math.abs(s.DIMASZ - 0.003) < 1e-12 && s.DIMEXO === 0);
});

test('PANO: blok olarak yapıştırılan ve WBLOCK / başka çizimden alınan bloktaki ölçünün stili de gelir', () => {
  const { doc: A, id } = kaynak(), B = new CadDocument(); B.units = 4;
  commitPasteBlock(B, planPaste(B, over(buildClip(A, [id]))), [0, 0], { layer: '0' }, 'Blok');
  assert.equal(B._dimStyles?.tbl?.MIMARI?.DIMTXT, 5);
  const w = wblockNative(A, { source: 'objects', ids: [id], base: [0, 0] }), W = docFromNative(w.native);
  assert.equal(W._dimStyles?.tbl?.MIMARI?.DIMTXT, 5);
  assert.ok(W.blocks.has('OKUM') && W.textStyles.has('OLCUYAZI'));
  A.blocks.set('OLCULU', { name: 'OLCULU', basePoint: { x: 0, y: 0, z: 0 }, entities: [structuredClone(A.items.get(id).e)] });
  const C = new CadDocument(); C.units = 4; installFrom(C, A, 'OLCULU');
  assert.equal(C._dimStyles?.tbl?.MIMARI?.DIMTXT, 5);
});

test('PANO, WBLOCK, bloktan alma: çoklu kılavuz stili ve yazı stili de gider; geri alınca silinir', () => {
  const { doc: A } = rig(); A.units = 4;
  const st = styleTable(A).NOTLAR = normalizeStyle({ h: 4, asz: 2, tstyle: 'NOTYAZI', frame: true }, 'NOTLAR');
  A.textStyles.set('NOTYAZI', { name: 'NOTYAZI', font: 'romans.shx' });
  const [id] = A.addEntities('kılavuz', [buildMLeader({ leaders: [[[0, 0], [10, 10]]], landing: [12, 10], text: 'Not', style: st, props: { layer: '0', colorIndex: 256 } })]);
  const clip = over(buildClip(A, [id])), B = new CadDocument(), M = new CadDocument(); B.units = 4; M.units = 6;
  commitPaste(B, planPaste(B, clip), [0, 0], 'Yapıştır');
  assert.deepEqual(kopya(B._mlStyles?.NOTLAR), kopya(st)); assert.ok(B.textStyles.has('NOTYAZI'));
  B.undo(); assert.ok(!B._mlStyles?.NOTLAR && !B.textStyles.has('NOTYAZI'));
  B.redo(); assert.equal(B._mlStyles.NOTLAR.h, 4);
  commitPaste(M, planPaste(M, clip), [0, 0], 'Yapıştır');
  assert.ok(Math.abs(M._mlStyles.NOTLAR.h - 0.004) < 1e-12 && Math.abs(M.items.get(M.order[0]).e.textHeight - 0.004) < 1e-12);
  const W = docFromNative(wblockNative(A, { source: 'objects', ids: [id], base: [0, 0] }).native);
  assert.equal(W._mlStyles?.NOTLAR?.h, 4); assert.ok(W.textStyles.has('NOTYAZI'));
  A.blocks.set('NOTLU', { name: 'NOTLU', basePoint: { x: 0, y: 0, z: 0 }, entities: [structuredClone(A.items.get(id).e)] });
  const C = new CadDocument(); C.units = 4;
  stageTables({ doc: C }, () => installFrom(C, A, 'NOTLU')).revert(); assert.ok(!C._mlStyles?.NOTLAR, 'vazgeçince silinir');
  tableTx({ doc: C }, 'Blok', () => installFrom(C, A, 'NOTLU')); assert.equal(C._mlStyles.NOTLAR.h, 4);
  C.undo(); assert.ok(!C._mlStyles?.NOTLAR); C.redo(); assert.equal(C._mlStyles.NOTLAR.h, 4);
});

test('WBLOCK: tablo stili ek açıklama ölçek listesini ezmez', async () => {
  const { isCustomList } = await import('../src/annoscale.js').catch(() => ({}));
  const { doc } = rig(), list = [{ name: '1:1', n: 1 }, { name: '1:37', n: 37 }];
  doc._scaleList = list; if (isCustomList) assert.ok(isCustomList(list));
  const tbl = { type: 'INSERT', layer: '0', name: 'PRIZ', insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0, _tbl: { style: 'Standard', cols: [10], rows: [5], cells: [[{ v: 'A' }]] } };
  const [id] = doc.addEntities('tablo', [tbl]);
  const x = wblockNative(doc, { source: 'objects', ids: [id], base: [0, 0] }).native.docExt;
  assert.ok(x.tablestyles && x.scalelist, Object.keys(x).join());
});

test('Seçildikten sonra kilitlenen / dondurulan nesneyi yazı, ölçü, 3B ve blok komutları da değiştirmez', () => {
  const durum = [['JUSTIFYTEXT', 'text', ['MC']], ['SCALETEXT', 'text', ['', '5']], ['TCASE', 'mtext', ['Upper']], ['TXT2MTXT', 'text', ['Yes']], ['3DMOVE', 'line', ['0,0', '5,0']], ['3DROTATE', 'line', ['0,0', '30']],
    ['3DSCALE', 'line', ['0,0', '2']], ['CHANGE', 'line', ['50,50']], ['REGION', 'plineClosed', ['']], ['DIMTEDIT', 'dimLin', ['3,30']], ['XPLODE', 'pline', ['', 'Explode', '']]];
  for (const [cmd, tur, girdi] of durum) for (const alan of ['locked', 'frozen']) {
    const { doc, ed } = rig(); doc.addLayer('K', '#ff0000');
    const ids = doc.addEntities('ekle', [{ ...ENT[tur](0, 0), layer: 'K' }]); ed.sel.add(ids[0]);
    doc.layers.get('K')[alan] = true;
    const once = snap(doc);
    ed.run(cmd); for (const g of girdi) if (ed.tool || ed.pendingCommand) ed.input(g);
    ed.cancel(true);
    assert.equal(snap(doc), once, `${cmd} ${alan}`);
  }
});

test('Desen paleti: kilitli ve donuk katmandaki tarama değişmez, sayıya girmez (HATCHEDIT ile aynı)', () => {
  const { doc, ed } = rig(); doc.addLayer('K', '#ff0000'); doc.addLayer('D', '#00ff00');
  const ids = doc.addEntities('ekle', ['0', 'K', 'D'].map((layer, i) => ({ ...ENT.hatch(i * 40, 0), layer })));
  doc.layers.get('K').locked = true; doc.layers.get('D').frozen = true;
  const once = ids.map((id) => JSON.stringify(doc.items.get(id).e));
  assert.equal(applyPatternTo(ed, ids, 'ANSI31'), 1);
  assert.deepEqual(ids.map((id, i) => JSON.stringify(doc.items.get(id).e) !== once[i]), [true, false, false]);
});

test('DIMREASSOCIATE: desteklenmeyen ölçüde betikten gelen nokta hata fırlatmaz', () => {
  const { doc, ed } = rig();
  const [id] = doc.addEntities('ekle', [{ ...ENT.dimLin(0, 0), _native: false }]); ed.sel.add(id);
  ed.run('DIMREASSOCIATE');
  assert.doesNotThrow(() => ed.input('5,5'));
});
