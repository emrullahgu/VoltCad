// AutoLISP ekleri: çekirdek düzeltmeler, sözlükler / ldata, ayar deposu, DIESEL, ek ActiveX yöntemleri
import test from 'node:test';
import assert from 'node:assert/strict';
import { world, line, circ, pl, txt } from './r5-lisp-host.mjs';
import '../src/ext/dxfpass.js';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { lispDictFromLibredwg, normalizeDict, pruneDict } from '../src/lispdictdxf.js';
import { evalDiesel, edtime, expandMacro } from '../src/diesel.js';

test('SUBSTR, WCMATCH ve kilitli katmanda entmod / entdel AutoCAD gibi', async () => {
  const w = world(), [a] = w.add(line(0, 0, 10, 0, { layer: 'K' }));
  await assert.rejects(() => w.ev('(substr "abc" 0)'));
  assert.equal(await w.ev('(substr "abc" 2)'), '"bc"');
  assert.equal(await w.ev('(list (wcmatch "PRİZ" "PR.Z") (wcmatch "PR-Z" "PR.Z") (wcmatch "a\\nb" "a*b"))'), '(nil T T)');
  await w.ev('(setq e (entlast) d (entget e))');
  w.doc.layers.get('K').locked = true;
  assert.equal(await w.ev('(entmod (subst (list 11 5.0 5.0 0.0) (assoc 11 d) d))'), 'nil');
  assert.equal(await w.ev('(> (getvar "ERRNO") 0)'), 'T');
  assert.equal(await w.ev('(entdel e)'), 'nil');
  assert.equal(w.doc.items.get(a).e.endPoint.x, 10);
  assert.equal(await w.ev('(entmake (list (cons 0 "CIRCLE") (list 10 0.0 0.0 0.0)))'), 'nil', 'yarıçapsız daire');
  await assert.rejects(() => w.ev('(entmod 5)'));
});

test('XRECORD: dictadd / dictsearch / dictnext / dictrename / dictremove ve geri alma', async () => {
  const w = world();
  assert.equal(await w.ev(`(progn (setq root (namedobjdict)
    dct (dictadd root "FIRMA" (entmakex '((0 . "DICTIONARY") (100 . "AcDbDictionary"))))
    xr (entmakex '((0 . "XRECORD") (100 . "AcDbXrecord") (1 . "Pano Çizimi") (40 . 2.5) (90 . 7) (10 1.0 2.0 0.0))))
    (dictadd dct "AYAR" xr) (setq r (dictsearch dct "ayar")) (list (cdr (assoc 0 r)) (cdr (assoc 1 r)) (cdr (assoc 40 r)) (cdr (assoc 90 r)) (cdr (assoc 10 r))))`), '("XRECORD" "Pano Çizimi" 2.5 7 (1.0 2.0 0.0))');
  assert.equal(await w.ev('(cdr (assoc 3 (entget dct)))'), '"AYAR"');
  assert.equal(await w.ev('(progn (entmod (subst (cons 40 9.0) (assoc 40 r) r)) (cdr (assoc 40 (dictnext dct T))))'), '9.0');
  assert.equal(await w.ev('(dictnext dct)'), 'nil');
  assert.equal(await w.ev('(dictrename dct "AYAR" "AYAR2")'), '"AYAR2"');
  assert.equal(await w.ev('(if (dictremove dct "AYAR2") (dictsearch dct "AYAR2") 1)'), 'nil');
  w.doc.undo();
  assert.equal(await w.ev('(cdr (assoc 90 (dictsearch dct "AYAR2")))'), '7');
});

test('vlax-ldata: sözlük ve nesne; DXF ile .vcad gidiş dönüşü, bozuk veri atılır', async () => {
  const w = world(); w.add(line(0, 0, 1, 1));
  assert.equal(await w.ev(`(progn (vlax-ldata-put "PROJE" "no" '(1 2.0 "ş" (a . "b"))) (vlax-ldata-get "PROJE" "no"))`), '(1 2.0 "ş" (A . "b"))');
  assert.equal(await w.ev('(progn (setq o (vlax-ename->vla-object (entlast))) (vlax-ldata-put o "kesit" "3x2.5") (vlax-ldata-put o "güç" 1500) (list (vlax-ldata-get o "kesit") (vlax-ldata-get o "güç") (vlax-ldata-get o "yok" 5) (vlax-ldata-list o)))'), '("3x2.5" 1500 5 (("kesit" . "3x2.5") ("güç" . 1500)))');
  assert.equal(await w.ev('(progn (vlax-ldata-delete o "kesit") (vlax-ldata-get o "kesit"))'), 'nil');
  assert.equal(await w.ev('(vlax-ldata-test (entlast))'), 'nil');
  const data = pruneDict(w.doc.vcLispDict), dxf = writeDxf2004(w.doc);
  const L = dxf.split(/\r?\n/), at = L.indexOf('AcDbXrecord', L.lastIndexOf('VOLTCAD_LISP')); assert.ok(at > 0, 'XRECORD yazıldı');
  let json = ''; for (let i = at + 1; i < L.length && L[i].trim() !== '0'; i += 2) if (L[i].trim() === '300') json += L[i + 1];
  const objs = { DICTIONARY: [{ entries: { VOLTCAD_LISP: 'AB' } }], XRECORD: [{ handle: 'AB', data: [{ code: 300, value: json }] }] };
  assert.deepEqual(normalizeDict(lispDictFromLibredwg(objs)), data);
  assert.ok(dxf.includes('VOLTCAD_LDATA'));
  const back = new CadDocument(); back.loadNative(JSON.parse(JSON.stringify(w.doc.toNative())), 'x.vcad'); assert.deepEqual(back.vcLispDict, data);
  assert.equal(normalizeDict({ root: [['A', 9]], n: { 1: { t: 'D', k: 5 } } }), null);
});

test('DIESEL: işlevler, tırnak, tembel IF, hata biçimleri', () => {
  const env = { getvar: (n) => ({ CLAYER: 'E-PRIZ', ORTHOMODE: '1', DIMSCALE: 2.5, LASTPOINT: [1, 2, 0] })[n.toUpperCase()] };
  const D = (s) => evalDiesel(s, env);
  assert.equal(D('$(getvar,clayer)'), 'E-PRIZ'); assert.equal(D('Katman: $(getvar,clayer).'), 'Katman: E-PRIZ.');
  assert.equal(D('$(if,$(getvar,orthomode),AÇIK,KAPALI)'), 'AÇIK'); assert.equal(D('$(if,0,a)'), ''); assert.equal(D('$(+,1,$(*,2,3.5))'), '8');
  assert.equal(D('$(/,7,2)'), '3.5'); assert.equal(D('$(-,1,$(getvar,orthomode))'), '0'); assert.equal(D('$(substr,ABCDE,2,3)'), 'BCD');
  assert.equal(D('$(nth,1,a,b,c)'), 'b'); assert.equal(D('$(index,1,$(getvar,lastpoint))'), '2'); assert.equal(D('$(upper,abc)'), 'ABC');
  assert.equal(D('$(strlen,"a,b")'), '3'); assert.equal(D('$(and,6,3)$(or,1,2)$(xor,7,2)'), '235'); assert.equal(D('$(eq,a,a)$(=,1,1.0)$(>=,2,3)'), '110');
  assert.equal(D('$(yok,1)'), '$(yok)??'); assert.equal(D('$(+,a)'), '$(+,??)'); assert.equal(D('$(+,1'), '$?');
  assert.equal(edtime(2461399.5 + 0.0625, 'DD.MO.YYYY HH:MM'), '24.12.2026 13:30');
});

test('DIESEL makro genişletmesi: sistem değişkeni komut ekleyemez', () => {
  const env = { getvar: () => 'x;(command "ERASE")^C' };
  const r = expandMacro('-LAYER;S;$M=$(getvar,dwgname);;', env);
  assert.equal(r.text, '-LAYER;S;x (command "ERASE") C;;'); assert.equal(r.lispOk, false);
  assert.equal(expandMacro('$M=$(getvar', env).error, 'span');
});

test('menucmd, vl-registry, getcfg, defun-q-list, vl-file-copy, initcommandversion', async () => {
  const w = world([]);
  assert.equal(await w.ev('(menucmd "M=$(+,2,3)")'), '"5"'); assert.equal(await w.ev('(menucmd "P1=*")'), 'nil');
  assert.equal(await w.ev('(progn (setcfg "AppData/Firma/olcek" "50") (getcfg "AppData/Firma/olcek"))'), '"50"');
  assert.equal(await w.ev('(progn (vl-registry-write "HKEY_CURRENT_USER\\\\Software\\\\F" "a" 5) (list (vl-registry-read "hkey_current_user\\\\software\\\\f" "a") (vl-registry-read "HKEY_CURRENT_USER\\\\Environment" "PATH")))'), '(5 nil)');
  assert.equal(await w.ev("(progn (defun-q bas (x / y) (setq y x) (1+ y)) (defun-q-list-set 'bas (append (defun-q-list-ref 'bas) '((* 2 y)))) (bas 4))"), '8');
  assert.equal(await w.ev('(progn (setq f (open "a.txt" "w")) (write-line "x" f) (close f) (vl-file-copy "a.txt" "b.txt") (findfile "b.txt"))'), '"b.txt"');
  assert.equal(await w.ev('(list (startapp "calc") (initcommandversion) (vl-bb-ref (quote zz)))'), '(nil T nil)');
});

test('ActiveX: etkin seçim kümesi, tarama, ölçü, dizi, TransformBy, XData', async () => {
  const w = world(); w.add(circ(0, 0, 5), line(0, 0, 10, 0));
  assert.equal(await w.ev(`(progn (vl-load-com) (setq doc (vla-get-ActiveDocument (vlax-get-acad-object)) ms (vla-get-Block (vla-get-ActiveLayout doc)) n 0)
    (ssget "X" '((0 . "CIRCLE"))) (vlax-for o (setq ss (vla-get-ActiveSelectionSet doc)) (setq n (1+ n) c o)) (vla-delete ss) (list n (vla-get-Count (vla-get-ActiveSelectionSet doc))))`), '(1 0)');
  assert.equal(await w.ev(`(progn (setq h (vla-AddHatch ms acHatchPatternTypePreDefined "ANSI31" :vlax-true) a (vlax-make-safearray vlax-vbObject '(0 . 0)))
    (vlax-safearray-put-element a 0 c) (vla-AppendOuterLoop h a) (vla-put-PatternScale h 2.0) (vla-Evaluate h) (list (vla-get-PatternName h) (vla-get-PatternScale h) (equal (vla-get-Area h) (* pi 25) 0.01)))`), '("ANSI31" 2.0 T)');
  await w.ev('(vla-AddDimAligned ms (vlax-3d-point 0 0) (vlax-3d-point 10 0) (vlax-3d-point 5 5)) (vla-AddDimRotated ms (vlax-3d-point 0 0) (vlax-3d-point 10 5) (vlax-3d-point 5 8) 0.0)');
  assert.deepEqual(w.ents('DIMENSION').map((e) => e.dimensionType), [1, 0]);
  assert.equal(await w.ev('(progn (vla-ArrayRectangular c 2 3 1 20.0 30.0 0.0) (vla-ArrayPolar c 4 (* 2 pi) (vlax-3d-point 100 0)) (sslength (ssget "X" \'((0 . "CIRCLE")))))'), '9');
  assert.equal(await w.ev(`(progn (vla-TransformBy c (vlax-tmatrix '((0.0 -2.0 0.0 7.0) (2.0 0.0 0.0 8.0) (0.0 0.0 2.0 0.0) (0.0 0.0 0.0 1.0)))) (list (vlax-get c 'Center) (vla-get-Radius c)))`), '((7.0 8.0 0.0) 10.0)');
  assert.equal(await w.ev(`(progn (regapp "FRM") (setq ty (vlax-make-safearray vlax-vbInteger '(0 . 1)) vl (vlax-make-safearray vlax-vbVariant '(0 . 1)))
    (vlax-safearray-fill ty '(1001 1000)) (vlax-safearray-fill vl '("FRM" "değer")) (vla-SetXData c ty vl) (vla-GetXData c "FRM" 'tt 'vv) (list (vlax-safearray->list tt) (mapcar 'vlax-variant-value (vlax-safearray->list vv))))`), '((1001 1000) ("FRM" "değer"))');
  assert.equal(await w.ev('(vla-get-ObjectName (vla-ObjectIDToObject doc (vla-get-ObjectID c)))'), '"AcDbCircle"');
});
