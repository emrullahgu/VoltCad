// (command …) ve .scr: AutoCAD istem sırasıyla betik komutları (src/cmdscript.js, src/cmdscript2.js), RSCRIPT / RESUME / DELAY
import test from 'node:test';
import assert from 'node:assert/strict';
import { world, line, circ, pl } from './r5-lisp-host.mjs';
const near = (a, b, m) => assert.ok(Math.abs(a - b) < 1e-6, `${m || ''} ${a} ≠ ${b}`);

test('TRIM ve EXTEND: kenar, Enter, nesne + nokta', async () => {
  const w = world(); w.add(line(0, 0, 10, 0), line(5, -5, 5, 5));
  await w.ev('(setq a (entnext) b (entnext a)) (command "_.TRIM" b "" (list a (list 9.0 0.0)) "")');
  near(w.ents('LINE')[0].endPoint.x, 5, 'kırpma');
  const w2 = world(); w2.add(line(0, 0, 3, 0), line(5, -5, 5, 5));
  await w2.ev('(setq a (entnext) b (entnext a)) (command "_.EXTEND" b "" (list a (list 2.9 0.0)) "")');
  near(w2.ents('LINE')[0].endPoint.x, 5, 'uzatma');
});

test('OFFSET, -ARRAY, EXPLODE ve tek geri alma', async () => {
  const w = world(); w.add(circ(0, 0, 5));
  await w.ev('(command "_.OFFSET" 2 (list (entlast) (list 5.0 0.0)) (list 20.0 0.0) "")');
  assert.deepEqual(w.ents('CIRCLE').map((e) => e.radius), [5, 7]);
  await w.ev('(command "_.-ARRAY" (entlast) "" "_R" 2 3 10 20)');
  assert.equal(w.ents('CIRCLE').length, 7); w.doc.undo(); assert.equal(w.ents('CIRCLE').length, 2);
  await w.ev('(command "_.-ARRAY" (entlast) "" "_P" (list 100.0 0.0) 4 360 "_Y")'); assert.equal(w.ents('CIRCLE').length, 5);
  assert.deepEqual(w.ents('CIRCLE').slice(-3).map((e) => [e.center.x, e.center.y].map((v) => Math.round(v) + 0)), [[100, -100], [200, 0], [100, 100]], 'kopyalar 100,0 çevresinde');
  const x = world(); x.add(pl([[0, 0], [10, 0], [10, 5]], true)); await x.ev('(command "_.EXPLODE" (entlast))'); assert.equal(x.ents('LINE').length, 3);
});

test('-HATCH: desen, ölçek, açı, seçim; -BOUNDARY iç nokta', async () => {
  const w = world(); w.add(pl([[0, 0], [10, 0], [10, 10], [0, 10]], true));
  await w.ev('(command "_.-HATCH" "_P" "ANSI31" 2 45 "_S" (entlast) "" "")');
  const h = w.ents('HATCH')[0]; assert.equal(h.patternName, 'ANSI31'); near(h.patternScale, 2); near(h.patternAngle, Math.PI / 4);
  await w.ev('(command "_.-BOUNDARY" (list 5.0 5.0) "")'); assert.equal(w.ents('LWPOLYLINE').length, 2);
});

test('DIMLINEAR / DIMALIGNED: metin seçeneği, nesne seçimi', async () => {
  const w = world(); w.add(line(0, 0, 30, 40));
  await w.ev('(command "_.DIMLINEAR" (list 0.0 0.0) (list 30.0 40.0) "_T" "L=<>" (list 15.0 -5.0)) (command "_.DIMALIGNED" "" (list (entnext) (list 15.0 20.0)) (list 0.0 20.0))');
  const d = w.ents('DIMENSION'); assert.deepEqual(d.map((e) => e.dimensionType), [0, 1]); assert.equal(d[0].text, 'L=<>');
});

test('-PURGE, -RENAME, -GROUP, UCS, MATCHPROP, DRAWORDER, DONUT', async () => {
  const w = world(); w.doc.addLayer('BOS'); const [a, b] = w.add(line(0, 0, 1, 0, { layer: 'KAT1' }), line(0, 1, 1, 1));
  await w.ev('(command "_.-PURGE" "_LA" "*" "_N")'); assert.ok(!w.doc.layers.has('BOS')); assert.ok(w.doc.layers.has('KAT1'));
  await w.ev('(command "_.-RENAME" "_LA" "KAT1" "KAT2")'); assert.equal(w.doc.items.get(a).e.layer, 'KAT2');
  await w.ev('(command "_.MATCHPROP" (entnext) (entlast) "")'); assert.equal(w.doc.items.get(b).e.layer, 'KAT2');
  await w.ev('(command "_.-GROUP" "_C" "G1" "açıklama" (ssget "X") "")'); assert.deepEqual([...w.doc.groups.values()].map((g) => [g.name, g.ids.length]), [['G1', 2]]);
  await w.ev('(command "_.DRAWORDER" (entnext) "" "_F")'); assert.equal(w.doc.order.at(-1), a);
  await w.ev('(command "_.DONUT" 2 4 (list 0.0 0.0) "")'); assert.equal(w.ents('LWPOLYLINE').length, 1);
});

test('betik: DELAY, RSCRIPT sınırı ve hatadan sonra RESUME', async () => {
  const w = world(), t0 = Date.now(); await w.script('DELAY 60\nLINE 0,0 1,1 \n'); assert.ok(Date.now() - t0 >= 50); assert.equal(w.ents('LINE').length, 1);
  const x = world(); await assert.rejects(() => x.script('LINE 0,0 1,1 \nYOKKOMUT\nLINE 0,0 5,5 \n'));
  assert.equal(x.ents('LINE').length, 1); await x.eng.resumeScript();
  assert.equal(x.ents('LINE').length, 2);
  await assert.rejects(() => world().ev('(command "RSCRIPT")'));
});
