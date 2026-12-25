// AutoLISP ikinci bağımsız inceleme: XREF|KATMAN adı, köşesiz POLYLINE, LOAD onfailure, "_L" ile tek nesne istemi, c:KOMUT içinde UNDO <sayı>, silerek gezme hızı, DXF yazımı
import test from 'node:test';
import assert from 'node:assert/strict';
import { world, line, circ, pl, txt } from './r5-lisp-host.mjs';
import { undoBegin, undoEnd, isGroupOpen } from '../src/undomem.js';
import { writeDxf2004 } from '../src/dxf2004.js';

test('tblobjname / entget: adında "|" olan dış referans katmanı okunur ve değiştirilir', async () => {
  const w = world(); w.doc.addLayer('MIMARI|DUVAR');
  assert.equal(await w.ev('(cdr (assoc 2 (entget (setq e (tblobjname "LAYER" "mimari|duvar")))))'), '"MIMARI|DUVAR"');
  assert.equal(await w.ev(`(progn (entmod (append (entget e) '((62 . 1)))) (cdr (assoc 62 (tblsearch "LAYER" "MIMARI|DUVAR"))))`), '1');
});

test('entmake: köşesiz / tek köşeli POLYLINE çizime boş nesne eklemez; HANDENT boş dizede nil', async () => {
  const w = world();
  for (const v of ['', '(entmake \'((0 . "VERTEX") (10 0.0 0.0 0.0)))']) assert.equal(await w.ev(`(progn (entmake '((0 . "POLYLINE") (70 . 0))) ${v} (entmake '((0 . "SEQEND"))))`), 'nil');
  assert.equal(w.ents().length, 0); w.add(circ(0, 0, 1)); assert.equal(await w.ev('(handent "")'), 'nil');
  assert.equal(await w.ev('(equal (entlast) (handent (strcase (cdr (assoc 5 (entget (entlast)))) T)))'), 'T');
});

test('LOAD: ikinci değer işlev değilse olduğu gibi döner, işlevse çağrılır', async () => {
  const w = world();
  assert.equal(await w.ev('(load "yok.lsp" \'bulunamadi)'), 'BULUNAMADI'); assert.equal(await w.ev('(load "yok.lsp" "x")'), '"x"'); assert.equal(await w.ev('(load "yok.lsp" nil)'), 'nil');
  assert.equal(await w.ev('(progn (defun yedek () 7) (load "yok.lsp" \'yedek))'), '7'); assert.equal(await w.ev('(load "yok.lsp" (quote (lambda () 1)))'), '(LAMBDA nil 1)');
});

test('tek nesne isteminde "_L", iç seçim isteminde "_ALL" ve "_C" pencere; tür süzgeci adla verilen nesnede de geçerli', async () => {
  const w = world(), last = () => w.ents().at(-1); w.add(pl([[0, 0], [10, 0], [10, 10]]));
  await w.ev('(command "_.PEDIT" "_L" "_C" "_W" 2 "")'); assert.equal(last().flag, 1); assert.equal(last().constantWidth, 2);
  await w.ev('(command "_.AREA" "_O" "_L")'); assert.ok(Math.abs(Number(await w.ev('(getvar "AREA")')) - 50) < 1e-9);
  for (const s of ['"_ALL"', '"_C" "-5,-5" "20,20"', '"_C" (list -5 -5) (list 20 20)', '"_F" "5,-1" "5,1" "12,5" "8,5" ""']) {
    const v = world(); v.add(line(0, 0, 10, 0), line(10, 0, 10, 10), circ(100, 100, 1));
    await v.ev(`(command "_.PEDIT" "_M" ${s} "" "_Y" "_J" 0 "")`); assert.deepEqual(v.ents().map((e) => e.type).sort(), ['CIRCLE', 'LWPOLYLINE'], s);
  }
  const u = world(); u.add(circ(0, 0, 5)); await u.ev('(command "_.PEDIT" (entlast) "")'); assert.equal(u.ents()[0].type, 'CIRCLE'); assert.match(u.text(), /Polyline, çizgi, yay ya da spline seçin/);
});

test('c:KOMUT (tek adım) içinde UNDO 1 / U yalnız son komutu geri alır; bütün rutin yine tek adımdır', async () => {
  // src/main.js oneUndo ile aynı sarma
  const run = async (body) => {
    const w = world(); w.add(circ(0, 0, 1)); await w.ev(`(defun c:x () ${body})`); undoBegin(w.doc, 'X', true); try { await w.run('X'); } finally { undoEnd(w.doc); }
    return { w, r: () => w.ents().map((e) => e.radius ?? e.type).join(',') };
  };
  const C = (r) => `(command "_.CIRCLE" '(0 0) ${r})`, L = `(command "_.LINE" '(0 0) '(1 0) '(2 0) '(3 0) "")`;
  for (const [body, res] of [[`${C(2)} ${C(3)} (command "_.UNDO" 1) ${C(4)}`, '1,2,4'], [`${C(2)} ${C(3)} (command "_.U") ${C(4)}`, '1,2,4'], [`${C(2)} ${L} (command "_.U")`, '1,2'], [`${C(2)} ${L} (command "_.UNDO" "1") ${C(4)}`, '1,2,4']]) {
    const { w, r } = await run(body); assert.equal(r(), res, body); assert.equal(isGroupOpen(w.doc), false);
    w.doc.undo(); assert.equal(r(), '1', body); w.doc.redo(); assert.equal(r(), res, body);
  }
  // kullanıcının kendi grubu ve işaret
  const g = await run(`(command "_.UNDO" "_BE") ${C(2)} ${C(3)} (command "_.UNDO" 1) ${C(4)} (command "_.UNDO" "_E")`); assert.equal(g.r(), '1,4');
  const m = await run(`(command "_.UNDO" "_M") ${L} (command "_.U") ${C(4)}`); assert.equal(m.r(), '1,4'); m.w.doc.undo(); assert.equal(m.r(), '1');
});

test('entnext ile gezerken silmek / eklemek: doğru sıra, karesel olmayan süre', async () => {
  const w = world(), N = 6000; w.add(...Array.from({ length: N }, (_, i) => (i % 3 ? line(i, 0, i, 5) : txt('T' + i, i, 0))));
  const t0 = performance.now();
  assert.equal(await w.ev('(progn (setq e (entnext) n 0) (while e (setq nx (entnext e)) (if (= "TEXT" (cdr (assoc 0 (entget e)))) (progn (entdel e) (setq n (1+ n)))) (setq e nx)) n)'), String(N / 3));
  assert.ok(performance.now() - t0 < 5000, 'süre'); assert.equal(w.ents('TEXT').length, 0); assert.equal(w.ents('LINE').length, N * 2 / 3);
  const v = world(); v.add(circ(0, 0, 1), circ(0, 0, 2), circ(0, 0, 3), circ(0, 0, 4));
  assert.equal(await v.ev('(progn (setq e (entnext) l nil) (while (and e (< (length l) 5)) (setq l (cons (cdr (assoc 40 (entget e))) l)) (if (= 2.0 (car l)) (entmake \'((0 . "CIRCLE") (10 0.0 0.0 0.0) (40 . 9.0)))) (setq e (entnext e))) (reverse l))'), '(1.0 2.0 3.0 4.0 9.0)');
  v.doc.order = v.doc.order.slice().reverse(); assert.equal(await v.ev('(progn (setq e (entnext) l nil) (while e (setq l (cons (cdr (assoc 40 (entget e))) l) e (entnext e))) (reverse l))'), '(9.0 4.0 3.0 2.0 1.0)');
});

test('DXF 2004: görünmezlik (60), ters yazı (71) ve kesintisiz çizgi tipi (70 = 129) yazılır', async () => {
  const w = world();
  await w.ev(`(progn (entmake '((0 . "LINE") (10 0.0 0.0 0.0) (11 5.0 5.0 0.0) (60 . 1))) (entmake '((0 . "TEXT") (10 0.0 0.0 0.0) (40 . 2.5) (1 . "x") (71 . 2))) (entmake '((0 . "LWPOLYLINE") (70 . 129) (10 0.0 0.0) (10 1.0 1.0) (10 2.0 0.0))) (entmake '((0 . "CIRCLE") (10 0.0 0.0 0.0) (40 . 1.0))))`);
  const s = writeDxf2004(w.doc).replace(/\r/g, ''), at = s.indexOf('\nENTITIES\n'), recs = s.slice(at, s.indexOf('\nENDSEC', at)).split(/\n\s*0\n(?=[A-Z])/).slice(1);
  const val = (type, code) => { const L = recs.find((r) => r.startsWith(type + '\n')).split('\n'); for (let i = 1; i < L.length; i += 2) if (L[i].trim() === String(code)) return L[i + 1].trim(); return null; };
  assert.equal(val('LINE', 60), '1'); assert.equal(val('CIRCLE', 60), null); assert.equal(val('TEXT', 71), '2'); assert.equal(val('LWPOLYLINE', 70), '129');
});

test('entmod nesne türünü değiştirmez (nil + neden); boş seçim Previous kümesini silmez', async () => {
  const w = world(); w.add(circ(0, 0, 1), { type: 'POLYLINE2D', flag: 0, vertices: [{ x: 0, y: 0 }, { x: 5, y: 0 }] });
  assert.equal(await w.ev('(progn (setq d (entget (entnext))) (entmod (subst (cons 0 "ARC") (assoc 0 d) d)))'), 'nil'); assert.match(w.text(), /nesne türü değiştirilemez \(CIRCLE → ARC\)/);
  assert.equal(await w.ev('(if (entmod (subst (cons 0 "circle") (assoc 0 d) d)) T)'), 'T'); assert.equal(await w.ev('(if (entmod (entget (entlast))) T)'), 'T');
  assert.equal(await w.ev(`(progn (ssget "_X" '((0 . "CIRCLE"))) (ssget "_X" '((0 . "INSERT"))) (sslength (ssget "_P")))`), '1');
  await w.ev('(command "_.ERASE" "_F" "500,500" "600,600" "" "")'); await w.ev(`(command "_.MOVE" "_P" "" "0,0" "5,0")`); assert.equal(w.ents('CIRCLE')[0].center.x, 5);
});

test('ActiveX InsertionPoint / Rotation öznitelikleri birlikte götürür; entdel başka çizime nesne taşımaz', async () => {
  const w = world(), at = () => { const a = w.ents()[0].attribs[0]; return [a.startPoint.x, a.startPoint.y, a.rotation || 0].map((x) => Math.round(x * 1e6) / 1e6); };
  await w.ev(`(progn (entmake '((0 . "BLOCK") (2 . "B") (70 . 2) (10 0.0 0.0 0.0))) (entmake '((0 . "ATTDEF") (10 1.0 2.0 0.0) (40 . 2.5) (1 . "D") (3 . "?") (2 . "T") (70 . 0))) (entmake '((0 . "ENDBLK")))
    (command "_.-INSERT" "B" "0,0" 1 1 0 "X1") (setq e (entlast) o (vlax-ename->vla-object e)) (vla-put-InsertionPoint o (vlax-3d-point 10 20)))`);
  assert.deepEqual(at(), [11, 22, 0]); await w.ev('(vla-put-Rotation o (/ pi 2))'); assert.deepEqual(at(), [8, 21, 1.570796]); // (1,2) → (-2,1)
  w.doc.undo(); assert.deepEqual(at(), [11, 22, 0]);
  await w.ev('(progn (setq d (entget e)) (entmod (subst (list 10 50.0 50.0 0.0) (assoc 10 d) d)))'); assert.deepEqual(at(), [11, 22, 0]);
  assert.equal(await w.ev('(if (entdel e) T)'), 'T'); const first = w.host.doc, other = world().doc; w.host.doc = other;
  assert.equal(await w.ev('(entdel e)'), 'nil'); assert.equal(other.items.size, 0);
  w.host.doc = first; assert.equal(await w.ev('(if (entdel e) T)'), 'T'); assert.equal(first.items.size, 1);
});

test('ssget: değer türü uymayan süzgeç öğesi hata vermez, eşleşmez; yazı tipi kodlu MTEXT "eşit değil" ile dışlanır', async () => {
  const w = world(); w.add(circ(3, 4, 1), txt('A', 0, 0), { type: 'MTEXT', text: String.raw`{\fArial;ABC}`, insertionPoint: { x: 0, y: 0, z: 0 }, textHeight: 2 });
  for (const f of ['(40 1.0 2.0)', '(8 1.0 2.0)', '(-4 . ">,>") (1 1.0 2.0)', '(10 "x" "y")', '(0 . "MTEXT") (-4 . "!=") (1 . "ABC")']) assert.equal(await w.ev(`(ssget "_X" '(${f}))`), 'nil', f);
  assert.equal(await w.ev(`(sslength (ssget "_X" '((0 . "CIRCLE") (-4 . "=,=,*") (10 3 4.0 0.0))))`), '1'); assert.equal(await w.ev(`(sslength (ssget "_X" '((0 . "CIRCLE") (-4 . ">,>") (10 2.0 2.0))))`), '1');
});
