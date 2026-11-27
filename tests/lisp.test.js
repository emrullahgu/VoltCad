import { test } from 'node:test';
import assert from 'node:assert';
import { Lisp, show, read } from '../src/lisp.js';
import { CommandEngine, parseScript } from '../src/cmdengine.js';
import { CadDocument } from '../src/document.js';

function makeHost(inputs = []) {
  const doc = new CadDocument();
  const out = [];
  const editor = {
    currentLayer: '0', currentColor: 256, osnap: true, ortho: false, sel: new Set(),
    newEntityProps() { if (!doc.layers.has(this.currentLayer)) doc.addLayer(this.currentLayer); return { layer: this.currentLayer, colorIndex: this.currentColor, isVisible: true }; },
    defaultTextHeight: () => 2.5, tol: () => 0.5, selectionChanged() {},
    hitTest(x, y, tol) { for (const [id, it] of doc.items) { const b = it.bbox; if (b && x >= b[0] - tol && x <= b[2] + tol && y >= b[1] - tol && y <= b[3] + tol) return id; } return null; },
    boxSelect([x0, y0, x1, y1]) { return [...doc.items.values()].filter((it) => it.bbox && it.bbox[0] >= x0 && it.bbox[2] <= x1 && it.bbox[1] >= y0 && it.bbox[3] <= y1).map((it) => it.id); },
  };
  const host = {
    doc, editor, print: (s) => out.push(s),
    getPoint: async () => inputs.shift() ?? null, getString: async () => inputs.shift() ?? null, getSelection: async () => [...doc.order],
  };
  const lisp = new Lisp(host);
  const eng = new CommandEngine({ ...host, evalLisp: (s) => lisp.evalString(s), runLispCommand: (n) => lisp.runCommand(n), get lastPoint() { return host.lastPoint; }, set lastPoint(v) { host.lastPoint = v; } });
  host.command = (a) => eng.run(a);
  return { doc, lisp, out, eng, host };
}
const ev = async (lisp, s) => show(await lisp.evalString(s));

test('LISP: sayılar, listeler, dizeler', async () => {
  const { lisp } = makeHost();
  assert.equal(await ev(lisp, '(/ 7 2)'), '3');
  assert.equal(await ev(lisp, '(/ 7 2.0)'), '3.5');
  assert.equal(await ev(lisp, '(+ 1 2 3.0)'), '6.0');
  assert.equal(await ev(lisp, "(mapcar '(lambda (x) (* x x)) '(1 2 3))"), '(1 4 9)');
  assert.equal(await ev(lisp, "(cdr (assoc 8 '((0 . \"LINE\") (8 . \"E-PRIZ\"))))"), '"E-PRIZ"');
  assert.equal(await ev(lisp, '(strcat "NYY " (itoa 4) "x" (rtos 16 2 0))'), '"NYY 4x16"');
  assert.equal(await ev(lisp, '(substr "VoltCAD" 1 4)'), '"Volt"');
  assert.equal(await ev(lisp, '(wcmatch "E-PRIZ" "E-*")'), 'T');
  assert.equal(await ev(lisp, "(vl-sort '(3 1 2) '<)"), '(1 2 3)');
  assert.equal(await ev(lisp, '(polar (list 0 0) (/ pi 2) 10)'), '(6.12323e-16 10.0)');
  assert.equal(await ev(lisp, '(defun kare (x / y) (setq y (* x x)) y) (kare 12)'), '144');
  assert.equal(await ev(lisp, '(setq i 0 s 0) (while (< i 5) (setq s (+ s i) i (1+ i))) s'), '10');
  assert.equal(await ev(lisp, "(cond ((= 1 2) \"a\") (t \"b\"))"), '"b"');
  assert.equal(await ev(lisp, "(length (append '(1 2) '(3) nil))"), '3');
  assert.equal(await ev(lisp, "(car (cdr (cdr '(10 20 30))))"), '30');
  assert.equal(await ev(lisp, "(caddr '(10 20 30))"), '30');
});

test('LISP: command + entget/entmod/ssget', async () => {
  const { lisp, doc } = makeHost();
  await lisp.evalString('(command "-LAYER" "M" "E-PRIZ" "" "LINE" \'(0 0) \'(100 0) "")');
  assert.equal(doc.items.size, 1);
  const e = [...doc.items.values()][0].e;
  assert.equal(e.layer, 'E-PRIZ');
  assert.equal(await ev(lisp, '(cdr (assoc 0 (entget (entlast))))'), '"LINE"');
  await lisp.evalString('(setq ed (entget (entlast))) (setq ed (subst (cons 8 "0") (assoc 8 ed) ed)) (entmod ed)');
  assert.equal([...doc.items.values()][0].e.layer, '0');
  await lisp.evalString('(entmake (list (cons 0 "CIRCLE") (cons 8 "E-PRIZ") (list 10 50.0 50.0 0.0) (cons 40 5.0)))');
  assert.equal(await ev(lisp, '(sslength (ssget "X" (list (cons 0 "CIRCLE"))))'), '1');
  assert.equal(await ev(lisp, '(sslength (ssget "X" (list (cons 8 "E-*"))))'), '1');
  await lisp.evalString('(command "MOVE" (ssget "X" (list (cons 0 "CIRCLE"))) "" "0,0" "@10,0")');
  const c = [...doc.items.values()].find((it) => it.e.type === 'CIRCLE').e;
  assert.equal(c.center.x, 60);
});

test('LISP: c: komutu ve getpoint ile etkileşim', async () => {
  const { lisp, doc } = makeHost([[0, 0, 0], [30, 40, 0]]);
  await lisp.evalString(`(defun c:ciz2 (/ p1 p2) (setq p1 (getpoint "İlk: ") p2 (getpoint p1 "İkinci: ")) (command "_.line" p1 p2 "") (princ (distance p1 p2)) (princ))`);
  assert.ok(lisp.commandFn('CIZ2'));
  await lisp.runCommand('CIZ2');
  const e = [...doc.items.values()][0].e;
  assert.equal(e.endPoint.y, 40);
});

test('SCR betiği', async () => {
  const { eng, doc } = makeHost();
  const src = '; yorum\n-LAYER M KABLO\n\nPLINE 0,0 @100,0 @0,50 C\nCIRCLE 10,10 5\nTEXT 0,-10 2.5 0 TP-1\n(setq x 5)\nRECTANG 200,0 @40,20\n';
  await eng.run(parseScript(src));
  const types = [...doc.items.values()].map((it) => it.e.type).sort();
  assert.deepStrictEqual(types, ['CIRCLE', 'LWPOLYLINE', 'LWPOLYLINE', 'TEXT']);
  assert.ok([...doc.items.values()].every((it) => it.e.layer === 'KABLO'));
});

test('LISP: hata mesajı', async () => {
  const { lisp } = makeHost();
  await assert.rejects(() => lisp.evalString('(tanimsizfonk 1)'), /tanımsız fonksiyon/);
  await assert.rejects(() => lisp.evalString('(car 5)'), /liste bekleniyordu/);
  assert.throws(() => read('(+ 1 2'), /kapanmamış|eksik/);
});

test('örnek LISP kütüphanesi: BLOKSAY, GUCTOPLA, KABLOBOY', async () => {
  const { SAMPLE_LISP } = await import('../src/lisp-samples.js');
  const { lisp, doc, out } = makeHost(['', '']);
  await lisp.evalString(SAMPLE_LISP);
  for (const n of ['KABLOBOY', 'NUMARALA', 'BLOKSAY', 'GUCTOPLA', 'KATMANA']) assert.ok(lisp.commandFn(n), n);
  doc.blocks.set('PRIZ', { name: 'PRIZ', basePoint: { x: 0, y: 0 }, entities: [{ type: 'CIRCLE', layer: '0', center: { x: 0, y: 0 }, radius: 1 }] });
  doc.addEntities('x', [
    ...[0, 10, 20].map((x) => ({ type: 'INSERT', layer: '0', name: 'PRIZ', insertionPoint: { x, y: 0 }, xScale: 1, yScale: 1, rotation: 0 })),
    { type: 'TEXT', layer: '0', text: '1,5 kW', startPoint: { x: 0, y: 50 }, textHeight: 2 },
    { type: 'TEXT', layer: '0', text: 'P=2.25kW', startPoint: { x: 0, y: 60 }, textHeight: 2 },
    { type: 'LWPOLYLINE', layer: '0', flag: 0, vertices: [{ x: 0, y: 100 }, { x: 3000, y: 100 }, { x: 3000, y: 5000 }] },
  ]);
  out.length = 0;
  await lisp.runCommand('BLOKSAY');
  assert.ok(out.join('').includes('PRIZ : 3'), out.join(''));
  out.length = 0;
  await lisp.runCommand('GUCTOPLA');
  assert.ok(out.join('').includes('toplam = 3.750'), out.join(''));
  out.length = 0;
  await lisp.runCommand('KABLOBOY'); // pay: "" -> 10, nokta: null
  assert.ok(out.join('').includes('Net: 7.90 m, pay ile: 8.69 m'), out.join(''));
});

test('LISP dosya G/Ç (sanal klasör)', async () => {
  const { lisp, host } = makeHost();
  host.vfs = new Map([['giris.csv', 'A;1\nB;2\nC;3\n']]);
  await lisp.evalString(`
    (setq f (open "giris.csv" "r") top 0)
    (while (setq ln (read-line f)) (setq top (+ top (atoi (substr ln (+ 2 (vl-string-search ";" ln)))))))
    (close f)
    (setq g (open "C:\\\\rapor\\\\sonuc.txt" "w"))
    (write-line (strcat "Toplam=" (itoa top)) g)
    (princ "satir2" g)
    (close g)`);
  assert.equal(host.vfs.get('sonuc.txt'), 'Toplam=6\nsatir2');
  assert.equal(show(await lisp.evalString('(open "yok.txt" "r")')), 'nil');
  assert.equal(show(await lisp.evalString('(vl-directory-files nil "*.txt")')), '("sonuc.txt")');
});

test('DCL: ayrıştırma ve diyalog akışı', async () => {
  const { parseDCL, installDcl } = await import('../src/dcl.js');
  const dcl = `// kablo diyaloğu
kablo : dialog { label = "Kablo seç";
  : popup_list { key = "kesit"; label = "Kesit"; }
  : edit_box { key = "boy"; label = "Uzunluk (m)"; value = "25"; edit_width = 8; }
  : toggle { key = "kak"; label = "RCD"; value = "1"; }
  : boxed_radio_row { key = "faz"; label = "Faz"; : radio_button { key = "f1"; label = "1F"; } : radio_button { key = "f3"; label = "3F"; value = "1"; } }
  ok_cancel;
}`;
  const defs = parseDCL(dcl);
  assert.ok(defs.get('kablo').children.length >= 5);
  const { lisp, host } = makeHost();
  host.vfs = new Map([['kablo.dcl', dcl]]);
  installDcl(lisp, {
    dclSource: async (n) => host.vfs.get(n) ?? null,
    showDialog: async (tree, c, run) => {
      // kullanıcı: 2. kesiti seçer, uzunluğu değiştirir, Tamam
      const vals = new Map(c.values);
      c.ui = { get: (k) => vals.get(k) ?? '', set: (k, v) => vals.set(k, v), mode() {}, list() {}, close() {} };
      vals.set('kesit', '1'); vals.set('boy', '42,5');
      await run('kesit', '1', 1);
      await run('accept', '', 1);
    },
  });
  const r = await lisp.evalString(`
    (setq id (load_dialog "kablo.dcl"))
    (new_dialog "kablo" id)
    (start_list "kesit") (mapcar 'add_list '("1,5" "2,5" "4")) (end_list)
    (action_tile "kesit" "(setq secim (atoi $value))")
    (action_tile "accept" "(setq boy (get_tile \\"boy\\") kak (get_tile \\"kak\\")) (done_dialog 1)")
    (setq st (start_dialog))
    (unload_dialog id)
    (list st secim boy kak)`);
  assert.equal(show(r), '(1 1 "42,5" "1")');
});

test('LISP: dinamik kapsam (AutoLISP uyumu)', async () => {
  const { lisp } = makeHost();
  const r = await lisp.evalString(`
    (defun ic () (setq x (+ x 1)))
    (defun dis (/ x) (setq x 10) (ic) (eval (read "(setq x (* x 2))")) x)
    (setq x 100)
    (list (dis) x)`);
  assert.equal(show(r), '(22 100)');
});
