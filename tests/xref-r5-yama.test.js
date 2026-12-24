// Tur 5: XCLIP ve dış referans adı "kaynak + yama" kaydında (açılmış DXF'in yerinde güncellenmesi)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { LibreDwg, Dwg_File_Type, Dwg_Object_Type } from '@mlightcad/libredwg-web';
import { parseDrawing } from '../src/parsecore.js';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { parseSource } from '../src/dxf/sourcedoc.js';
import { normHandle } from '../src/dxfident.js';
import * as PW from '../src/dxf/patchwriter.js';
import '../src/ext/dxfcompat.js';
import '../src/ext/dxfpass.js';
import '../src/ext/dxfpatch.js';
import '../src/ext/xref.js';
import { xrefTransaction, XREF_STATUS } from '../src/xref.js';
import { renameXref } from '../src/xrefsym.js';

const lib = await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
async function open(txt) {
  const b = Buffer.from(txt, 'utf8');
  const doc = new CadDocument();
  doc.load(parseDrawing(lib, { Dwg_File_Type, Dwg_Object_Type }, 'k.dxf', b.buffer.slice(b.byteOffset, b.byteOffset + b.length)), 'k.dxf');
  await new Promise((r) => setTimeout(r, 10));
  return doc;
}
const L = (x1, y1, x2, y2) => ({ type: 'LINE', layer: '0', colorIndex: 256, startPoint: { x: x1, y: y1, z: 0 }, endPoint: { x: x2, y: y2, z: 0 } });
const INS = (name, o = {}) => ({ type: 'INSERT', layer: '0', colorIndex: 256, name, insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0, ...o });
const clip = (x) => ({ pts: [0, -1, x, -1, x, 60, 0, 60], invert: false, on: true });
/** Yinelenen tutamaç, tanımsız işaretçi, bir nesnede iki uzantı sözlüğü yok; $HANDSEED üstte */
function audit(txt) {
  const S = parseSource(txt), defs = new Set(); let max = 0;
  for (const r of S.recs) if (r.h) { assert.ok(!defs.has(r.h), 'yinelenen ' + r.h); defs.add(r.h); max = Math.max(max, parseInt(r.h, 16)); }
  for (const r of S.recs) {
    let xd = 0;
    for (let k = r.s + 1; k < r.e; k++) {
      const c = S.code[k];
      if (c === 102 && S.vl[k].trim() === '{ACAD_XDICTIONARY') xd++;
      if ((c >= 320 && c <= 369) || (c >= 390 && c <= 399)) { const h = normHandle(S.vl[k]); assert.ok(!h || defs.has(h), `tanımsız ${r.type}:${c}:${h}`); }
    }
    assert.ok(xd <= 1, r.type + ': iki uzantı sözlüğü');
  }
  assert.ok(S.handseed > max);
  return S.recs.filter((r) => r.type === 'SPATIAL_FILTER').length;
}
const widths = (d) => [...d.items.values()].filter((i) => i.e.type === 'INSERT').map((i) => Math.round(Math.max(0, ...i.prims.filter((p) => p.t === 'pl' && !p._xclipFrame).flatMap((p) => p.pts.filter((_, k) => !(k % 2))))));
function base() {
  const d = new CadDocument();
  d.blocks.set('B', { name: 'B', basePoint: { x: 0, y: 0, z: 0 }, entities: [L(0, 0, 100, 0)] });
  d.addEntities('i', [INS('B'), INS('B', { _xclip: clip(30) }), INS('B', { _xclip: clip(40) })]);
  return d;
}
/** İkinci eklemenin uzantı sözlüğüne yabancı bir girdi ekler */
const foreign = (txt) => {
  const m = /SPATIAL_FILTER\r\n/.exec(txt.slice(txt.indexOf('OBJECTS')));
  assert.ok(m);
  return txt.replace(/( {2}3\r\nACAD_FILTER\r\n360\r\n[0-9A-F]+\r\n)/, '$1  3\r\nYABANCI\r\n360\r\nFFF0\r\n').replace(/(OBJECTS\r\n[\s\S]*?)( {2}0\r\nENDSEC)/, (_, a, b) => { const o = /360\r\nFFF0/.exec(a), own = a.slice(0, o.index).match(/ {2}0\r\nDICTIONARY\r\n {2}5\r\n([0-9A-F]+)/g).pop().split('\r\n')[3]; return `${a}  0\r\nXRECORD\r\n  5\r\nFFF0\r\n330\r\n${own}\r\n100\r\nAcDbXrecord\r\n280\r\n1\r\n  1\r\nkalsin\r\n${b}`; }).replace(/(\$HANDSEED\r\n {2}5\r\n)[0-9A-F]+/, '$1FFFFF');
};

test('kırpma: aç → ekle / değiştir / sil → kaydet; yabancı sözlük girdisi kalır, sözlük yinelenmez', async () => {
  for (const patch of [true, false]) for (const src of [writeDxf2004(base()), foreign(writeDxf2004(base()))]) {
    const d = await open(src), ids = [...d.items.keys()], keep = src.includes('YABANCI');
    assert.deepEqual(widths(d), [100, 30, 40]);
    const w = () => writeDxf2004(d, patch ? {} : { patch: false });
    if (patch) assert.ok(PW.patchActive(d), 'yama etkin');
    assert.equal(audit(w()), 2, 'değişmeden');
    d.modifyIds('x', [ids[0]], (e) => { e._xclip = clip(20); });
    d.modifyIds('x', [ids[1]], (e) => { e._xclip = clip(50); });
    d.modifyIds('x', [ids[2]], (e) => { delete e._xclip; });
    const t1 = w();
    assert.equal(audit(t1), 2, `yama ${patch}, yabancı ${keep}`);
    if (keep && patch) assert.ok(t1.includes('kalsin'));
    assert.deepEqual(widths(await open(t1)), [20, 50, 100]);
    d.modifyIds('x', ids, (e) => { delete e._xclip; });
    const t2 = w(); assert.equal(audit(t2), 0); assert.deepEqual(widths(await open(t2)), [100, 100, 100]);
    // yalnız yabancı girdi kalan (ya da hiç) sözlüğe yeniden kırpma
    const e = await open(t2); e.modifyIds('x', [...e.items.keys()], (q) => { q._xclip = clip(10); });
    const t3 = writeDxf2004(e, patch ? {} : { patch: false }); assert.equal(audit(t3), 3); assert.deepEqual(widths(await open(t3)), [10, 10, 10]);
    if (keep && patch) assert.ok(t3.includes('kalsin'));
  }
});

test('açılmış dosyada referans adı değişince yama kaydı yeni adla tutarlı', async () => {
  const d0 = new CadDocument();
  d0.layers.set('PLAN|DUVAR', { name: 'PLAN|DUVAR', color: '#ff0000', off: false, frozen: true, locked: false, _xdep: 'PLAN' });
  d0.blocks.set('PLAN', { name: 'PLAN', basePoint: { x: 0, y: 0, z: 0 }, entities: [], _xref: { path: '.\\plan.dxf', pathType: 'relative', file: 'plan.dxf', status: XREF_STATUS.NOTFOUND } });
  d0.addEntities('i', [INS('PLAN')]);
  const d = await open(writeDxf2004(d0));
  assert.ok(d.layers.has('PLAN|DUVAR'));
  xrefTransaction(d, 'r', () => renameXref(d, 'PLAN', 'ZEMIN'));
  const txt = writeDxf2004(d); audit(txt);
  assert.ok(!/PLAN\|/.test(txt), 'eski önek kalmaz');
  const b = await open(txt);
  assert.equal(b.blocks.get('ZEMIN')?._xref?.path, '.\\plan.dxf'); assert.ok(!b.blocks.has('PLAN'));
  assert.equal(b.layers.get('ZEMIN|DUVAR')?.frozen, true);
  assert.equal([...b.items.values()][0].e.name, 'ZEMIN');
});
