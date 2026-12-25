// AutoLISP okuma incelemesi bulguları: ARC geçersiz geometri, ssget olumsuz süzgeç, tablo entmake/entmod, OFFSET Multiple/Undo, UNERASED
import test from 'node:test';
import assert from 'node:assert/strict';
import { world, line, circ, txt } from './r5-lisp-host.mjs';

const eqs = async (w, rows) => { for (const [s, r] of rows) assert.equal(await w.ev(s), r, s); };
const finite = (o) => { for (const v of Object.values(o)) if (typeof v === 'number') assert.ok(Number.isFinite(v)); else if (v && typeof v === 'object') finite(v); };

test('ARC: sıfır açı, kiriş yönü ve merkezdeki başlangıç çizime sonsuz / sıfır yarıçaplı yay eklemez', async () => {
  for (const a of ['"0,0" "_E" "100,0" "_A" 0', '"0,0" "_E" "100,0" "_A" 360', '"0,0" "_E" "100,0" "_D" 0', '"0,0" "_E" "0,0" "_A" 90', '"0,0" "_E" "0,0" "_R" 5', '"_C" "0,0" "0,0" "10,0"',
    '"_C" "0,0" "10,0" "_A" 0', '"_C" "0,0" "10,0" "_A" 360', '"_C" "0,0" "0,0" "_L" 5', '"_C" "0,0" "10,0" "_L" 0', '"_C" "0,0" "10,0" "_L" 25', '"_C" "0,0" "10,0" "20,0"', '"0,0" "_E" "10,0" "0,0"']) {
    const w = world(); await assert.rejects(w.ev(`(command "_.ARC" ${a})`), a); assert.equal(w.ents().length, 0, a);
  }
  const w = world(), last = () => w.ents().at(-1);
  await w.ev('(command "_.ARC" "0,0" "_E" "100,0" "_A" 90)'); assert.ok(Math.abs(last().radius - 50 * Math.SQRT2) < 1e-9);
  await w.ev('(command "_.ARC" "0,0" "_E" "100,0" "_A" 450)'); assert.ok(Math.abs(last().radius - 50 * Math.SQRT2) < 1e-9);
  await w.ev('(command "_.ARC" "0,0" "_E" "100,0" "_D" 90)'); assert.ok(Math.abs(last().radius - 50) < 1e-9);
  await w.ev('(command "_.ARC" "_C" "0,0" "10,0" "_A" 270)'); await w.ev('(command "_.ARC" "_C" "0,0" "10,0" "_L" 20)');
  assert.equal(w.ents('ARC').length, 5); w.ents().forEach(finite);
});

test('PLINE yayı tam ters yöne, POLYGON kenarı sıfır boyda: bozuk geometri yerine hata', async () => {
  const w = world();
  await assert.rejects(w.ev('(command "_.PLINE" "0,0" "10,0" "_A" "5,0" "")')); await assert.rejects(w.ev('(command "_.POLYGON" 4 "_E" "5,5" "5,5")'));
  assert.equal(w.ents().length, 0);
});

test('ssget: "eşit değil" süzgeci biçimli MTEXT ve eski 2B polyline için eşitliğin tam tersidir', async () => {
  const w = world(), n = async (f) => Number(await w.ev(`((lambda (s) (if s (sslength s) 0)) (ssget "_X" '(${f})))`));
  w.add({ type: 'MTEXT', text: '{\\fArial|b0;PANO}', insertionPoint: { x: 0, y: 0, z: 0 }, textHeight: 2.5 }, { type: 'POLYLINE2D', flag: 0, vertices: [{ x: 0, y: 0 }, { x: 5, y: 0 }] });
  for (const [eq, s] of [['(1 . "PANO")', '(0 . "MTEXT")'], ['(1 . "{*PANO}")', '(0 . "MTEXT")'], ['(0 . "LWPOLYLINE")', '(-4 . "<NOT") (0 . "MTEXT") (-4 . "NOT>")'], ['(0 . "POLYLINE")', '(-4 . "<NOT") (0 . "MTEXT") (-4 . "NOT>")']]) {
    assert.equal(await n(`${s} ${eq}`), 1, eq);
    for (const op of ['/=', '!=', '<>']) assert.equal(await n(`${s} (-4 . "${op}") ${eq}`), 0, op + eq);
    assert.equal(await n(`${s} ${eq.replace('. "', '. "~')}`), 0, '~' + eq);
    assert.equal(await n(`${s} (-4 . "/=") ${eq.replace('. "', '. "~')}`), 1, '/= ~' + eq);
  }
  assert.equal(await n('(0 . "MTEXT") (1 . "~PANO,PANO")'), 1); assert.equal(await n('(0 . "MTEXT") (-4 . "/=") (1 . "DEPO")'), 1); assert.equal(await n('(0 . "MTEXT") (1 . "~DEPO")'), 1);
  w.add(txt('A', 0, 0), line(0, 0, 1, 1)); assert.equal(await n('(0 . "~TEXT")'), 3); assert.equal(await n('(0 . "TEXT") (1 . "~A")'), 0);
});

test('tablo entmake: hatalı kayıt yarım katman / stil bırakmaz; entmod: sona eklenen grup geçerlidir', async () => {
  const w = world(), depth = () => w.doc.undoStack.length;
  for (const g of ['(62 . "abc")', '(420 . "x")', '(70 . "x")', '(370 . "x")', '(290 . "x")', '(6 . 5)']) {
    const n = depth(); assert.equal(await w.ev(`(entmake '((0 . "LAYER") (100 . "AcDbSymbolTableRecord") (2 . "ZZ") (70 . 0) ${g}))`), 'nil', g);
    assert.equal(await w.ev('(tblsearch "LAYER" "ZZ")'), 'nil', g); assert.equal(depth(), n);
  }
  assert.equal(await w.ev('(entmake \'((0 . "STYLE") (2 . "SS") (40 . "x")))'), 'nil'); assert.equal(await w.ev('(tblsearch "STYLE" "SS")'), 'nil');
  await w.ev(`(entmake '((0 . "LAYER") (2 . "ZZ") (70 . 0) (62 . 1)))`);
  const mod = (g) => w.ev(`(progn (setq d (entget (tblobjname "LAYER" "ZZ"))) (if (entmod (append d '(${g}))) T))`), get = (c) => w.ev(`(cdr (assoc ${c} (tblsearch "LAYER" "ZZ")))`);
  assert.equal(await mod('(62 . 3)'), 'T'); assert.equal(await get(62), '3');
  await mod('(420 . 1193046)'); assert.equal(await get(420), '1193046');
  await mod('(62 . 5)'); assert.equal(await get(62), '5'); assert.equal(await get(420), 'nil', 'yeni ACI eski gerçek rengin altında kalmaz');
  await mod('(70 . 4)'); assert.equal(await get(70), '4');
  await w.ev('(entmake \'((0 . "STYLE") (2 . "SS") (3 . "txt.shx") (40 . 0.0) (41 . 1.0)))');
  await w.ev(`(entmod (append (entget (tblobjname "STYLE" "SS")) '((41 . 0.8))))`); assert.equal(await w.ev('(cdr (assoc 41 (tblsearch "STYLE" "SS")))'), '0.8');
  assert.equal(await w.ev(`(cdr (assoc 2 (entget (entmakex '((0 . "LAYER") (2 . "K1") (62 . 1) (2 . "K2"))))))`), '"K2"');
});

test('entmod: değiştirilemeyen türde ortak başlık grupları denetlenmez, sona eklenen farklı grup reddedilir', async () => {
  const w = world(); await w.ev(`(progn (command "_.LEADER" '(0 0) '(5 5) "" "not" "") (setq en (entlast) d (entget en)))`);
  const id = w.doc.order.at(-1), t0 = w.doc.items.get(id).e.type;
  w.doc.modifyIds('x', [id], (e) => { e.type = 'LEADER'; e.vertices = [{ x: 0, y: 0, z: 0 }, { x: 5, y: 5, z: 0 }]; e.handle = 'AB'; }); assert.ok(t0);
  assert.equal(await w.ev(`(progn (setq d (entget en)) (if (entmod (subst '(5 . "FFF") (assoc 5 d) d)) T))`), 'T');
  assert.equal(w.doc.items.get(id).e.handle, 'AB');
  assert.equal(await w.ev(`(entmod (append d '((71 . 0))))`), 'nil');
  assert.equal(await w.ev(`(entmod (append d '((10 9.0 9.0 0.0))))`), 'nil');
  assert.equal(await w.ev(`(progn (entmod (append d '((8 . "YENI")))) (cdr (assoc 8 (entget en))))`), '"YENI"');
});

test('OFFSET: Multiple son sonuçtan sürer, Undo son ötelemeyi geri alır', async () => {
  const w = world(), ys = () => w.ents('LINE').map((e) => Math.round(e.startPoint.y)).sort((a, b) => a - b), [a] = w.add(line(0, 0, 100, 0));
  await w.ev('(progn (setq e (ssname (ssget "_X") 0)) (command "_.OFFSET" 5 (list e \'(50 0)) "_M" "50,10" "50,20" "" ""))');
  assert.deepEqual(ys(), [0, 5, 10]); assert.equal(w.eng.commandActive(), false);
  await w.ev('(command "_.OFFSET" 5 (list e \'(50 0)) "_M" "50,-10" "50,-20" "_U" "50,-20" "_U" "_U" "" "")'); assert.deepEqual(ys(), [0, 5, 10]);
  await w.ev('(command "_.OFFSET" 5 (list e \'(50 0)) "50,-10" (list e \'(50 0)) "_U" "50,-30" "")'); assert.deepEqual(ys(), [-5, 0, 5, 10]);
  await w.ev('(command "_.OFFSET" "_E" "_Y" 5 (list e \'(50 0)) "_M" "50,-20" "50,-30" "_E")'); assert.deepEqual(ys(), [-10, -5, -5, 5, 10]); assert.ok(!w.doc.items.has(a));
  const v = world(); v.add(line(0, 0, 100, 0)); await v.ev('(progn (setq e (ssname (ssget "_X") 0)) (command "_.OFFSET" "_T" (list e \'(50 0)) "_M" "50,3" "50,8" "" ""))');
  assert.deepEqual(v.ents('LINE').map((e) => Math.round(e.startPoint.y)), [0, 3, 8]);
});

test('reaktör: geri al / yinele ve geri getirme silindi / geri geldi olaylarını üretir', async () => {
  const w = world(); w.add(circ(0, 0, 1));
  await w.ev(`(progn (defun f1 (r p) (setq *o* (cons "ER" *o*))) (defun f2 (r p) (setq *o* (cons "UN" *o*))) (defun f3 (r p) (setq *o* (cons "AP" *o*))) (defun f4 (r p) (setq *o* (cons "MO" *o*))) (defun f5 (o r p) (setq *o* (cons "er" *o*))) (defun f6 (o r p) (setq *o* (cons "un" *o*))) (defun f7 (o r p) (setq *o* (cons "mo" *o*)))
    (setq *o* nil c (ssname (ssget "_X") 0)) (vlr-acdb-reactor nil '((:vlr-objectErased . f1) (:vlr-objectUnErased . f2) (:vlr-objectAppended . f3) (:vlr-objectModified . f4)))
    (vlr-object-reactor (list (vlax-ename->vla-object c)) nil '((:vlr-erased . f5) (:vlr-unerased . f6) (:vlr-modified . f7))))`);
  const log = async (s) => { await w.ev('(setq *o* nil)'); if (s) await w.ev(s); await w.lisp.flushReactors?.(); return w.ev('(reverse *o*)'); };
  const doc = async (f) => { await w.ev('(setq *o* nil)'); f(); await new Promise((r) => setTimeout(r, 10)); return w.ev('(reverse *o*)'); };
  assert.equal(await log('(command "_.ERASE" c "")'), '("ER" "er")');
  assert.equal(await doc(() => w.doc.undo()), '("UN" "un")'); assert.equal(await doc(() => w.doc.redo()), '("ER" "er")'); await doc(() => w.doc.undo());
  assert.equal(await log('(entdel c)'), '("ER" "er")'); assert.equal(await log('(entdel c)'), '("UN" "un")');
  await log('(vla-put-Radius (vlax-ename->vla-object c) 3.0)'); assert.equal(await doc(() => w.doc.undo()), '("MO" "mo")');
  assert.equal(await log(`(command "_.LINE" '(0 0) '(1 1) "")`), '("AP")'); assert.equal(await doc(() => w.doc.undo()), '("ER")'); assert.equal(await doc(() => w.doc.redo()), '("UN")');
  // birleşik adım (UNDO Begin/End): alt adımların olayları da üretilir
  await w.ev('(progn (command "_.UNDO" "_BE") (vla-put-Radius (vlax-ename->vla-object c) 4.0) (command "_.ERASE" c "") (command "_.UNDO" "_E"))');
  assert.equal(await doc(() => w.doc.undo()), '("UN" "un" "MO" "mo")'); assert.equal(await doc(() => w.doc.redo()), '("MO" "mo" "ER" "er")');
});

test('reaktör: geri alma sırasında çağrılan işlev çizimi değiştiremez — geri al / yinele zinciri kopmaz', async () => {
  const w = world(); w.add(circ(0, 0, 1), txt('alan', 5, 5));
  await w.ev(`(progn (defun f8 (o r p / d) (setq d (entget x)) (entmod (subst (cons 1 (rtos (vla-get-Radius o) 2 0)) (assoc 1 d) d)))
    (setq c (ssname (ssget "_X" '((0 . "CIRCLE"))) 0) x (ssname (ssget "_X" '((0 . "TEXT"))) 0))
    (vlr-object-reactor (list (vlax-ename->vla-object c)) nil '((:vlr-modified . f8))))`);
  const st = () => [w.ents('CIRCLE')[0].radius, w.ents('TEXT')[0].text], tick = () => new Promise((r) => setTimeout(r, 10));
  await w.ev('(vla-put-Radius (vlax-ename->vla-object c) 3.0)'); await tick(); assert.deepEqual(st(), [3, '3']);
  w.doc.undo(); await tick(); w.doc.undo(); await tick(); assert.deepEqual(st(), [1, 'alan']);
  assert.equal(w.doc.redoStack.length, 2); w.doc.redo(); await tick(); w.doc.redo(); await tick(); assert.deepEqual(st(), [3, '3']);
  await w.ev('(vla-put-Radius (vlax-ename->vla-object c) 4.0)'); await tick(); assert.deepEqual(st(), [4, '4']);
});

test('reaktör: geri alma olayında katman yaratma / değiştirme de reddedilir, yineleme geçmişi kalır', async () => {
  const w = world(), tick = () => new Promise((r) => setTimeout(r, 15)); w.add(circ(0, 0, 1));
  await w.ev(`(progn (setq c (ssname (ssget "_X") 0)) (vla-put-Radius (vlax-ename->vla-object c) 3.0)
    (defun f9 (o r p) (entmake '((0 . "LAYER") (2 . "ZZ") (70 . 0) (62 . 3))) (command "_.LINE" "0,0" "5,5" "") (command "_.-LAYER" "_M" "QQ" "" "_C" 1 "0" ""))
    (vlr-object-reactor (list (vlax-ename->vla-object c)) nil '((:vlr-modified . f9))))`);
  const color = w.doc.layers.get('0').color; w.doc.undo(); await tick();
  assert.deepEqual([...w.doc.layers.keys()], ['0']); assert.equal(w.doc.layers.get('0').color, color); assert.equal(w.editor.currentLayer, '0'); assert.equal(w.ents().length, 1);
  assert.equal(w.doc.redoStack.length, 1); assert.match(w.text(), /reaktör:/);
  w.doc.redo(); await tick(); assert.equal(w.ents('CIRCLE')[0].radius, 3);
});

test('sonsuz yarıçap reddedilir; sıfır boylu PLINE yay kapanışı hata vermez; sona eklenen -3 grubu geçerlidir', async () => {
  for (const s of ['"_.CIRCLE" "0,0" "1e999"', '"_.POLYGON" 5 "0,0" "_I" "1e999"', '"_.DONUT" 1 "1e999" "0,0" ""']) { const w = world(); await assert.rejects(w.ev(`(command ${s})`), s); assert.equal(w.ents().length, 0, s); }
  const v = world(); await v.ev('(command "_.PLINE" "0,0" "10,0" "0,0" "_A" "_CL")'); assert.deepEqual(v.ents()[0].vertices.map((q) => q.bulge), [0, 0, 0]);
  const w = world(); w.add(circ(0, 0, 1));
  await w.ev(`(progn (regapp "A") (entmod (append (entget (entlast)) '((-3 ("A" (1000 . "x")))))) (entmod (append (entget (entlast) '("*")) '((-3 ("A" (1000 . "y")))))))`);
  assert.equal(await w.ev(`(assoc -3 (entget (entlast) '("*")))`), '(-3 ("A" (1000 . "y")))');
});
