// AutoLISP üçüncü bağımsız inceleme: PLINE yay seçenekleri, açıların [0, 2π) aralığı, son yazı yüksekliği, reaktör olaylarının alıcıları
import test from 'node:test';
import assert from 'node:assert/strict';
import { world, circ } from './r5-lisp-host.mjs';

const near = (a, b, m) => assert.ok(Math.abs(a - b) < 1e-9, `${m}: ${a} ≠ ${b}`);

test('PLINE yay seçenekleri Angle, CEnter, Radius: bitiş noktası ve içerilen açı elle hesapla aynı', async () => {
  // başlangıç (10,0); merkez (10,5) ise yarıçap 5 ve başlangıç açısı −90°
  const H = 5 * Math.sqrt(3) / 2;
  for (const [args, x, y, deg] of [
    ['"_A" 180 "10,10"', 10, 10, 180], ['"_A" -90 "10,10"', 10, 10, -90], ['"_A" 90 "_CE" "10,5"', 15, 5, 90], ['"_A" 180 "_R" 5 90', 10, 10, 180],
    ['"_CE" "10,5" "10,10"', 10, 10, 180], ['"_CE" "10,5" "_A" -90', 5, 5, -90], ['"_CE" "10,5" "_L" 5', 10 + H, 2.5, 60], ['"_CE" "10,5" "_L" -5', 10 - H, 2.5, 300],
    ['"_R" 5 "10,10"', 10, 10, 180], ['"_R" 10 "10,10"', 10, 10, 60], ['"_R" -10 "10,10"', 10, 10, 300], ['"_R" 5 "_A" 180 90', 10, 10, 180],
  ]) {
    const w = world(); await w.ev(`(command "_.PLINE" "0,0" "10,0" "_A" ${args} "_L" "0,20" "")`);
    const v = w.ents()[0].vertices; assert.equal(v.length, 4, args);
    near(v[2].x, x, args); near(v[2].y, y, args); near(4 * Math.atan(v[1].bulge) * 180 / Math.PI, deg, args); assert.equal(v[2].bulge, 0);
  }
  for (const args of ['"_A" 0 "10,10"', '"_A" 360 "10,10"', '"_R" 5 "10,30"', '"_CE" "10,0" "5,5"']) { const w = world(); await assert.rejects(w.ev(`(command "_.PLINE" "0,0" "10,0" "_A" ${args} "")`)); assert.equal(w.ents().length, 0, args); }
});

test('PLINE Undo: önceki parça yaysa yön, yayın bitiş teğetidir', async () => {
  const w = world(); await w.ev('(command "_.PLINE" "0,0" "10,0" "_A" "10,10" "_L" "3,3" "_U" "_L" 5 "")'); // yarım daire (10,0) → (10,10): bitişte yön 180°
  const v = w.ents()[0].vertices; assert.equal(v.length, 4); near(v[3].x, 5, 'x'); near(v[3].y, 10, 'y');
});

test('entget ve ActiveX açıları eksi değildir (AutoCAD 0 … 2π)', async () => {
  const w = world(), rad = async (s) => Number((await w.ev(`(rtos ${s} 2 6)`)).replaceAll('"', ''));
  await w.ev('(progn (vl-load-com) (command "_.ARC" "_C" "0,0" "5,0" "0,5") (command "_.ROTATE" (entlast) "" "0,0" -90) (setq d (entget (entlast)) o (vlax-ename->vla-object (entlast))))');
  assert.equal(await rad('(cdr (assoc 50 d))'), 4.712389); assert.equal(await rad('(vla-get-StartAngle o)'), 4.712389); assert.equal(await rad('(vla-get-TotalAngle o)'), 1.570796);
  await w.ev('(progn (command "_.TEXT" "0,0" 2.5 -45 "a") (setq d (entget (entlast)) o (vlax-ename->vla-object (entlast))))');
  assert.equal(await rad('(cdr (assoc 50 d))'), 5.497787); assert.equal(await rad('(vla-get-Rotation o)'), 5.497787);
  // eksi saklanan açılı MTEXT'te yalnız yön (11) değişirse yön geçerlidir
  const m = world(); m.add({ type: 'MTEXT', text: 'x', insertionPoint: { x: 0, y: 0, z: 0 }, textHeight: 2, rotation: -Math.PI / 2 });
  await m.ev('(progn (setq d (entget (entlast))) (entmod (subst (list 11 1.0 0.0 0.0) (assoc 11 d) d)))'); near(m.ents()[0].rotation, 0, 'yön');
});

test('TEXT / MTEXT son yükseklik sonraki yazının varsayılanıdır (TEXTSIZE); sıfır yükseklik reddedilir; (*) = 0', async () => {
  const w = world(); await w.ev('(progn (command "_.TEXT" "0,0" 7 0 "a") (command "_.TEXT" "0,9" "" 0 "b"))');
  assert.deepEqual(w.ents('TEXT').map((e) => e.textHeight), [7, 7]); assert.equal(await w.ev('(getvar "TEXTSIZE")'), '7.0');
  await w.ev('(command "_.-MTEXT" "0,0" "_H" 4 "_W" 0 "c" "")'); assert.equal(await w.ev('(getvar "TEXTSIZE")'), '4.0');
  await assert.rejects(w.ev('(command "_.-MTEXT" "0,0" "_H" -4 "_W" 0 "c" "")'), /yüksekliği sıfırdan büyük/); assert.equal(w.ents('MTEXT').length, 1);
  assert.equal(await w.ev('(*)'), '0');
});

test('reaktör: olay, oluştuğu anda etkin olan reaktörlere gider; geri çağrıda kaldırılan reaktör durur', async () => {
  const w = world(); w.add(circ(0, 0, 1));
  await w.ev(`(progn (vl-load-com) (setq a nil b nil c 0 o (vlax-ename->vla-object (entlast)))
    (defun fa (ow r p) (setq a (cons (vlr-data r) a))) (defun fc (ow r p) (vlr-remove r) (setq c (1+ c)))
    (setq r1 (vlr-object-reactor (list o) "bir" '((:vlr-modified . fa)))) (vlr-object-reactor (list o) "tek" '((:vlr-modified . fc)))
    (vla-put-radius o 2) (vlr-remove r1) (vla-put-radius o 3) (vlr-add r1)
    (vlr-object-reactor (list o) "sonra" '((:vlr-modified . fa))))`);
  assert.equal(await w.ev('a'), '("bir")'); // kaldırılmadan önceki olay gelir; kapalıyken olan ve sonradan kurulan reaktörden önceki olay gelmez
  assert.equal(await w.ev('c'), '1');
  await w.ev('(vla-put-radius o 4)'); assert.equal(await w.ev('a'), '("sonra" "bir" "bir")'); assert.equal(await w.ev('c'), '1');
});
