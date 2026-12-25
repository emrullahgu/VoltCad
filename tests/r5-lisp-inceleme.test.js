// AutoLISP inceleme bulguları: her sınama bir kez yanlış çıkmış davranışı korur (dil, nesne kayıtları, komutlar, geri alma, hız)
import test from 'node:test';
import assert from 'node:assert/strict';
import { world, line, circ, pl } from './r5-lisp-host.mjs';
import { parseScript } from '../src/cmdengine.js';

const eqs = async (w, rows) => { for (const [s, r] of rows) assert.equal(await w.ev(s), r, s); };
const snap = (w) => JSON.stringify(w.ents());

test('dil: tam sayı taşması, tanımsız işlevler, REM / MIN, LSH, WCMATCH, okuyucu hataları', async () => {
  const w = world();
  await eqs(w, [
    ['(type (* 65536 65536))', 'REAL'], ['(type (1+ 2147483647))', 'REAL'], ['(type (+ 2147483646 1))', 'INT'],
    ['(rem 7 4 2)', '1'], ['(lsh -1 -28)', '15'], ['(lsh 1 32)', '0'],
    ['(wcmatch "abc" "a[~x]c")', 'T'], ['(wcmatch "a^b" "a^b")', 'T'], ['(+ 1 2)', '3'],
  ]);
  for (const s of ['(sqrt -1)', '(log 0)', '(log -2)', '(rem 5 0)', '(/ 5 0)', '(princ "açık', '(+ 1 2) ;| kapanmadı']) await assert.rejects(() => w.ev(s), (e) => !/undefined|Unexpected|NaN|Invalid|not a/i.test(e.message), s);
  const t0 = performance.now(); assert.equal(await w.ev(`(wcmatch "${'a'.repeat(300)}" "*a*a*a*a*a*a*a*a*a*b")`), 'nil'); assert.ok(performance.now() - t0 < 500, 'kalıp geri izlemesi yok');
});

test('sonsuz özyineleme belleği doldurmadan kesilir, sonra yorumlayıcı çalışır', async () => {
  const w = world();
  await assert.rejects(() => w.ev('(progn (defun s (n) (s (1+ n))) (s 0))'), /özyineleme çok derin/);
  await eqs(w, [['(progn (defun r (n) (if (= n 0) 0 (1+ (r (1- n))))) (r 5000))', '5000'], ['(vl-catch-all-error-p (vl-catch-all-apply (quote s) (list 0)))', 'T'], ['n', 'nil']]);
});

test('entmake / entmod: geçersiz değer ve olmayan tablo kaydı belgeyi bozmaz', async () => {
  const w = world([]); w.add(line(0, 0, 10, 0)); const b = snap(w);
  for (const s of [
    `(entmake '((0 . "CIRCLE") (10 0.0 0.0 0.0) (40 . 0.0)))`, `(entmake '((0 . "CIRCLE") (10 0.0 0.0 0.0) (40 . -2.0)))`,
    `(entmake '((0 . "LINE") (8 . "a|b") (10 0.0 0.0 0.0) (11 1.0 0.0 0.0)))`, `(entmake '((0 . "LINE") (6 . "YOKTIP") (10 0.0 0.0 0.0) (11 1.0 0.0 0.0)))`,
    `(entmake '((0 . "LINE") (67 . 1) (10 0.0 0.0 0.0) (11 1.0 0.0 0.0)))`, `(entmod (append (entget (entlast)) '((6 . "YOKTIP"))))`,
    `(entmake '((0 . "LAYER") (2 . "YENI") (70 . 0) (62 . 3) (6 . "YOKTIP")))`,
  ]) assert.equal(await w.ev(s), 'nil', s);
  assert.equal(snap(w), b); assert.deepEqual([...w.doc.layers.keys()], ['0']);
});

test('ActiveX: sıfır yükseklik, bozuk elips, olmayan yazı stili, sıfır ölçek reddedilir', async () => {
  const w = world(); await w.ev('(setq ms (vla-get-modelspace (vla-get-activedocument (vlax-get-acad-object))) p (vlax-3d-point 0 0 0))');
  for (const s of ['(vla-addtext ms "a" p 0)', '(vla-addtext ms "a" p -5)', '(vla-addellipse ms p (vlax-3d-point 5 0 0) 0)', '(vla-addellipse ms p (vlax-3d-point 5 0 0) 3)', '(vla-addcircle ms p (exp 1000))']) await assert.rejects(() => w.ev(s), undefined, s);
  assert.equal(w.ents().length, 0);
  await w.ev('(setq o (vla-addtext ms "a" p 2.5))'); await assert.rejects(() => w.ev('(vla-put-stylename o "YOK")'), /yazı stili yok/); assert.equal(w.ents()[0].styleName, 'Standard');
  await w.ev('(vla-addline (vla-add (vla-get-blocks (vla-get-activedocument (vlax-get-acad-object))) p "B") p (vlax-3d-point 1 0 0))');
  await assert.rejects(() => w.ev('(vla-insertblock ms p "B" 0 1 1 0)'), /ölçek sıfır/);
});

test('ölçü: 42 grubu ve Measurement gerçek değeri verir', async () => {
  const w = world(); await w.ev(`(command "_.DIMLINEAR" '(0 0) '(10 5) "_V" '(15 5))`);
  await eqs(w, [['(cdr (assoc 42 (entget (entlast))))', '5.0'], ['(vla-get-measurement (vlax-ename->vla-object (entlast)))', '5.0']]);
});

test('kilitli katmandaki nesneyi komutlar değiştirmez; kopya serbesttir', async () => {
  const w = world(); w.add(line(0, 0, 10, 0, { layer: 'K' }), pl([[0, 0], [10, 0], [10, 10]], false, { layer: 'K' }), circ(0, 0, 3, { layer: 'K' }));
  await w.ev('(setq a (entnext) p (entnext a) c (entnext p))'); w.doc.layers.get('K').locked = true; const b = snap(w);
  for (const s of ['"_.ERASE" a ""', `"_.MOVE" a "" '(0 0) '(5 5)`, `"_.ROTATE" a "" '(0 0) 90`, `"_.SCALE" a "" '(0 0) 2`, `"_.MIRROR" a "" '(0 0) '(0 5) "_Y"`, '"_.CHPROP" a "" "_C" 1 ""', '"_.EXPLODE" p',
    `"_.BREAK" (list a '(3 0)) '(6 0)`, `"_.TRIM" c "" (list a '(1 0)) ""`, '"_.PEDIT" p "_W" 3 ""', '"_.LENGTHEN" "_DE" 5 a ""', `"_.ALIGN" a "" '(0 0) '(1 1) ""`, `"_.STRETCH" a "" '(0 0) '(5 5)`, '"_.OVERKILL" a "" ""', '"_.JOIN" a p ""']) await w.ev(`(command ${s})`);
  assert.equal(snap(w), b);
  await w.ev(`(command "_.COPY" a "" '(0 0) '(5 5) "")`); assert.equal(w.ents().length, 4);
});

test('BREAK ve TRIM ilk parçada nesne adını ve tutamacı korur, U geri getirir', async () => {
  const w = world(); w.add(line(0, 0, 10, 0)); await w.ev('(setq a (entlast) h (cdr (assoc 5 (entget a))))');
  await w.ev(`(command "_.BREAK" (list a '(3 0)) '(6 0))`);
  assert.deepEqual(w.ents().map((e) => [e.startPoint.x, e.endPoint.x]), [[0, 3], [6, 10]]);
  await eqs(w, [['(cdr (assoc 11 (entget a)))', '(3.0 0.0 0.0)'], ['(= h (cdr (assoc 5 (entget a))))', 'T']]);
  assert.equal(new Set(w.ents().map((e) => e.handle)).size, 2); assert.equal(new Set(w.ents().map((e) => e.uid)).size, 2);
  await w.ev('(command "_.U")'); assert.deepEqual(w.ents().map((e) => e.endPoint.x), [10]);
  w.add(circ(5, 0, 2)); await w.ev(`(command "_.TRIM" (entlast) "" (list a '(5 0)) "")`);
  assert.equal(await w.ev('(cdr (assoc 11 (entget a)))'), '(3.0 0.0 0.0)'); assert.equal(w.ents('LINE').length, 2);
});

test('BREAK, TRIM ve OFFSET betikte de XLINE / RAY ile çalışır (ekrandaki komutla aynı sonuç)', async () => {
  const inf = (type) => ({ type, layer: '0', firstPoint: { x: 0, y: 0, z: 0 }, unitDirection: { x: 1, y: 0, z: 0 } });
  const see = (w) => w.ents().map((e) => [e.type, (e.firstPoint || e.startPoint).x, e.endPoint ? e.endPoint.x : e.unitDirection.x]);
  const run = async (e, cmd) => { const w = world(); w.add(e); await w.ev('(setq a (entlast))'); await w.ev(`(command ${cmd})`); return w; };
  const x = await run(inf('XLINE'), `"_.BREAK" (list a '(30 0)) '(60 0)`);
  assert.deepEqual(see(x), [['RAY', 30, -1], ['RAY', 60, 1]]);
  await x.ev('(command "_.U")'); assert.deepEqual(see(x), [['XLINE', 0, 1]]);
  assert.deepEqual(see(await run(inf('RAY'), `"_.BREAK" (list a '(30 0)) '(60 0)`)), [['LINE', 0, 30], ['RAY', 60, 1]]);
  assert.deepEqual(see(await run(inf('RAY'), `"_.BREAK" (list a '(30 0)) '(30 0)`)), [['LINE', 0, 30], ['RAY', 30, 1]]);
  assert.deepEqual((await run(inf('XLINE'), `"_.OFFSET" 5 (list a '(30 0)) '(0 9) ""`)).ents().map((e) => e.firstPoint.y), [0, 5]);
  const w = world(); w.add(inf('XLINE'), line(40, -5, 40, 5)); await w.ev('(setq a (entnext))');
  await w.ev(`(command "_.TRIM" (entlast) "" (list a '(90 0)) "")`); assert.deepEqual(w.ents().map((e) => e.type), ['RAY', 'LINE']);
});

test('RECTANG seçenekleri, CIRCLE Ttr ve seçimle sınırlı OVERKILL', async () => {
  const w = world(), area = async (s) => { await w.ev(`(command "_.RECTANG" ${s})`); return Number(await w.ev('(vlax-curve-getarea (entlast))')); };
  assert.ok(Math.abs(await area(`"_F" 2 '(0 0) '(20 10)`) - (200 - (4 - Math.PI) * 4)) < 1e-3);
  assert.equal(await area(`"_F" 0 '(0 0) "_D" 30 15 '(1 1)`), 450); assert.equal(await area(`"_C" 1 2 '(0 0) "_A" 200 "_L" 20`), 200);
  assert.equal(await area(`"_C" 0 0 '(0 0) "_R" 45 '(0 10)`), 50);
  await w.ev(`(progn (command "_.LINE" '(0 0) '(50 0) "") (setq a (entlast)) (command "_.LINE" '(0 0) '(0 50) "") (setq b (entlast)) (command "_.CIRCLE" "_T" (list a '(10 0)) (list b '(0 10)) 5))`);
  const c = w.ents('CIRCLE')[0]; assert.deepEqual([c.center.x, c.center.y, c.radius].map((v) => +v.toFixed(9)), [5, 5, 5]);
  const o = world(); o.add(line(0, 0, 10, 0), line(0, 0, 10, 0)); await o.ev('(setq s (ssget "X"))'); o.add(line(0, 5, 10, 5), line(0, 5, 10, 5));
  await o.ev('(command "_.OVERKILL" s "" "")'); assert.deepEqual(o.ents().map((e) => e.startPoint.y), [0, 5, 5]);
});

test('bir komut tek geri alma adımıdır; yeni katman geri alınır; UNDO grubu ve işareti bozulmaz', async () => {
  const w = world(); await w.ev('(command "_.-LAYER" "_M" "X" "_C" 1 "" "")');
  assert.equal(w.doc.undoStack.length, 1); assert.equal(w.doc.dirty, true);
  await w.ev('(command "_.U")'); await eqs(w, [['(tblsearch "LAYER" "X")', 'nil'], ['(getvar "CLAYER")', '"0"']]);
  await w.ev('(command "_.REDO")'); assert.equal(await w.ev('(cdr (assoc 62 (tblsearch "LAYER" "X")))'), '1');
  w.add(line(0, 0, 1, 1)); await w.ev('(command "_.CHPROP" (entlast) "" "_LA" "YENI" "_C" 3 "")'); assert.equal(w.ents()[0].layer, 'YENI');
  await w.ev('(command "_.U")'); assert.equal(w.ents()[0].layer, '0'); assert.equal(w.doc.layers.has('YENI'), false);
  await w.ev(`(progn (command "_.UNDO" "_BE") (command "_.-LAYER" "_N" "P,Q" "") (command "_.LINE" '(0 0) '(5 5) "") (command "_.UNDO" "_E"))`);
  await w.ev('(command "_.U")'); assert.equal(w.ents().length, 1); assert.equal(w.doc.layers.has('Q'), false);
  await w.ev('(progn (command "_.UNDO" "_M") (command "_.-LAYER" "_N" "P,Q" "") (command "_.UNDO" "_B"))'); assert.equal(w.doc.layers.has('P'), false); assert.equal(w.ents().length, 1);
});

test('betik: yazı isteminde satırın kalanı boşluklarıyla tek yanıttır', async () => {
  const w = world(), src = 'TEXT 0,0 2.5 0 Ana pano  (kat 1)\nCIRCLE 0,0 1\nTEXT\n0,0\n3\n0\nBir iki\nMTEXT 0,0 50,50 satır bir\nsatır iki\n\nTEXT 0,0 2 0 (strcat "a" " b")\nTEXT 0,0 2 0 "c d"\nCIRCLE 0,0 2\n';
  const want = ['Ana pano  (kat 1)', 1, 'Bir iki', 'satır bir\\Psatır iki', 'a b', 'c d', 2];
  await w.script(src); assert.deepEqual(w.ents().map((e) => e.text ?? e.radius), want);
  await w.eng.restartScript(); assert.deepEqual(w.ents().slice(7).map((e) => e.text ?? e.radius), want, 'RSCRIPT');
  assert.deepEqual(parseScript('TEXT 0,0 a b'), ['TEXT', '0,0', 'a', 'b'], 'belirteçler değişmedi');
});

test('ilişkili tarama kümesi: sınır taşınınca tarama izler, geri alma ve yeniden açma sonrası da', async () => {
  const w = world(); await w.ev(`(progn (command "_.PLINE" '(0 0) '(50 0) '(50 50) '(0 50) "_C") (setq p (entlast)) (command "_.-HATCH" "_P" "ANSI31" 1 0 "_S" p "" ""))`);
  await import('../src/ext/hatch2.js').catch(() => {});
  const x = () => w.doc.items.get(w.doc.order.at(-1)).bbox[0];
  const mv = () => w.ev(`(command "_.MOVE" p "" '(0 0) '(100 0))`);
  await mv(); assert.equal(x(), 100); await w.ev('(command "_.U")'); assert.equal(x(), 0); await mv(); assert.equal(x(), 100);
  await w.ev('(progn (command "_.ERASE" (entlast) "") (command "_.U"))'); await mv(); assert.equal(x(), 200, 'silinip geri gelen tarama');
  w.doc.loadNative(JSON.parse(JSON.stringify(w.doc.toNative())), 'x'); await w.ev('(setq p (entnext))'); await mv(); assert.equal(x(), 300, 'yeniden açılan çizim');
});

test('20.000 nesneli çizimde nesne başına entmod çizim boyuyla büyümez', async () => {
  const w = world(); w.doc.addEntities('h', Array.from({ length: 20000 }, (_, i) => ({ ...line(i, 0, i, 5), layer: '0', colorIndex: 256, isVisible: true })));
  const t0 = performance.now(); await w.ev(`(progn (setq s (ssget "X") k 0) (repeat 2000 (setq d (entget (ssname s k))) (entmod (subst '(8 . "B") (assoc 8 d) d)) (setq k (1+ k))))`);
  assert.ok(performance.now() - t0 < 4000, `${Math.round(performance.now() - t0)} ms`); assert.equal(w.ents().filter((e) => e.layer === 'B').length, 2000);
});
