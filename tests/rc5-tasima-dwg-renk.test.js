// rc.5: DWG (R2000) kaydında gerçek renkli nesne ByLayer olmaz; en yakın ACI yazılır ve kayıt notu doğrudur (src/dwg/forkfix.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createEnv, openDocument } from './roundtrip/harness.js';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { writeDwgFromDxf, DWG_DXF_OPTS } from '../src/dwg/pipeline.js';
import { r2000LossNotes } from '../src/dwg/r2000loss.js';
import { nearestAci, ACI } from '../src/colors.js';

const env = await createEnv();
const p = (x, y, z = 0) => ({ x, y, z });
const COLORS = [0xff0000, 0x123456, 0x000000, 0xffffff, 0x808080, 0xfe0101];
const hex = (c) => '#' + c.toString(16).padStart(6, '0');
const near = (c) => nearestAci(hex(c));
const INDEX = [1, 7, 8, 10, 0, 250];
/** Her türden bir nesne; koordinatlar kesirli ve büyük (LibreDWG'nin DD kodlaması tanımınkinden farklı olsun) */
const set = (c, x) => [
  { type: 'LINE', startPoint: p(x, 0), endPoint: p(x + 10.25, 0) }, { type: 'CIRCLE', center: p(x, 5), radius: 2.5 },
  { type: 'ARC', center: p(x, 5), radius: 3, startAngle: 0, endAngle: 1 }, { type: 'LWPOLYLINE', flag: 1, vertices: [p(x, 0), p(x + 5.1, 0), p(x + 5, 5)] },
  { type: 'TEXT', startPoint: p(x, 9), endPoint: p(x, 9), textHeight: 2, text: 'A' }, { type: 'MTEXT', insertionPoint: p(x, 12), textHeight: 2, text: 'Şalt', rectWidth: 30 },
  { type: 'POINT', position: p(x, 1) }, { type: '3DFACE', corner1: p(x, 0), corner2: p(x + 1, 0), corner3: p(x + 1, 1), corner4: p(x, 1) },
  { type: 'SPLINE', degree: 3, knots: [0, 0, 0, 0, 1, 1, 1, 1], controlPoints: [p(x, 0), p(x + 1, 1), p(x + 2, 3), p(x + 3, 0)], flag: 8 },
].map((e) => ({ layer: '0', ...e, ...c }));
const refs = (c, x) => [
  { type: 'INSERT', name: 'B1', insertionPoint: p(x, 20), xScale: 1, yScale: 1, zScale: 1, rotation: 0, attribs: [{ type: 'ATTRIB', layer: '0', tag: 'T', text: { text: 'v', startPoint: p(x, 20), textHeight: 2 }, startPoint: p(x, 20), textHeight: 2, ...c }] },
  { type: 'DIMENSION', _native: true, dimensionType: 0, rotationAngle: 0, subDefinitionPoint1: p(x, 0), subDefinitionPoint2: p(x + 40, 0), definitionPoint: p(x + 40, 15) },
].map((e) => ({ layer: '0', ...e, ...c }));

function drawing(kinds) {
  const d = new CadDocument();
  d.blocks.set('B1', { name: 'B1', basePoint: p(0, 0), entities: kinds.flatMap((c, i) => set(c, i * 137.3)) });
  kinds.forEach((c, i) => d.addEntities('x' + i, [...set(c, 1000 + i * 137.3), ...refs(c, 1000 + i * 137.3)]));
  for (const c of COLORS) d.addLayer('K' + hex(c).slice(1), hex(c));
  return d;
}
const save = async (d, backend) => writeDwgFromDxf(writeDxf2004(d, DWG_DXF_OPTS), { lib: env.lib, fork: backend === 'wasm' ? await env.newFork() : null, backend, dwgType: env.consts.Dwg_File_Type.DWG });
const reopen = (r) => openDocument(env, 'k.dwg', r.bytes).doc;
/** Yer → [renk indeksi] (yalnız yazdığımız nesneler, sıra korunur) */
function colorsOf(o) {
  const out = {}, add = (w, e) => { (out[w + e.type] ??= []).push(e.colorIndex); for (const a of e.attribs || []) add(w, { ...a, type: 'ATTRIB' }); };
  for (const it of o.items.values()) add('', it.e);
  for (const e of o.blocks.get('B1').entities) add('B:', e);
  return out;
}
const SKIP = new Set(['colorIndex', 'color', '_hex', 'uid', 'xdata', '_dassoc']); // son üçü: her çizimde rasgele uid
/** Renk dışındaki her şey: iki kayıt aynı geometriyi vermeli */
const shape = (o) => JSON.stringify([[...o.items.values()].map((i) => i.e), o.blocks.get('B1').entities], (k, v) => (SKIP.has(k) ? undefined : v));

for (const backend of env.hasFork ? ['js', 'wasm'] : ['js']) {
  test(`DWG (${backend}): gerçek renk her türde, blokta, öznitelik ve ölçüde en yakın ACI olur; not doğrudur`, async () => {
    const d = drawing(COLORS.map((c) => ({ colorIndex: 257, color: c }))), r = await save(d, backend), o = reopen(r), got = colorsOf(o);
    assert.ok(r.check.ok);
    const want = COLORS.map(near);
    const kinds = ['LINE', 'CIRCLE', 'ARC', 'LWPOLYLINE', 'TEXT', 'MTEXT', 'POINT', '3DFACE', 'SPLINE'];
    for (const k of [...kinds, ...kinds.map((x) => 'B:' + x), 'INSERT', 'ATTRIB', ...(backend === 'wasm' ? ['DIMENSION'] : [])]) {
      const g = backend === 'js' && k === 'INSERT' ? got[k].filter((_, i) => i % 2 === 0) : got[k]; // js: ölçü *D bloğu eklemesi olur
      assert.deepEqual(g, want, k);
    }
    for (const c of COLORS) assert.equal(o.layers.get('K' + hex(c).slice(1)).color, c === 0 ? '#ffffff' : ACI[near(c)], 'katman ' + hex(c));
    assert.ok(r.notes.some((n) => n.includes('en yakın renk indeksi yazıldı')));
    assert.ok(!r.notes.some((n) => n.includes('yazılamadı')), r.notes.join());
  });
  test(`DWG (${backend}): indeksli, ByBlock ve ByLayer renk değişmez; renk düzeltmesi geometriye dokunmaz`, async () => {
    const ix = reopen(await save(drawing(INDEX.map((colorIndex) => ({ colorIndex }))), backend)), got = colorsOf(ix);
    for (const k of ['LINE', 'LWPOLYLINE', '3DFACE', 'B:LINE', 'ATTRIB']) assert.deepEqual(got[k], INDEX, k);
    const by = reopen(await save(drawing(INDEX.map(() => ({}))), backend));
    assert.ok(Object.values(colorsOf(by)).flat().every((c) => c === 256));
    const rgb = reopen(await save(drawing(COLORS.map((c) => ({ colorIndex: 257, color: c }))), backend));
    assert.ok(shape(rgb) === shape(by), 'geometri aynı');
  });
}

test('indeksi yazılamayan nesne "en yakın indeks yazıldı" notunda sayılmaz', () => {
  const txt = writeDxf2004(drawing(COLORS.map((c) => ({ colorIndex: 257, color: c }))), DWG_DXF_OPTS), n = (o) => +(/\d+/.exec(JSON.stringify(r2000LossNotes(txt, o).filter((x) => x.includes('renk indeksi')))) || [0])[0];
  assert.equal(n({}) - n({ rgbLeft: 5 }), 5);
  assert.equal(n({ rgbLeft: Infinity }), 0);
});
