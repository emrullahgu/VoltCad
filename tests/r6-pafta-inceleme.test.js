// r6-pafta bağımsız inceleme: bulunan kusurların gerileme sınamaları
import test from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { rotate, mul, translate } from '../src/geometry.js';
import { buildClip, encodeClip, decodeClip, planPaste, commitPaste } from '../src/clipboard/clip.js';
import { loadVpItems } from '../src/layout/vpitems.js';
import { vpBox, vpMap, vpScaleN, vpModelCenter, clipRing } from '../src/layout/vp.js';

const near = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) <= e, `${a} ≠ ${b}`);
const line = (x0, y0, x1, y1) => ({ type: 'LINE', layer: '0', startPoint: { x: x0, y: y0, z: 0 }, endPoint: { x: x1, y: y1, z: 0 } });
const VP = (o) => ({ type: 'VIEWPORT', layer: '0', viewportCenter: { x: 250, y: 60, z: 0 }, width: 100, height: 80, displayCenter: { x: 2500, y: 1500 }, targetPoint: { x: 0, y: 0, z: 0 }, viewHeight: 4000, twistAngle: 0, status: 2, ...o });
const RING = [[200, 20], [300, 20], [280, 100], [200, 90]];
const poly = (uid) => ({ type: 'LWPOLYLINE', layer: '0', uid, flag: 1, vertices: RING.map(([x, y]) => ({ x, y, bulge: 0 })) });
function paper(units = 4, entities = [], viewports = []) {
  const doc = new CadDocument(); doc.units = units;
  doc.layouts = [{ name: 'P1', tab: 1, min: { x: 0, y: 0 }, max: { x: 420, y: 297 }, entities, viewports }];
  return { doc, L: doc.layouts[0], pd: doc.paperDoc(doc.layouts[0]) };
}

test('kırpılmış pencerenin döndürülmüş ve eğik aynalanmış kopyası kendi sınırına bağlanır', () => {
  const mirror = (a) => [Math.cos(2 * a), Math.sin(2 * a), Math.sin(2 * a), -Math.cos(2 * a), 0, 0];
  for (const m of [rotate(Math.PI / 6, 200, 20), mul(translate(5, 300), mirror(0.4))]) {
    const { L, pd } = paper(4, [poly('s1')], [VP({ clipUid: 's1' })]);
    pd.transformIds('kopya', [...pd.items.keys()], m, true);
    assert.equal(L.viewports.length, 2);
    const [a, b] = L.viewports, ring = clipRing(pd, b);
    assert.ok(ring && b.clipUid !== a.clipUid && a.clipUid === 's1');
    RING.forEach(([x, y], i) => { near(ring[2 * i], m[0] * x + m[2] * y + m[4]); near(ring[2 * i + 1], m[1] * x + m[3] * y + m[5]); });
    const B = vpBox(b), X = ring.filter((_, i) => !(i % 2)), Y = ring.filter((_, i) => i % 2);
    near(B[0], Math.min(...X)); near(B[2], Math.max(...X)); near(B[1], Math.min(...Y)); near(B[3], Math.max(...Y));
    near(b.height / b.viewHeight, 80 / 4000, 1e-12);
    pd.undo(); assert.equal(L.viewports.length, 1); pd.redo(); assert.ok(clipRing(pd, L.viewports[1]));
  }
});

test('pano: başka birimli çizimin paftasına yapıştırılan pencere ve nesne kâğıtta aynı boydadır; 1:N ölçeği ve gösterilen yer korunur', () => {
  const s = paper(4, [line(0, 0, 100, 0)], [VP()]), t = paper(6); // mm → m
  const clip = decodeClip(encodeClip(buildClip(s.pd, [...s.pd.items.keys()], { base: [0, 0] })).text);
  const plan = planPaste(t.pd, clip); assert.equal(plan.factor, 1);
  commitPaste(t.pd, plan, [0, 0], 'y');
  const v = t.L.viewports[0], l = t.pd.items.get(t.pd.order[0]).e;
  near(l.endPoint.x, 100); near(v.width, 100); near(v.height, 80);
  near(vpScaleN(v, 1000), 50); assert.deepEqual(vpModelCenter(v).map((x) => +x.toFixed(9)), [2.5, 1.5]);
  const p = vpMap(s.L.viewports[0]).toPaper(3000, 1000), q = vpMap(v).toPaper(3, 1); near(p[0], q[0]); near(p[1], q[1]);
  // modele yapıştırma değişmedi: birim çevrilir
  near(planPaste(t.doc, clip).factor, 0.001, 1e-12);
});

test('ortak çalışma: pencere listesi yenilenince pencere başvurusu korunur (MSPACE, VPLAYER geri alması)', () => {
  const { L, pd } = paper(4, [], [VP({ uid: 'v1' }), VP({ uid: 'v2' })]), [a, b] = L.viewports, ids = [...pd.items.keys()];
  L.viewports = structuredClone([b, { ...a, viewHeight: 8000 }]); // karşı eşten gelen kayıt
  loadVpItems(pd, L);
  assert.ok(L.viewports[0] === b && L.viewports[1] === a); assert.equal(a.viewHeight, 8000);
  assert.deepEqual([...pd.items.keys()], ids); assert.ok(pd.items.get(ids[0]).e === a);
});
