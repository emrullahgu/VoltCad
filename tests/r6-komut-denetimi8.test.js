// Komut denetimi, dördüncü inceleme: LIMMIN / LIMMAX DXF'te, STATUS çizgi kalınlığı, uzun kenarda EXTRIM ve
// büyük blokta FASTSEL hızı; boş alan, atlanan nesne ve bulunamayan ad iletileri. Belge: docs/features/komut-denetimi.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { Editor } from '../src/editor.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { fenceCrossings, fenceTrim } from '../src/trimmodes.js';
import { extrim } from '../src/commands/express2.js';
import { nudge, touching } from '../src/ext/cmdparity4.js';
import { statusText } from '../src/ext/cmdparity.js';
import '../src/ext/cmdparity2.js';
import '../src/ext/views.js';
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
  const R = rig([line(-5, 2, 6, 2), line(-50, -50, -40, -50), line(4, -5, 4, 600)]);
  R.doc.blocks.set('PLAN', { name: 'PLAN', basePoint: { x: 0, y: 0 }, entities: Array.from({ length: 10000 }, (_, i) => line((i % 100) * 10, Math.floor(i / 100) * 5, (i % 100) * 10 + 9, Math.floor(i / 100) * 5 + 4)) });
  const [b] = R.doc.addEntities('b', [{ type: 'INSERT', ...B, name: 'PLAN', insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 }]), t0 = performance.now();
  assert.deepEqual(touching(R.doc, b).sort(), [b, R.ids[0], R.ids[2]].sort());
  assert.ok(performance.now() - t0 < 4000);
});

test('fenceCrossings / fenceTrim: XLINE ve RAY öbekli taramada da bulunur; uzun kenarın yanında kırpılır', () => {
  const inf = (type, x, y, a) => ({ type, ...B, firstPoint: { x, y, z: 0 }, unitDirection: { x: Math.cos(a), y: Math.sin(a), z: 0 } });
  const edge = poly(Array.from({ length: 500 }, (_, i) => [i, 0])), R = rig([edge, inf('XLINE', 250, 7, Math.PI / 2), inf('RAY', 40, 9000, -Math.PI / 2), inf('RAY', 40, 9000, Math.PI / 2)]);
  const res = extrim(R.doc, R.ids[0], [100, -10]);
  assert.deepEqual(res.map((r) => r.id).sort(), [R.ids[1], R.ids[2]].sort());
  const [x, r] = [R.ids[1], R.ids[2]].map((id) => res.find((q) => q.id === id).add);
  assert.equal(x.length, 1); assert.equal(x[0].type, 'RAY'); assert.ok(Math.abs(x[0].firstPoint.y) < 1e-9); assert.ok(x[0].unitDirection.y > 0.999);
  assert.equal(r.length, 1); assert.equal(r[0].type, 'LINE'); assert.deepEqual([r[0].startPoint.y, r[0].endPoint.y].map((v) => Math.round(v * 1e6) / 1e6).sort((a, b) => a - b), [0, 9000]);
});

test('FASTSEL: kutusu olmayan XLINE / RAY de bulunur; kilitli katmandaki nesne hatasız atlanır', () => {
  const R = rig([line(0, 0, 10, 0), { type: 'XLINE', ...B, firstPoint: { x: 5, y: 500, z: 0 }, unitDirection: { x: 0, y: 1, z: 0 } }, { ...line(2, -1, 2, 1), layer: 'K' }]);
  R.doc.layers.get('K') ? (R.doc.layers.get('K').locked = true) : R.doc.layers.set('K', { name: 'K', locked: true });
  assert.deepEqual(touching(R.doc, R.ids[0]), [R.ids[0], R.ids[1]]);
  assert.ok(touching(R.doc, R.ids[1]).includes(R.ids[0]));
});

test('EXTRIM: XLINE kesici kenar olarak seçilemez; altındaki uygun nesne seçilir', () => {
  const xl = { type: 'XLINE', ...B, firstPoint: { x: 0, y: 0, z: 0 }, unitDirection: { x: 1, y: 0, z: 0 } };
  let R = rig([xl, line(5, -5, 5, 5)]); R.go('EXTRIM', [50, 0]);
  assert.match(R.msgs.at(-1)[0], /Kesici kenar olabilecek/); assert.ok(R.ed.tool, 'istem sürer');
  R = rig([{ type: 'CIRCLE', ...B, center: { x: 0, y: 0, z: 0 }, radius: 5 }, xl]); R.go('EXTRIM', [5, 0], [0, 1]);
  assert.equal(R.msgs.at(-1)[0], '1 nesne kırpıldı');
  assert.deepEqual(R.doc.order.map((id) => R.doc.items.get(id).e.type).sort(), ['CIRCLE', 'RAY', 'RAY']);
});

test('TCOUNT: boş bırakılan başlangıç ya da artım 0 sayılmaz', () => {
  const txt = (s, x) => ({ type: 'TEXT', ...B, text: s, startPoint: { x, y: 0 }, textHeight: 2.5, rotation: 0 });
  for (const bad of [',2', '1,', ',', '1, ']) {
    const R = rig([txt('A', 0), txt('B', 5)]); R.sel(...R.ids).go('TCOUNT', 'X', bad);
    assert.match(R.msgs.at(-1)[0], /İki sayı bekleniyordu/, bad); R.go('3', 'P');
    assert.deepEqual(R.ids.map((id) => R.doc.items.get(id).e.text), ['3 A', '4 B']);
  }
});

test('FLATTEN: yalnız atlanan nesne varsa "zaten Z = 0" denmez', () => {
  const R = rig([{ type: 'CIRCLE', ...B, center: { x: 0, y: 0, z: 5 }, radius: 1, extrusionDirection: { x: 1, y: 0, z: 0 } }]); R.sel(...R.ids).go('FLATTEN');
  const m = R.msgs.map((x) => x[0]).filter(Boolean); assert.equal(m.length, 1); assert.match(m[0], /^1 nesne atlandı/);
});

test('-VIEW Sil: yinelenen ad bir kez sayılır, bulunamayan ad bildirilir', () => {
  const R = rig(); R.go('-VIEW', 'S', 'a', '-VIEW', 'S', 'b'); R.msgs.length = 0; const n = R.doc.undoStack.length;
  R.go('-VIEW', 'L', 'a, A, yok');
  assert.deepEqual(R.msgs.filter((x) => x[0]), [['1 görünüm silindi', false], ['Görünüm bulunamadı: yok', true]]);
  assert.deepEqual([...R.doc.views.keys()], ['B']); assert.equal(R.doc.undoStack.length, n + 1);
});

test('NUDGE: seçimin kilitli katmandaki bölümü bildirilir', () => {
  const R = rig([line(0, 0, 1, 0), { ...line(0, 5, 1, 5), layer: 'K' }]);
  R.doc.layers.get('K') ? (R.doc.layers.get('K').locked = true) : R.doc.layers.set('K', { name: 'K', locked: true });
  R.sel(...R.ids); assert.ok(nudge(R.ed, [1, 0])); assert.equal(R.msgs.at(-1)[0], '1 nesne kilitli katmanda');
  assert.equal(R.doc.items.get(R.ids[1]).e.startPoint.x, 0); assert.ok(R.doc.items.get(R.ids[0]).e.startPoint.x > 0);
});
