// Visual LISP — gözden geçirme sırasında bulunan uç durumlar (elle doğrulanabilir değerler)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Lisp, show } from '../src/lisp.js';
import { CadDocument } from '../src/document.js';
import { installVlisp, curveFor, SAFEARRAY_MAX } from '../src/vlisp.js';

function makeHost() {
  const doc = new CadDocument();
  const host = { doc, print: () => {}, getPoint: async () => null, getString: async () => null, getSelection: async () => [...doc.order] };
  const lisp = new Lisp(host);
  installVlisp(lisp, host);
  return { doc, lisp };
}
const ev = (lisp, s) => lisp.evalString(s);
const near = (a, b, tol = 1e-9, msg = '') => assert.ok(Math.abs(Number(a) - b) <= tol, `${msg} beklenen ${b}, bulunan ${a}`);
const nearPt = (p, q, tol = 1e-9) => { assert.ok(Array.isArray(p), 'nokta bekleniyordu: ' + show(p)); q.forEach((v, i) => near(p[i], v, tol, `[${i}]`)); };
const add = (doc, e) => doc.addEntities('test', [{ layer: '0', colorIndex: 256, ...e }])[0];

test('MTEXT Rotation: yön vektörü (DXF 11) okunur ve yazılırken birlikte güncellenir', async () => {
  const { doc, lisp } = makeHost();
  const id = add(doc, { type: 'MTEXT', text: 'ADP', insertionPoint: { x: 0, y: 0, z: 0 }, textHeight: 2.5, direction: { x: 0, y: 1, z: 0 } });
  await ev(lisp, '(setq m (vlax-ename->vla-object (entlast)))');
  near(await ev(lisp, '(vla-get-Rotation m)'), Math.PI / 2); // atan2(1, 0)
  await ev(lisp, '(vla-put-Rotation m pi)');
  const e = doc.items.get(id).e;
  near(e.rotation, Math.PI);
  nearPt([e.direction.x, e.direction.y], [-1, 0]); // (cos π, sin π)
  near(await ev(lisp, '(vla-get-Rotation m)'), Math.PI);
  // yön vektörü olmayan MTEXT: rotation alanı kullanılır
  add(doc, { type: 'MTEXT', text: 'B', insertionPoint: { x: 0, y: 0, z: 0 }, textHeight: 2.5, rotation: 0.25 });
  near(await ev(lisp, '(vla-get-Rotation (vlax-ename->vla-object (entlast)))'), 0.25);
});

test('OCS z = −1 daire: WCS = (−x, y, −z) — eğri noktaları ve Center özelliği', async () => {
  const { doc, lisp } = makeHost();
  const id = add(doc, { type: 'CIRCLE', center: { x: -10, y: 5, z: 3 }, radius: 2, extrusionDirection: { x: 0, y: 0, z: -1 } });
  await ev(lisp, '(setq c (vlax-ename->vla-object (entlast)))');
  // WCS merkez (10, 5, −3); parametre 0 OCS X ekseni yönündedir: OCS (−8, 5, 3) → WCS (8, 5, −3)
  assert.equal(show(await ev(lisp, "(vlax-get c 'Center)")), '(10.0 5.0 -3.0)');
  nearPt(await ev(lisp, '(vlax-curve-getStartPoint c)'), [8, 5, -3]);
  near(await ev(lisp, "(vlax-curve-getParamAtPoint c '(10 7 -3))"), Math.PI / 2);
  near(await ev(lisp, "(vlax-curve-getParamAtPoint c '(12 5 -3))"), Math.PI);
  nearPt(await ev(lisp, '(vlax-curve-getFirstDeriv c 0)'), [0, 2, 0]);
  await ev(lisp, '(vla-put-Center c (vlax-3d-point 1 2 4))');
  const e = doc.items.get(id).e;
  assert.deepEqual([e.center.x, e.center.y, e.center.z], [-1, 2, -4]); // OCS'de saklanır
  assert.equal(show(await ev(lisp, "(vlax-get c 'Center)")), '(1.0 2.0 4.0)');
  // yükseltisi 5 olan aynalı çoklu çizgi: WCS z = −5
  add(doc, { type: 'LWPOLYLINE', flag: 0, elevation: 5, extrusionDirection: { x: 0, y: 0, z: -1 }, vertices: [{ x: 1, y: 0 }, { x: 4, y: 4 }] });
  nearPt(await ev(lisp, '(vlax-curve-getEndPoint (entlast))'), [-4, 4, -5]);
  near(await ev(lisp, '(vlax-curve-getDistAtParam (entlast) 1)'), 5); // 3-4-5
});

test('ActiveX sayılamaları: acRed, acByLayer, acLnWt*', async () => {
  const { doc, lisp } = makeHost();
  assert.equal(show(await ev(lisp, '(list acByBlock acRed acWhite acByLayer acLnWtByLayer acLnWtByBlock acLnWtByLwDefault acLnWt000 acLnWt025 acLnWt211)')), '(0 1 7 256 -1 -2 -3 0 25 211)');
  const id = add(doc, { type: 'LINE', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 1, y: 0, z: 0 } });
  await ev(lisp, '(setq o (vlax-ename->vla-object (entlast))) (vla-put-Color o acRed) (vla-put-Lineweight o acLnWt050)');
  const e = doc.items.get(id).e;
  assert.equal(e.colorIndex, 1);
  assert.equal(e.lineweight, 11); // LW_TABLE[11] = 50 (0,50 mm)
  assert.equal(await ev(lisp, '(vla-get-Lineweight o)'), 50n);
});

test('SAFEARRAY: sınır denetimi (tam sayı sınırlar, eleman üst sınırı)', async () => {
  const { lisp } = makeHost();
  await assert.rejects(() => ev(lisp, `(vlax-make-safearray vlax-vbDouble '(0 . ${SAFEARRAY_MAX}))`), /çok büyük/);
  await assert.rejects(() => ev(lisp, "(vlax-make-safearray vlax-vbDouble '(0 . 2.5))"), /tam sayı/);
  assert.equal(await ev(lisp, "(vlax-safearray-get-u-bound (vlax-make-safearray vlax-vbDouble '(0 . 9)) 1)"), 9n);
});

test('Büyük (UTM) koordinatlarda alan: kare 10 × 10 = 100', async () => {
  const { doc, lisp } = makeHost();
  const X = 512345.123, Y = 4512345.678;
  const sq = [[X, Y], [X + 10, Y], [X + 10, Y + 10], [X, Y + 10]];
  add(doc, { type: 'LWPOLYLINE', flag: 1, vertices: sq.map(([x, y]) => ({ x, y, bulge: 0 })) });
  near(await ev(lisp, '(vlax-curve-getArea (entlast))'), 100, 1e-9);
  // aynı kare, 1. derece SPLINE (kontrol noktaları köşeler, düğümler eşit aralıklı)
  add(doc, { type: 'SPLINE', degree: 1, flag: 8, knots: [0, 0, 1, 2, 3, 4, 4], controlPoints: [...sq, sq[0]].map(([x, y]) => ({ x, y })), weights: [] });
  near(await ev(lisp, '(vlax-curve-getArea (entlast))'), 100, 1e-8);
  near(await ev(lisp, '(vlax-curve-getDistAtParam (entlast) 4)'), 40, 1e-9);
});

test('Eğri önbelleği: yerinde değişiklik algılanır; parça arama sıfır uzunluklu parçada doğru', async () => {
  const { doc, lisp } = makeHost();
  const id = add(doc, { type: 'LINE', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 3, y: 4, z: 0 } });
  near(await ev(lisp, '(vlax-curve-getEndParam (entlast))'), 5);
  const e = doc.items.get(id).e;
  e.endPoint.x = 6; e.endPoint.y = 8; // commit'siz yerinde değişiklik (önbellek imzası değişmeli)
  near(await ev(lisp, '(vlax-curve-getEndParam (entlast))'), 10);
  assert.notEqual(curveFor(e), null);
  // (0,0)–(0,0)–(10,0)–(10,5): ilk parça sıfır uzunluklu
  add(doc, { type: 'LWPOLYLINE', flag: 0, vertices: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 5 }] });
  assert.equal(show(await ev(lisp, '(mapcar \'(lambda (s) (vlax-curve-getParamAtDist (entlast) s)) \'(0 5 10 12.5 15))')), '(0.0 1.5 2.0 2.5 3.0)');
});
