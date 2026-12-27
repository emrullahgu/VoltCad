// GPT incelemesi (LISP, betik, komut motoru): 17 bulgunun doğrulaması. Tablo ve alan bulguları: tests/bulgu-lisp-tablo.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { world, line } from './r5-lisp-host.mjs';
import { parseScript } from '../src/cmdengine.js';
import { registry as EXT } from '../src/ext-api.js';
import { parseMacro } from '../src/palettes.js';
import '../src/cmdvars.js';

const X = (w, type = 'LINE') => w.ents(type).map((e) => e.startPoint.x);

test('1: betikten çağrılan LISP komutunun hatası betiği durdurur, etkileşimli çağrıda yalnız yazılır', async () => {
  // main.js DOM'a bağlıdır: yalnız ilgili işlevler alınıp gerçek motora bağlanır
  const src = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8').replace(/\r/g, '');
  const wire = /runLispCommand: (\(n\) => .*?),\n/.exec(src)[1], run = /const runLispCmd = .*\n/.exec(src)[0], call = /async function callLispCmd[\s\S]*?\n}\n/.exec(src)[0];
  const w = world();
  const { runLispCmd, wired } = new Function('holdTabs', 'lisp', 'lispPrint', 't', 'oneUndo', 'toast', 'editor', 'app', 'renderer', `${run}${call}return { runLispCmd, wired: ${wire} };`)(
    (p) => p, w.lisp, (s) => w.out.push(s), (s, v = {}) => s.replace(/\{(\w+)\}/g, (_, k) => v[k]), (_, fn) => fn(), () => {}, w.editor, w.app, w.renderer);
  w.eng.host.runLispCommand = wired;
  await w.ev('(defun c:bozuk () (setvar "CLAYER" "yok-boyle-katman"))'); await w.ev('(defun c:saglam () (setq oldu 1))');
  await assert.rejects(w.script('SAGLAM\nBOZUK\nLINE 0,0 1,0 \n'), /yok-boyle-katman/);
  assert.equal(await w.ev('oldu'), '1');
  assert.equal(w.ents('LINE').length, 0, 'hatadan sonraki komut çalışmaz');
  assert.ok(w.eng.suspended); await w.eng.resumeScript();
  assert.equal(w.ents('LINE').length, 1, 'RESUME kalan komutları çalıştırır');
  assert.equal(await runLispCmd('BOZUK'), true); assert.match(w.text(), /hata: .*yok-boyle-katman/);
});

test('2: betikteki LISP ifadesinde yorumun içindeki parantez ve tırnak sayılmaz', async () => {
  const lisp = (s) => parseScript(s).map((k) => k.lisp ?? k);
  assert.deepEqual(lisp('(setq a 1 ; bitti :)\n b 2)\nU\n'), ['(setq a 1 ; bitti :)\n b 2)', 'U']);
  assert.deepEqual(lisp('(setq a ;| ") ( |; 1)\nU\n'), ['(setq a ;| ") ( |; 1)', 'U']);
  assert.deepEqual(lisp('(setq a "x;y)")\nU\n'), ['(setq a "x;y)")', 'U'], 'dizedeki ; yorum değildir');
  const w = world(); await w.script('(setq a 1 ; 3" boru (yedek\n)\nLINE 0,0 5,0 \n');
  assert.equal(w.ents('LINE').length, 1);
  assert.equal(parseMacro('(setq a ;| ( |; 1) LINE').error, undefined, 'araç makrosu aynı kuralla okunur');
});

test('3: döndürülmüş UCS’de ekrandan gösterilen nokta ikinci kez dönüştürülmez', async () => {
  const w = world([[100, 50, 0]]);
  w.editor.setUcs ? w.editor.setUcs({ o: [10, 0], a: Math.PI / 2 }) : (w.editor.ucs = { o: [10, 0], a: Math.PI / 2 });
  const o = w.editor.toW([0, 0]);
  await w.ev('(command "LINE" "0,0" PAUSE "")');
  const e = w.ents('LINE')[0];
  assert.deepEqual([e.endPoint.x, e.endPoint.y].map(Math.round), [100, 50]);
  assert.deepEqual([e.startPoint.x, e.startPoint.y].map(Math.round), o.slice(0, 2).map(Math.round));
  await w.ev('(command "LINE" (list 0 0) (list 5 0) "")');
  const f = w.ents('LINE')[1], q = w.editor.toW([5, 0]);
  assert.deepEqual([f.endPoint.x, f.endPoint.y].map(Math.round), q.slice(0, 2).map(Math.round), 'LISP noktası UCS’dedir');
});

test('4: donuk katman -LAYER Make ve CLAYER ile de geçerli yapılamaz', async () => {
  const w = world(); w.doc.addLayer('Donuk'); w.doc.layers.get('Donuk').frozen = true; const old = w.editor.currentLayer;
  await assert.rejects(w.ev('(command "-LAYER" "_M" "Donuk" "")'), /Donuk/); await w.eng.cancelCommand();
  assert.equal(w.editor.currentLayer, old);
  await assert.rejects(w.ev('(setvar "CLAYER" "Donuk")'), /Donuk/); assert.equal(w.editor.currentLayer, old);
  await w.ev('(command "-LAYER" "_M" "Yeni" "")'); assert.equal(w.editor.currentLayer, 'Yeni');
});

test('5: COPY noktadan sonra Undo ve Exit seçeneklerini okur', async () => {
  const w = world(); w.add(line(0, 0, 1, 0)); await w.ev('(setq e (entlast))');
  await w.ev('(command "COPY" e "" "0,0" "10,0" "_U" "20,0" "")'); assert.deepEqual(X(w), [0, 20]);
  await w.ev('(command "COPY" e "" "0,0" "30,0" "_Exit")'); assert.deepEqual(X(w), [0, 20, 30]);
  await w.ev('(command "COPY" e "" "0,0" "40,0" "_U" "")'); assert.deepEqual(X(w), [0, 20, 30], 'geri alınandan sonra Enter bitirir');
  await w.script('COPY L  0,0 50,0 60,0 \nERASE L \n'); assert.deepEqual(X(w), [0, 20, 30, 80]);
});

test('6: COPYMODE 1 tek kopyadır; Multiple ve mOde geçerlidir', async () => {
  const w = world(); w.add(line(0, 0, 1, 0)); await w.ev('(setq e (entlast))');
  await w.ev('(setvar "COPYMODE" 1)');
  await w.script('COPY L  0,0 10,0\nLINE 5,5 6,5 \n'); assert.deepEqual(X(w), [0, 10, 5], 'komut ilk kopyada biter');
  await w.ev('(command "COPY" e "" "_M" "0,0" "20,0" "30,0" "")'); assert.deepEqual(X(w), [0, 10, 5, 20, 30]);
  await w.ev('(command "COPY" e "" "_O" "_M" "0,0" "40,0" "")'); assert.equal(await w.ev('(getvar "COPYMODE")'), '0');
  await w.ev('(command "COPY" e "" "_O" "_S" "0,0" "50,0")'); assert.equal(await w.ev('(getvar "COPYMODE")'), '1');
});

test('8: GETDIST Z farkını katar; initget 64 iki boyutludur', async () => {
  const w = world([[3, 4, 12], [3, 4, 12], [3, 4]]);
  assert.equal(Number(await w.ev('(getdist (list 0 0 0))')), 13);
  assert.equal(Number(await w.ev('(progn (initget 64) (getdist (list 0 0 0)))')), 5);
  assert.equal(Number(await w.ev('(getdist (list 0 0))')), 5);
});

test('9: POLAR, ANGLE ve DISTANCE ile aynı noktayı verir (UCS’den bağımsız koordinat hesabı)', async () => {
  const w = world(); w.editor.ucs = { o: [10, 0], a: Math.PI / 2 };
  assert.equal(await w.ev('(equal (list 7.0 9.0) (polar (list 3.0 6.0) (angle (list 3.0 6.0) (list 7.0 9.0)) (distance (list 3.0 6.0) (list 7.0 9.0))) 1e-9)'), 'T');
});

test('10: REGEN alanları da yenileyen gerçek yeniden oluşturmayı çalıştırır; REDRAW yalnız çizer', async () => {
  const w = world(), old = EXT.actions.regen; let n = 0; EXT.actions.regen = () => { n++; };
  try { await w.script('REGEN\nREDRAW\n'); assert.equal(n, 1); await w.ev('(command "_.REGENALL")'); assert.equal(n, 2); }
  finally { if (old) EXT.actions.regen = old; else delete EXT.actions.regen; }
});

test('14: ENTMOD’da 420 varken 62 değişse de gerçek renk kalır; 420 çıkarılınca ACI geçer', async () => {
  const w = world(); w.add(line(0, 0, 1, 0)); await w.ev('(setq e (entlast))');
  await w.ev('(entmod (append (entget e) (list (cons 420 255))))'); await w.ev('(setq a (entget e))');
  await w.ev('(entmod (subst (cons 62 1) (assoc 62 a) a))'); assert.equal(await w.ev('(cdr (assoc 420 (entget e)))'), '255');
  await w.ev('(entmod (subst (cons 420 65280) (assoc 420 a) (subst (cons 62 1) (assoc 62 a) a)))'); assert.equal(await w.ev('(cdr (assoc 420 (entget e)))'), '65280');
  await w.ev('(progn (setq a (entget e)) (entmod (subst (cons 62 1) (assoc 62 a) (vl-remove (assoc 420 a) a))))');
  assert.equal(await w.ev('(cdr (assoc 62 (entget e)))'), '1'); assert.equal(await w.ev('(assoc 420 (entget e))'), 'nil');
});

test('15: PLINE Width bitiş genişliği sonraki çoklu çizginin varsayılanıdır', async () => {
  const w = world(); await w.ev('(command "_.PLINE" "0,0" "_W" "3" "3" "10,0" "")');
  assert.equal(Number(await w.ev('(getvar "PLINEWID")')), 3);
  await w.ev('(command "_.PLINE" "0,10" "10,10" "")'); assert.deepEqual(w.ents('LWPOLYLINE').map((e) => e.constantWidth), [3, 3]);
  await w.ev('(command "_.PLINE" "0,0" "_H" "1" "2" "10,0" "")'); assert.equal(Number(await w.ev('(getvar "PLINEWID")')), 4);
});

test('16: ENTSEL sonucu seçim isteminde nesneyi verir', async () => {
  const w = world(); w.add(line(0, 0, 1, 0)); await w.ev('(setq s (list (entlast) (list 0.5 0.0 0.0)))');
  await w.ev('(command "_.COPY" s "" "0,0" "10,0" "")'); assert.deepEqual(X(w), [0, 10]);
});

test('17: betik tek geri alma adımıdır; işaret ve açık grup korunur', async () => {
  const w = world(); w.add(line(0, 0, 1, 0)); const n = w.doc.undoStack.length;
  await w.script('LINE 0,0 1,1 \nCIRCLE 0,0 5\nLINE 0,0 2,2 \n');
  assert.equal(w.doc.items.size, 4); assert.equal(w.doc.undoStack.length, n + 1);
  w.doc.undo(); assert.equal(w.doc.items.size, 1); w.doc.redo(); assert.equal(w.doc.items.size, 4);
  await w.script('LINE 0,0 1,1 \nU\nCIRCLE 0,0 5\n'); assert.equal(w.doc.items.size, 5, 'betikteki U yalnız kendinden önceki komutu geri alır');
  await assert.rejects(w.script('LINE 0,0 1,1 \nCIRCLE 0,0 5\nYOKBOYLE\n')); w.doc.undo(); assert.equal(w.doc.items.size, 5, 'yarıda kesilen betik de tek adımdır');
});
