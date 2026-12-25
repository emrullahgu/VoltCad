// Komut denetimi, dördüncü inceleme: BLOCK sonrası OOPS, LIMMIN / LIMMAX DXF'te, STATUS çizgi kalınlığı, uzun kenarda EXTRIM ve
// büyük blokta FASTSEL hızı. Belge: docs/features/komut-denetimi.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CadDocument } from '../src/document.js';
import { Editor } from '../src/editor.js';
import { planBlock, commitBlocks, noteBlockErased } from '../src/block/core.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { fenceCrossings, fenceTrim } from '../src/trimmodes.js';
import { extrim } from '../src/commands/express2.js';
import { touching } from '../src/ext/cmdparity4.js';
import { statusText } from '../src/ext/cmdparity.js';
import '../src/ext/cmdparity2.js';
import '../src/ext/cmdparity3.js';
import '../src/ext/propspalette.js';

const B = { layer: '0', colorIndex: 256 };
const line = (a, b, c, d) => ({ type: 'LINE', ...B, startPoint: { x: a, y: b, z: 0 }, endPoint: { x: c, y: d, z: 0 } });
const poly = (pts, flag = 0) => ({ type: 'LWPOLYLINE', ...B, flag, constantWidth: 0, vertices: pts.map(([x, y]) => ({ x, y, bulge: 0 })) });
function rig(ents = []) {
  const doc = new CadDocument(), ids = ents.length ? doc.addEntities('x', ents) : [], msgs = [];
  const renderer = { canvas: { addEventListener() {} }, selection: new Set(), view: { s: 10, cx: 0, cy: 0 }, W: 800, H: 600, viewRect: () => [-1000, -1000, 1000, 1000], toScreen: (x, y) => [x, y], toWorld: (x, y) => [x, y], request() {}, requestOverlay() {}, zoomExtents() {} };
  const ed = new Editor({ renderer, doc, message: (m, e) => msgs.push([m, !!e]), prompt() {}, onTool() {} });
  const R = { ed, doc, ids, msgs, go(...q) { for (const s of q) { if (typeof s === 'string') ed.input(s); else ed.tool?.onPoint(s); } return R; }, sel(...l) { ed.sel.clear(); for (const i of l) ed.sel.add(i); return R; } };
  return R;
}
function define(R, ids, objects) {
  const p = planBlock(R.doc, { name: 'PRIZ', base: [0, 0], ids, objects });
  commitBlocks(R.doc, 'Blok', [{ name: 'PRIZ', before: null, after: p.def }], p.changes);
  noteBlockErased(R.doc, p.changes);
  return p;
}

test('OOPS, BLOCK’un kaldırdığı nesneleri getirir; blok ve eklemesi kalır', () => {
  for (const mode of ['convert', 'delete', 'retain']) {
    const R = rig([line(0, 0, 1, 0), line(0, 5, 1, 5), line(0, 9, 1, 9)]), [a, b, c] = R.ids;
    R.sel(c).go('ERASE');
    const p = define(R, [a, b], mode), ins = mode === 'convert' ? [p.insId] : [];
    R.go('OOPS');
    assert.deepEqual([...R.doc.order].sort(), [a, b, ...(mode === 'retain' ? [c] : []), ...ins].sort(), mode);
    assert.ok(R.doc.blocks.has('PRIZ'));
    if (mode === 'retain') continue;
    R.doc.undo(); R.doc.undo(); assert.ok(!R.doc.blocks.has('PRIZ'));
    R.go('OOPS'); // BLOCK geri alındı: ondan önceki silme geçerli
    assert.deepEqual([...R.doc.order].sort(), [a, b, c].sort());
  }
});

test('BLOCK penceresi kaldırdığı nesneleri OOPS’a bildirir', () => {
  assert.match(readFileSync(new URL('../src/ext/blocks.js', import.meta.url), 'utf8'), /noteBlockErased\(doc, p\.changes\)/);
});

test('LIMMIN / LIMMAX yeni DXF’e yazılır; ayarlanmamışsa şablon değeri kalır', () => {
  const R = rig([line(0, 0, 1, 1)]);
  const of = () => {
    const l = String(writeDxf2004(R.doc)).split('\n').map((s) => s.trim());
    return ['$LIMMIN', '$LIMMAX'].map((k) => { const i = l.indexOf(k); assert.deepEqual([l[i + 1], l[i + 3]], ['10', '20']); return [+l[i + 2], +l[i + 4]]; });
  };
  assert.deepEqual(of(), [[0, 0], [420, 297]]);
  R.go('LIMMAX', '841,594', 'LIMMIN', '-10,-20');
  assert.deepEqual(of(), [[-10, -20], [841, 594]]);
});

test('STATUS: geçerli çizgi kalınlığı sayı koduyla değil adıyla / mm ile yazılır', () => {
  const R = rig(), row = () => statusText(R.ed).split('\n').find((l) => l.startsWith('Geçerli çizgi kalınlığı'));
  assert.equal(row(), 'Geçerli çizgi kalınlığı: BYLAYER');
  R.go('CELWEIGHT', '50'); assert.equal(row(), 'Geçerli çizgi kalınlığı: 0,5 mm');
  R.go('CELWEIGHT', '-3'); assert.equal(row(), 'Geçerli çizgi kalınlığı: Varsayılan');
});

test('EXTRIM: binlerce köşeli kenar donmaz ve sonuç doğrudur', () => {
  // dalgalı kenar (20 000 köşe) ve onu dik kesen 200 çizgi: her çizgi kenarın altında kalan yarısını yitirir
  const N = 20000, f = (x) => Math.sin(x / 10) * 5, edge = Array.from({ length: N }, (_, i) => { const x = (i * 2000) / (N - 1); return [x, f(x)]; });
  const R = rig([poly(edge), ...Array.from({ length: 200 }, (_, i) => line(5 + i * 9.9, -50, 5 + i * 9.9, 50))]), t0 = performance.now();
  const res = extrim(R.doc, R.ids[0], [1000, -40]), ms = performance.now() - t0;
  assert.equal(res.length, 200);
  for (const r of res) {
    assert.equal(r.add.length, 1);
    const ys = [r.add[0].startPoint.y, r.add[0].endPoint.y];
    assert.ok(Math.abs(Math.min(...ys) - f(r.add[0].startPoint.x)) < 1e-3); assert.equal(Math.max(...ys), 50);
  }
  assert.ok(ms < 15000, `${ms} ms`); // önce dakikalarca sürüyordu
});

test('fenceCrossings: öbekli tarama hiçbir kesişimi atlamaz (tek tek parçalarla aynı); skip', () => {
  let s = 7; const rnd = (n) => ((s = (s * 16807) % 2147483647) / 2147483647) * n;
  const ents = Array.from({ length: 120 }, (_, i) => {
    const x = rnd(300), y = rnd(300);
    if (i % 3 === 0) return line(x, y, x + rnd(80), y + rnd(80));
    if (i % 3 === 1) return { type: 'CIRCLE', ...B, center: { x, y, z: 0 }, radius: rnd(30) + 1 };
    return { ...poly([], 1), vertices: [{ x, y, bulge: 1 }, { x: x + 20, y, bulge: 0.4 }] };
  });
  const R = rig(ents), fence = Array.from({ length: 150 }, () => [rnd(320) - 10, rnd(320) - 10]), n = new Map();
  for (let i = 0; i + 1 < fence.length; i++) for (const r of fenceCrossings(R.doc, [fence[i], fence[i + 1]])) n.set(r.id, (n.get(r.id) || 0) + r.pts.length);
  const all = fenceCrossings(R.doc, fence);
  assert.ok(all.length > 50); assert.equal(all.length, n.size);
  for (const r of all) assert.equal(r.pts.length, n.get(r.id));
  const skip = new Set([all[0].id]);
  assert.equal(fenceCrossings(R.doc, fence, undefined, skip).length, all.length - 1);
  assert.ok(!fenceTrim(R.doc, fence, { skip }).some((r) => skip.has(r.id)));
});

test('FASTSEL: 10 000 çizgili blok donmaz; değenler doğru', () => {
  const R = rig([line(-5, 2, 6, 2),line(-50, -50, -40, -50), line(4, -5, 4, 600)]);
  R.doc.blocks.set('PLAN', { name: 'PLAN', basePoint: { x: 0, y: 0 }, entities: Array.from({ length: 10000 }, (_, i) => line((i % 100) * 10, Math.floor(i / 100) * 5, (i % 100) * 10 + 9, Math.floor(i / 100) * 5 + 4)) });
  const [b] = R.doc.addEntities('b', [{ type: 'INSERT', ...B, name: 'PLAN', insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 }]), t0 = performance.now();
  assert.deepEqual(touching(R.doc, b).sort(), [b, R.ids[0], R.ids[2]].sort());
  assert.ok(performance.now() - t0 < 4000);
});
