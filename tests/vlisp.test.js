import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Lisp, show } from '../src/lisp.js';
import { CadDocument } from '../src/document.js';
import { installVlisp, curveFor, VlaObject } from '../src/vlisp.js';

// tests/lisp.test.js'teki host taklidi (yalnız gerekli kısım)
function makeHost() {
  const doc = new CadDocument();
  const out = [];
  const editor = { currentLayer: '0', currentColor: 256, sel: new Set(), tol: () => 0.5, selectionChanged() {}, defaultTextHeight: () => 2.5 };
  const host = { doc, editor, print: (s) => out.push(s), getPoint: async () => null, getString: async () => null, getSelection: async () => [...doc.order] };
  const lisp = new Lisp(host);
  installVlisp(lisp, host);
  return { doc, lisp, host, out };
}
const ev = (lisp, s) => lisp.evalString(s);
const near = (a, b, tol = 1e-9, msg = '') => assert.ok(Math.abs(Number(a) - b) <= tol, `${msg} beklenen ${b}, bulunan ${a}`);
const nearPt = (p, q, tol = 1e-9) => { assert.ok(Array.isArray(p), 'nokta bekleniyordu: ' + show(p)); q.forEach((v, i) => near(p[i], v, tol, `[${i}]`)); };
function add(doc, e) { const [id] = doc.addEntities('test', [{ layer: '0', colorIndex: 256, ...e }]); return id; }

test('vlax-curve: LINE (parametre = başlangıçtan uzaklık)', async () => {
  const { doc, lisp } = makeHost();
  add(doc, { type: 'LINE', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 30, y: 40, z: 0 } }); // 3-4-5 üçgeni: L = 50
  await ev(lisp, '(vl-load-com) (setq e (entlast))');
  near(await ev(lisp, '(vlax-curve-getStartParam e)'), 0);
  near(await ev(lisp, '(vlax-curve-getEndParam e)'), 50);
  nearPt(await ev(lisp, '(vlax-curve-getStartPoint e)'), [0, 0, 0]);
  nearPt(await ev(lisp, '(vlax-curve-getEndPoint e)'), [30, 40, 0]);
  nearPt(await ev(lisp, '(vlax-curve-getPointAtDist e 25)'), [15, 20, 0]);
  nearPt(await ev(lisp, '(vlax-curve-getPointAtParam e 10)'), [6, 8, 0]);
  near(await ev(lisp, "(vlax-curve-getParamAtPoint e '(15 20))"), 25);
  near(await ev(lisp, "(vlax-curve-getDistAtPoint e '(30 40 0))"), 50);
  near(await ev(lisp, '(vlax-curve-getDistAtParam e 12.5)'), 12.5);
  near(await ev(lisp, '(vlax-curve-getParamAtDist e 12.5)'), 12.5);
  nearPt(await ev(lisp, '(vlax-curve-getFirstDeriv e 10)'), [0.6, 0.8, 0]); // dP/dt birim yön vektörü
  // (0,10)'un izdüşümü: t = (0,10)·(0.6,0.8) = 8 → (4.8, 6.4)
  nearPt(await ev(lisp, "(vlax-curve-getClosestPointTo e '(0 10))"), [4.8, 6.4, 0]);
  nearPt(await ev(lisp, "(vlax-curve-getClosestPointTo e '(-30 -40))"), [0, 0, 0]);
  nearPt(await ev(lisp, "(vlax-curve-getClosestPointTo e '(-30 -40) T)"), [-30, -40, 0]); // uzatma: sonsuz doğru
  assert.equal(await ev(lisp, '(vlax-curve-getPointAtParam e 60)'), null); // aralık dışı → nil
  assert.equal(await ev(lisp, '(vlax-curve-getPointAtDist e -1)'), null);
  assert.equal(await ev(lisp, "(vlax-curve-getParamAtPoint e '(0 10))"), null); // eğri üzerinde değil → nil
  near(await ev(lisp, '(vlax-curve-getArea e)'), 0);
  assert.equal(await ev(lisp, '(vlax-curve-isClosed e)'), null);
  // VLA nesnesi de kabul edilir
  near(await ev(lisp, '(vlax-curve-getEndParam (vlax-ename->vla-object e))'), 50);
  // 3B doğru (0,0,0)–(2,3,6): L = 7
  add(doc, { type: 'LINE', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 2, y: 3, z: 6 } });
  near(await ev(lisp, '(vlax-curve-getEndParam (entlast))'), 7);
  nearPt(await ev(lisp, '(vlax-curve-getPointAtDist (entlast) 3.5)'), [1, 1.5, 3]);
});

test('vlax-curve: CIRCLE ve ARC (parametre = açı, rad)', async () => {
  const { doc, lisp } = makeHost();
  add(doc, { type: 'CIRCLE', center: { x: 10, y: 0, z: 0 }, radius: 5 });
  await ev(lisp, '(setq c (entlast))');
  near(await ev(lisp, '(vlax-curve-getEndParam c)'), 2 * Math.PI);
  nearPt(await ev(lisp, '(vlax-curve-getStartPoint c)'), [15, 0, 0]);
  near(await ev(lisp, '(vlax-curve-getDistAtParam c pi)'), 5 * Math.PI); // s = r·θ
  nearPt(await ev(lisp, '(vlax-curve-getPointAtParam c (/ pi 2))'), [10, 5, 0]);
  near(await ev(lisp, '(vlax-curve-getArea c)'), 25 * Math.PI); // π r²
  nearPt(await ev(lisp, "(vlax-curve-getClosestPointTo c '(20 0))"), [15, 0, 0]);
  nearPt(await ev(lisp, '(vlax-curve-getFirstDeriv c 0)'), [0, 5, 0]); // r·(−sin t, cos t)
  near(await ev(lisp, "(vlax-curve-getParamAtPoint c '(5 0))"), Math.PI);
  assert.equal(show(await ev(lisp, '(vlax-curve-isClosed c)')), 'T');

  // 0°'yi geçen yay: 270° → 90°, r = 10. Bitiş parametresi 90° + 360° = 450° (5π/2)
  add(doc, { type: 'ARC', center: { x: 0, y: 0, z: 0 }, radius: 10, startAngle: 1.5 * Math.PI, endAngle: 0.5 * Math.PI });
  await ev(lisp, '(setq a (entlast))');
  near(await ev(lisp, '(vlax-curve-getStartParam a)'), 1.5 * Math.PI);
  near(await ev(lisp, '(vlax-curve-getEndParam a)'), 2.5 * Math.PI);
  near(await ev(lisp, '(vlax-curve-getDistAtParam a (vlax-curve-getEndParam a))'), 10 * Math.PI); // yarım çevre
  nearPt(await ev(lisp, '(vlax-curve-getPointAtParam a (* 2 pi))'), [10, 0, 0]);
  near(await ev(lisp, "(vlax-curve-getDistAtPoint a '(10 0))"), 5 * Math.PI); // 90° yay: 10·π/2
  near(await ev(lisp, "(vlax-curve-getParamAtPoint a '(10 0))"), 2 * Math.PI);
  nearPt(await ev(lisp, '(vlax-curve-getPointAtDist a (* 2.5 pi))'), [10 * Math.cos(-Math.PI / 4), 10 * Math.sin(-Math.PI / 4), 0]);
  near(await ev(lisp, '(vlax-curve-getArea a)'), 50 * Math.PI); // kiriş–yay alanı r²/2·(θ − sinθ), θ = π
  nearPt(await ev(lisp, "(vlax-curve-getClosestPointTo a '(-20 1))"), [0, 10, 0]); // yay dışı açı → yakın uç
  nearPt(await ev(lisp, "(vlax-curve-getClosestPointTo a '(-20 0) T)"), [-10, 0, 0]); // uzatma: tam daire
  assert.equal(await ev(lisp, "(vlax-curve-getParamAtPoint a '(-10 0))"), null);
  assert.equal(await ev(lisp, '(vlax-curve-isClosed a)'), null);
});

test('vlax-curve: LWPOLYLINE (yaylı parça, parametre = indis + kesir)', async () => {
  const { doc, lisp } = makeHost();
  // (0,0) → (10,0) doğru; (10,0) → (10,10) bulge 1 (yarım daire, R = 5, merkez (10,5), (15,5)'ten geçer)
  const verts = [{ x: 0, y: 0, bulge: 0 }, { x: 10, y: 0, bulge: 1 }, { x: 10, y: 10, bulge: 0 }];
  add(doc, { type: 'LWPOLYLINE', flag: 0, vertices: verts });
  await ev(lisp, '(setq p (entlast))');
  near(await ev(lisp, '(vlax-curve-getEndParam p)'), 2);
  near(await ev(lisp, '(vlax-curve-getDistAtParam p 2)'), 10 + 5 * Math.PI); // 10 + π·R
  near(await ev(lisp, '(vlax-curve-getDistAtParam p 1.5)'), 10 + 2.5 * Math.PI);
  nearPt(await ev(lisp, '(vlax-curve-getPointAtParam p 0.5)'), [5, 0, 0]);
  nearPt(await ev(lisp, '(vlax-curve-getPointAtParam p 1.5)'), [15, 5, 0]); // yayda kesir açıyla orantılı: −90° + 0.5·180° = 0°
  near(await ev(lisp, '(vlax-curve-getParamAtDist p (+ 10 (* 1.25 pi)))'), 1.25);
  nearPt(await ev(lisp, '(vlax-curve-getPointAtParam p 1.25)'), [10 + 5 * Math.SQRT1_2, 5 - 5 * Math.SQRT1_2, 0]);
  near(await ev(lisp, "(vlax-curve-getParamAtPoint p '(15 5))"), 1.5);
  nearPt(await ev(lisp, '(vlax-curve-getFirstDeriv p 0.5)'), [10, 0, 0]); // doğru parçada Q − P
  nearPt(await ev(lisp, '(vlax-curve-getFirstDeriv p 1.5)'), [0, 5 * Math.PI, 0]); // yayda R·θ·(−sin a, cos a)
  nearPt(await ev(lisp, "(vlax-curve-getClosestPointTo p '(20 5))"), [15, 5, 0]);
  nearPt(await ev(lisp, "(vlax-curve-getClosestPointTo p '(-5 3))"), [0, 0, 0]);
  nearPt(await ev(lisp, "(vlax-curve-getClosestPointTo p '(-5 3) T)"), [-5, 0, 0]); // ilk parça geriye uzatılır
  // alan: üçgen (0,0),(10,0),(10,10) = 50 + dışa taşan yarım daire R²/2·π = 12.5π
  near(await ev(lisp, '(vlax-curve-getArea p)'), 50 + 12.5 * Math.PI);
  assert.equal(await ev(lisp, '(vlax-curve-isClosed p)'), null);
  // kapalı biçim: 3 parça, kapanış (10,10) → (0,0) doğru (uzunluk 10√2)
  add(doc, { type: 'LWPOLYLINE', flag: 1, vertices: verts });
  await ev(lisp, '(setq q (entlast))');
  near(await ev(lisp, '(vlax-curve-getEndParam q)'), 3);
  near(await ev(lisp, '(vlax-curve-getDistAtParam q 3)'), 10 + 5 * Math.PI + 10 * Math.SQRT2);
  nearPt(await ev(lisp, '(vlax-curve-getEndPoint q)'), [0, 0, 0]);
  near(await ev(lisp, '(vlax-curve-getArea q)'), 50 + 12.5 * Math.PI);
  assert.equal(show(await ev(lisp, '(vlax-curve-isClosed q)')), 'T');
  // negatif bulge: aynı yay ters yönde içe doğru → alan 50 − 12.5π
  add(doc, { type: 'LWPOLYLINE', flag: 1, vertices: [{ x: 0, y: 0 }, { x: 10, y: 0, bulge: -1 }, { x: 10, y: 10 }] });
  near(await ev(lisp, '(vlax-curve-getArea (entlast))'), 50 - 12.5 * Math.PI);
  nearPt(await ev(lisp, '(vlax-curve-getPointAtParam (entlast) 1.5)'), [5, 5, 0]);
});

test('vlax-curve: ELLIPSE (parametrik açı) ve SPLINE (NURBS)', async () => {
  const { doc, lisp } = makeHost();
  // a = 10, b = 5 tam elips; çevre (sayısal tam değer, Simpson N = 200000) 48.442241102738; Ramanujan ≈ 48.4421
  add(doc, { type: 'ELLIPSE', center: { x: 0, y: 0, z: 0 }, majorAxisEndPoint: { x: 10, y: 0, z: 0 }, axisRatio: 0.5, startAngle: 0, endAngle: 2 * Math.PI });
  await ev(lisp, '(setq el (entlast))');
  const P = 48.442241102738;
  near(await ev(lisp, '(vlax-curve-getEndParam el)'), 2 * Math.PI);
  near(await ev(lisp, '(vlax-curve-getDistAtParam el (* 2 pi))'), P, 1e-8);
  near(await ev(lisp, '(vlax-curve-getDistAtParam el (/ pi 2))'), P / 4, 1e-8); // simetri
  near(await ev(lisp, `(vlax-curve-getParamAtDist el ${P / 4})`), Math.PI / 2, 1e-9);
  nearPt(await ev(lisp, '(vlax-curve-getPointAtParam el (/ pi 2))'), [0, 5, 0]);
  nearPt(await ev(lisp, '(vlax-curve-getFirstDeriv el 0)'), [0, 5, 0]); // −M sin t + m cos t
  near(await ev(lisp, '(vlax-curve-getArea el)'), 50 * Math.PI); // π a b
  nearPt(await ev(lisp, "(vlax-curve-getClosestPointTo el '(0 20))"), [0, 5, 0], 1e-8);
  near(await ev(lisp, "(vlax-curve-getParamAtPoint el '(-10 0))"), Math.PI, 1e-9);
  assert.equal(show(await ev(lisp, '(vlax-curve-isClosed el)')), 'T');
  // yarım elips yayı 0 → π: alan = ab/2·(π − sin π) = 25π
  add(doc, { type: 'ELLIPSE', center: { x: 0, y: 0, z: 0 }, majorAxisEndPoint: { x: 10, y: 0, z: 0 }, axisRatio: 0.5, startAngle: 0, endAngle: Math.PI });
  near(await ev(lisp, '(vlax-curve-getArea (entlast))'), 25 * Math.PI);
  near(await ev(lisp, '(vlax-curve-getDistAtParam (entlast) pi)'), P / 2, 1e-8);
  nearPt(await ev(lisp, "(vlax-curve-getClosestPointTo (entlast) '(0 -20))"), [10, 0, 0], 1e-7); // yay dışı: uç nokta
  nearPt(await ev(lisp, "(vlax-curve-getClosestPointTo (entlast) '(0 -20) T)"), [0, -5, 0], 1e-7); // uzatma: tam elips

  // ikinci derece Bezier (0,0),(10,0),(10,10): B(0.5) = (7.5, 2.5); B'(t) = 2[(1−t)(10,0) + t(0,10)]
  add(doc, { type: 'SPLINE', degree: 2, flag: 8, knots: [0, 0, 0, 1, 1, 1], controlPoints: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }], weights: [] });
  await ev(lisp, '(setq s (entlast))');
  near(await ev(lisp, '(vlax-curve-getEndParam s)'), 1);
  nearPt(await ev(lisp, '(vlax-curve-getPointAtParam s 0.5)'), [7.5, 2.5, 0]);
  nearPt(await ev(lisp, '(vlax-curve-getFirstDeriv s 0.5)'), [10, 10, 0]);
  nearPt(await ev(lisp, '(vlax-curve-getFirstDeriv s 0)'), [20, 0, 0]);
  // uzunluk: 20∫₀¹√(2t²−2t+1)dt = 10 + 5√2·ln(1+√2)
  near(await ev(lisp, '(vlax-curve-getDistAtParam s 1)'), 10 + 5 * Math.SQRT2 * Math.log(1 + Math.SQRT2), 1e-9);
  // parabol parçası alanı = uçlar + kontrol noktası üçgeninin 2/3'ü = 2/3·50
  near(await ev(lisp, '(vlax-curve-getArea s)'), 100 / 3, 1e-9);
  near(await ev(lisp, "(vlax-curve-getParamAtPoint s '(7.5 2.5))"), 0.5, 1e-9);
  // rasyonel çeyrek daire: (10,0),(10,10),(0,10), ağırlık 1, √2/2, 1 → R = 10
  add(doc, { type: 'SPLINE', degree: 2, flag: 12, knots: [0, 0, 0, 1, 1, 1], controlPoints: [{ x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }], weights: [1, Math.SQRT1_2, 1] });
  await ev(lisp, '(setq r (entlast))');
  near(await ev(lisp, '(vlax-curve-getDistAtParam r 1)'), 5 * Math.PI, 1e-9); // 10·π/2
  nearPt(await ev(lisp, '(vlax-curve-getPointAtParam r 0.5)'), [10 * Math.SQRT1_2, 10 * Math.SQRT1_2, 0]);
  nearPt(await ev(lisp, `(vlax-curve-getPointAtDist r ${2.5 * Math.PI})`), [10 * Math.SQRT1_2, 10 * Math.SQRT1_2, 0], 1e-9);
  near(await ev(lisp, '(vlax-curve-getArea r)'), 50 * (Math.PI / 2 - 1), 1e-9); // r²/2·(θ − sinθ)
  nearPt(await ev(lisp, "(vlax-curve-getClosestPointTo r '(20 20))"), [10 * Math.SQRT1_2, 10 * Math.SQRT1_2, 0], 1e-9);
  // çok parçalı kübik B-spline, kontrol noktaları x ekseninde eşit aralıklı → eğri (0,0)–(4,0) doğrusu: uzunluk 4, s uzaklığındaki nokta (s, 0)
  add(doc, { type: 'SPLINE', degree: 3, flag: 8, knots: [0, 0, 0, 0, 1, 2, 2, 2, 2], controlPoints: [0, 1, 2, 3, 4].map((x) => ({ x, y: 0 })), weights: [] });
  near(await ev(lisp, '(vlax-curve-getEndParam (entlast))'), 2);
  near(await ev(lisp, '(vlax-curve-getDistAtParam (entlast) 2)'), 4, 1e-12);
  nearPt(await ev(lisp, '(vlax-curve-getPointAtDist (entlast) 2.6)'), [2.6, 0, 0], 1e-10);
  near(await ev(lisp, '(vlax-curve-getDistAtPoint (entlast) \'(1.3 0))'), 1.3, 1e-10);
  near(await ev(lisp, '(vlax-curve-getArea (entlast))'), 0, 1e-12);
  // uydurma noktalı SPLINE: uçlar uydurma noktalarından geçer
  add(doc, { type: 'SPLINE', degree: 3, flag: 8, fitPoints: [{ x: 0, y: 0 }, { x: 5, y: 3 }, { x: 10, y: 0 }], controlPoints: [], knots: [] });
  nearPt(await ev(lisp, '(vlax-curve-getStartPoint (entlast))'), [0, 0, 0]);
  nearPt(await ev(lisp, '(vlax-curve-getEndPoint (entlast))'), [10, 0, 0]);
  near(await ev(lisp, "(vlax-curve-getDistAtPoint (entlast) (vlax-curve-getPointAtDist (entlast) 7.0))"), 7, 1e-8);
  // eğri olmayan nesne → hata
  add(doc, { type: 'TEXT', text: 'X', startPoint: { x: 0, y: 0 }, textHeight: 2 });
  await assert.rejects(() => ev(lisp, '(vlax-curve-getEndParam (entlast))'), /eğri nesnesi bekleniyordu/);
});

test('curveFor: OCS z = −1 yay — parametre OCS açısı, noktalar WCS\'te', () => {
  // OCS'de merkez (−5,0), r = 2, 0..90°. N = (0,0,−1) için OCS X = WCS −X: WCS merkez (5,0).
  // Parametreler saklanan açılardır (0..π/2); başlangıç OCS (−3,0) → WCS (3,0), bitiş OCS (−5,2) → WCS (5,2).
  const C = curveFor({ type: 'ARC', center: { x: -5, y: 0, z: 0 }, radius: 2, startAngle: 0, endAngle: Math.PI / 2, extrusionDirection: { x: 0, y: 0, z: -1 } });
  near(C.t0, 0); near(C.t1, Math.PI / 2);
  nearPt(C.point(C.t0), [3, 0, 0]);
  nearPt(C.point(C.t1), [5, 2, 0]);
  nearPt(C.deriv(0), [0, 2, 0]); // OCS'de (0, r) → WCS (0, r): WCS'ten bakınca saat yönünde ilerler
  near(C.closest([5, 9, 0], false).t, Math.PI / 2);
  near(C.closest([2, 0, 0], false).t, 0);
});

test('VLA nesneleri: özellik okuma/yazma, geri alma, vla-delete', async () => {
  const { doc, lisp } = makeHost();
  doc.addLayer('E-PRIZ');
  const id = add(doc, { type: 'LINE', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 30, y: 40, z: 0 } });
  await ev(lisp, '(setq o (vlax-ename->vla-object (entlast)))');
  const o = await ev(lisp, 'o');
  assert.ok(o instanceof VlaObject);
  assert.match(show(o), /^#<VLA-OBJECT IAcadLine [0-9a-f]{8}>$/);
  assert.equal(show(await ev(lisp, '(type o)')), 'VLA-OBJECT');
  assert.equal(show(await ev(lisp, '(eq o (vlax-ename->vla-object (entlast)))')), 'T');
  assert.equal(show(await ev(lisp, '(equal (vlax-vla-object->ename o) (entlast))')), 'T');
  assert.equal(await ev(lisp, '(vla-get-ObjectName o)'), 'AcDbLine');
  near(await ev(lisp, '(vla-get-Length o)'), 50);
  assert.equal(show(await ev(lisp, '(vlax-safearray->list (vlax-variant-value (vla-get-EndPoint o)))')), '(30.0 40.0 0.0)');
  assert.equal(show(await ev(lisp, "(vlax-get o 'StartPoint)")), '(0.0 0.0 0.0)');
  assert.equal(await ev(lisp, '(vla-get-Layer o)'), '0');
  assert.equal(await ev(lisp, '(vla-get-Color o)'), 256n);
  assert.equal(await ev(lisp, '(vla-get-Linetype o)'), 'ByLayer');
  assert.equal(await ev(lisp, '(vla-get-Lineweight o)'), -1n);
  // yazma (her biri ayrı geri alma adımı)
  const undo0 = doc.undoStack.length;
  await ev(lisp, '(vla-put-EndPoint o (vlax-3d-point 60 80 0))');
  near(await ev(lisp, '(vla-get-Length o)'), 100);
  await ev(lisp, '(vla-put-Layer o "e-priz")'); // katman adı büyük/küçük harf duyarsız
  await ev(lisp, '(vlax-put-property o \'Color 1)');
  await ev(lisp, '(vlax-put-property o "Lineweight" 25)');
  await ev(lisp, '(vla-put-Linetype o "dashed")');
  const e = doc.items.get(id).e;
  assert.deepEqual([e.endPoint.x, e.endPoint.y, e.layer, e.colorIndex, e.lineweight, e.lineType], [60, 80, 'E-PRIZ', 1, 7, 'DASHED']);
  assert.equal(await ev(lisp, '(vlax-get-property o "Lineweight")'), 25n);
  assert.equal(await ev(lisp, '(vla-get-Linetype o)'), 'DASHED');
  assert.equal(doc.undoStack.length, undo0 + 5);
  for (let i = 0; i < 5; i++) doc.undo();
  const e0 = doc.items.get(id).e;
  assert.deepEqual([e0.endPoint.x, e0.layer, e0.colorIndex ?? 256], [30, '0', 256]);
  // hatalar
  await assert.rejects(() => ev(lisp, '(vla-put-Layer o "YOK")'), /katman yok/);
  await assert.rejects(() => ev(lisp, '(vla-get-Radius o)'), /bilinmeyen ad: Radius/);
  await assert.rejects(() => ev(lisp, "(vlax-put-property o 'Length 5.0)"), /salt okunur/);
  await assert.rejects(() => ev(lisp, '(vla-put-Length o 5.0)'), /tanımsız fonksiyon/); // salt okunur özelliğin vla-put-X işlevi yoktur
  await assert.rejects(() => ev(lisp, '(vla-put-Lineweight o 26)'), /geçersiz değer/);
  await assert.rejects(() => ev(lisp, '(vla-get-Layer (entlast))'), /VLA-OBJECT bekleniyordu/);
  assert.equal(show(await ev(lisp, "(vlax-property-available-p o 'Length)")), 'T');
  assert.equal(await ev(lisp, "(vlax-property-available-p o 'Length T)"), null);
  assert.equal(await ev(lisp, "(vlax-property-available-p o 'Radius)"), null);
  // tutamaç: yeni nesneye benzersiz tutamaç atanır, handent ile bulunur
  const h = await ev(lisp, '(vla-get-Handle o)');
  assert.match(h, /^[0-9A-F]+$/);
  assert.equal(show(await ev(lisp, `(equal (handent "${h}") (vlax-vla-object->ename o))`)), 'T');
  // silme + geri alma
  await ev(lisp, '(vla-delete o)');
  assert.equal(doc.items.has(id), false);
  assert.equal(show(await ev(lisp, '(vlax-erased-p o)')), 'T');
  await assert.rejects(() => ev(lisp, '(vla-get-Layer o)'), /silinmiş/);
  doc.undo();
  assert.equal(doc.items.has(id), true);
  assert.equal(await ev(lisp, '(vlax-erased-p o)'), null);
});

test('VLA nesneleri: daire, yay, çoklu çizgi, yazı, blok', async () => {
  const { doc, lisp } = makeHost();
  add(doc, { type: 'CIRCLE', center: { x: 0, y: 0, z: 0 }, radius: 5 });
  await ev(lisp, '(setq c (vlax-ename->vla-object (entlast)))');
  near(await ev(lisp, '(vla-get-Area c)'), 25 * Math.PI);
  near(await ev(lisp, '(vla-get-Circumference c)'), 10 * Math.PI);
  await ev(lisp, '(vla-put-Radius c 10)');
  near(await ev(lisp, '(vla-get-Area c)'), 100 * Math.PI);
  await ev(lisp, '(vla-put-Area c (* 4 pi))'); // r = √(A/π) = 2
  near(await ev(lisp, '(vla-get-Radius c)'), 2);
  await ev(lisp, "(vla-put-Center c (vlax-3d-point '(1 2 0)))");
  assert.equal(show(await ev(lisp, "(vlax-get c 'Center)")), '(1.0 2.0 0.0)');

  add(doc, { type: 'ARC', center: { x: 0, y: 0, z: 0 }, radius: 10, startAngle: 0, endAngle: Math.PI / 2 });
  await ev(lisp, '(setq a (vlax-ename->vla-object (entlast)))');
  assert.equal(await ev(lisp, '(vla-get-ObjectName a)'), 'AcDbArc');
  near(await ev(lisp, '(vla-get-ArcLength a)'), 5 * Math.PI);
  near(await ev(lisp, '(vla-get-Area a)'), 50 * (Math.PI / 2 - 1));
  assert.equal(show(await ev(lisp, "(vlax-get a 'EndPoint)")), '(6.12323e-16 10.0 0.0)');
  await assert.rejects(() => ev(lisp, '(vla-put-StartPoint a (vlax-3d-point 0 0 0))'), /salt okunur/);

  add(doc, { type: 'LWPOLYLINE', flag: 0, vertices: [{ x: 0, y: 0, bulge: 0 }, { x: 10, y: 0, bulge: 1 }, { x: 10, y: 10, bulge: 0 }] });
  await ev(lisp, '(setq p (vlax-ename->vla-object (entlast)))');
  assert.equal(await ev(lisp, '(vla-get-ObjectName p)'), 'AcDbPolyline');
  assert.equal(show(await ev(lisp, '(vla-get-Closed p)')), ':VLAX-FALSE');
  assert.equal(await ev(lisp, "(vlax-get p 'Closed)"), 0n);
  near(await ev(lisp, '(vla-get-Length p)'), 10 + 5 * Math.PI);
  assert.equal(show(await ev(lisp, '(vlax-safearray->list (vlax-variant-value (vla-get-Coordinates p)))')), '(0.0 0.0 10.0 0.0 10.0 10.0)');
  await ev(lisp, '(vla-put-Closed p :vlax-true)');
  assert.equal(show(await ev(lisp, '(vla-get-Closed p)')), ':VLAX-TRUE');
  near(await ev(lisp, '(vla-get-Area p)'), 50 + 12.5 * Math.PI);
  // köşe koordinatlarını değiştir: var olan köşelerin bulge'ı korunur, yeni köşe bulge 0
  await ev(lisp, `(setq sa (vlax-make-safearray vlax-vbDouble '(0 . 7)))
    (vlax-safearray-fill sa '(0 0 20 0 20 10 0 10))
    (vla-put-Coordinates p (vlax-make-variant sa))`);
  const pe = [...doc.items.values()].at(-1).e;
  assert.deepEqual(pe.vertices.map((v) => [v.x, v.y, v.bulge || 0]), [[0, 0, 0], [20, 0, 1], [20, 10, 0], [0, 10, 0]]);
  assert.equal(pe.flag & 1, 1);

  add(doc, { type: 'TEXT', text: 'DAĞITIM PANOSU', startPoint: { x: 1, y: 2, z: 0 }, endPoint: { x: 5, y: 2, z: 0 }, textHeight: 2.5, rotation: 0, halign: 1 });
  await ev(lisp, '(setq t1 (vlax-ename->vla-object (entlast)))');
  assert.equal(await ev(lisp, '(vla-get-TextString t1)'), 'DAĞITIM PANOSU');
  near(await ev(lisp, '(vla-get-Height t1)'), 2.5);
  await ev(lisp, '(vla-put-TextString t1 "ADP-1") (vla-put-Height t1 3.5) (vla-put-Rotation t1 (/ pi 2))');
  await ev(lisp, '(vla-put-InsertionPoint t1 (vlax-3d-point 11 12 0))');
  const te = [...doc.items.values()].at(-1).e;
  assert.deepEqual([te.text, te.textHeight, te.startPoint.x, te.startPoint.y, te.endPoint.x, te.endPoint.y], ['ADP-1', 3.5, 11, 12, 15, 12]); // hizalama noktası da ötelenir
  near(te.rotation, Math.PI / 2);
  await assert.rejects(() => ev(lisp, '(vla-put-Height t1 0)'), /pozitif/);

  doc.blocks.set('PRIZ', { name: 'PRIZ', basePoint: { x: 0, y: 0 }, entities: [{ type: 'CIRCLE', layer: '0', center: { x: 0, y: 0 }, radius: 1 }] });
  add(doc, { type: 'INSERT', name: 'PRIZ', insertionPoint: { x: 5, y: 5, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 });
  await ev(lisp, '(setq b (vlax-ename->vla-object (entlast)))');
  assert.equal(await ev(lisp, '(vla-get-ObjectName b)'), 'AcDbBlockReference');
  await ev(lisp, "(vlax-put b 'InsertionPoint '(7 8 0)) (vlax-put b 'Rotation 0.5)");
  const be = [...doc.items.values()].at(-1).e;
  assert.deepEqual([be.insertionPoint.x, be.insertionPoint.y, be.rotation], [7, 8, 0.5]);
});

test('VARIANT ve SAFEARRAY sarmalayıcıları', async () => {
  const { lisp } = makeHost();
  assert.equal(await ev(lisp, '(vlax-variant-type (vlax-make-variant 5))'), 3n);        // vlax-vbLong
  assert.equal(await ev(lisp, '(vlax-variant-type (vlax-make-variant 2.5))'), 5n);      // vlax-vbDouble
  assert.equal(await ev(lisp, '(vlax-variant-type (vlax-make-variant "a"))'), 8n);      // vlax-vbString
  assert.equal(await ev(lisp, '(vlax-variant-type (vlax-make-variant))'), 0n);          // vlax-vbEmpty
  assert.equal(await ev(lisp, '(vlax-variant-value (vlax-make-variant 5 vlax-vbDouble))'), 5);
  assert.equal(show(await ev(lisp, '(vlax-variant-value (vlax-make-variant 1 vlax-vbBoolean))')), ':VLAX-TRUE');
  assert.equal(await ev(lisp, '(vlax-variant-type (vlax-3d-point 1 2))'), 8197n);       // vlax-vbArray + vlax-vbDouble
  assert.equal(show(await ev(lisp, '(vlax-safearray->list (vlax-variant-value (vlax-3d-point 1 2)))')), '(1.0 2.0 0.0)');
  assert.equal(show(await ev(lisp, '(type (vlax-3d-point 1 2))')), 'VARIANT');
  // 2 boyutlu dizi
  const r = await ev(lisp, `(setq m (vlax-make-safearray vlax-vbInteger '(1 . 2) '(0 . 2)))
    (vlax-safearray-fill m '((1 2 3) (4 5 6)))
    (vlax-safearray-put-element m 2 0 40)
    (list (vlax-safearray->list m) (vlax-safearray-get-element m 1 2) (vlax-safearray-get-dim m)
          (vlax-safearray-get-l-bound m 1) (vlax-safearray-get-u-bound m 2) (vlax-safearray-type m))`);
  assert.equal(show(r), '(((1 2 3) (40 5 6)) 3 2 1 2 2)');
  assert.equal(show(await ev(lisp, '(type m)')), 'SAFEARRAY');
  await assert.rejects(() => ev(lisp, '(vlax-safearray-get-element m 3 0)'), /sınır dışında/);
  await assert.rejects(() => ev(lisp, "(vlax-safearray-fill m '((1.5 2 3)))"), /tam sayı bekleniyordu/);
  // var olan TYPE davranışı bozulmaz
  assert.equal(show(await ev(lisp, "(list (type 1) (type 1.0) (type \"a\") (type 'a) (type nil))")), '(INT REAL STR SYM NIL)');
});
