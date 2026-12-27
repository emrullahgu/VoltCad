// Otomasyon bulguları: LISP dosyaları, durdurulabilir döngüler, dönük UCS'de LISP ve betik koordinatları
import test from 'node:test';
import assert from 'node:assert/strict';
import { world, line, circ, pl, txt, attdef } from './r5-lisp-host.mjs';

const near = (a, b, e = 1e-6) => { assert.equal(a.length, b.length, `${a} ≠ ${b}`); a.forEach((x, k) => assert.ok(Math.abs(x - b[k]) <= e, `${a} ≠ ${b}`)); };

test('kapatılmayan LISP dosyası, sonradan yazılan aynı adlı dosyayı ezmez; içeriği kalıcı depoya da gider', async () => {
  let saves = 0; const w = world([], { onVfsChange: () => { saves++; } });
  await w.ev('(progn (setq f (open "rapor.txt" "w")) (write-line "eski" f))');
  assert.equal(w.host.vfs.get('rapor.txt'), 'eski\n'); assert.equal(saves, 1);
  await w.ev('(progn (setq g (open "rapor.txt" "w")) (write-line "yeni" g) (close g))');
  await w.ev('(+ 1 1)');
  assert.equal(w.host.vfs.get('rapor.txt'), 'yeni\n');
  await w.ev('(progn (setq k (open "k.txt" "w")) (write-line "1" k))'); await w.ev('(write-line "2" k)');
  assert.equal(w.host.vfs.get('k.txt'), '1\n2\n'); // açık tutulan dosyaya sonraki ifadede yazma sürer
});

/** Döngüyü 20 ms'de bir Esc'e basarak durdurmayı dener; 1,5 sn'de bitmezse false */
async function stops(w, src) {
  let over = false; const run = w.lisp.evalString(src).then(() => { over = true; }, () => { over = true; });
  const t = setInterval(() => w.lisp.abort(), 20);
  await Promise.race([run, new Promise((r) => setTimeout(r, 1500))]); clearInterval(t);
  if (!over) { w.lisp.eval = () => { throw new Error('dur'); }; await run; return false; }
  return true;
}
test('hataları yutan sonsuz döngü de Esc ile durur', async () => {
  const w = world([]);
  assert.equal(await stops(w, "(progn (defun is () (repeat 100000 (setq n 1))) (while T (vl-catch-all-apply 'is nil)))"), true);
  assert.equal(await w.ev("(vl-catch-all-error-p (vl-catch-all-apply '/ '(1 0)))"), 'T'); // sonraki yordamda yakalama yine çalışır
});
test('tek Esc vl-catch-all-apply ile yakalanır (AutoCAD: "Function cancelled")', async () => {
  const w = world([]); setTimeout(() => w.lisp.abort(), 30);
  assert.equal(await w.ev("(vl-catch-all-error-message (vl-catch-all-apply '(lambda () (while T (setq n 1)))))"), '"Function cancelled"');
});
test('uyarı penceresi döngüsü Vazgeç ile durdurulabilir', async () => {
  let n = 0; const w = world([], { alert: async () => { if (++n > 50) throw new Error('durmadı'); return false; } });
  await assert.rejects(w.lisp.evalString('(while T (alert "x"))'), (e) => e.lispCancel === true); assert.equal(n, 3);
});

// ---- UCS: başlangıç (100, 50), 30° dönük. Dünya = O + R·u, elle: (10, 0) → (108,660254; 55), (0, 10) → (95; 58,660254)
const A = Math.PI / 6, C = Math.cos(A), S = 0.5, W = (x, y) => [100 + x * C - y * S, 50 + x * S + y * C];
const ucsWorld = (inputs = []) => { const w = world(inputs); w.editor.setUcs({ o: [100, 50], a: A }); return w; };
const xy = (p) => [p.x, p.y], ends = (e) => [...xy(e.startPoint), ...xy(e.endPoint)];
test('dönük UCS: (command …) içindeki liste ve yazılan noktalar geçerli UCS\'dedir; "*x,y" dünyadır', async () => {
  near(W(10, 0), [108.660254, 55]); near(W(0, 10), [95, 58.660254]);
  const w = ucsWorld();
  await w.ev(`(command "_.LINE" '(0 0) '(10 0) "")`); near(ends(w.ents('LINE')[0]), [100, 50, ...W(10, 0)]);
  await w.ev(`(command "_.LINE" "0,0" "@0,10" "")`); near(ends(w.ents('LINE')[1]), [100, 50, ...W(0, 10)]);
  await w.script('LINE 0,0 10<0 *7,8 \n'); near(ends(w.ents('LINE')[2]), [100, 50, ...W(10, 0)]); near(ends(w.ents('LINE')[3]).slice(2), [7, 8]);
  await w.ev(`(command "_.RECTANG" '(0 0) '(20 10))`); near(w.ents('LWPOLYLINE')[0].vertices.flatMap(xy), [...W(0, 0), ...W(20, 0), ...W(20, 10), ...W(0, 10)]);
});
test('dönük UCS: getpoint, trans, getangle, osnap, LASTPOINT ve ssget geçerli UCS\'yi kullanır; entmake / entget dünyadır', async () => {
  const w = ucsWorld([[...W(10, 0), 0], [...W(10, 0), 0], [...W(0, 10), 0], [...W(3, 4), 0]]);
  near(JSON.parse((await w.ev('(progn (setq p (getpoint "p")) (mapcar \'(lambda (x) (/ (fix (+ 0.5 (* x 1e6))) 1e6)) p))')).replace(/^\(|\)$/g, (c) => (c === '(' ? '[' : ']')).replace(/ /g, ',')), [10, 0, 0]);
  assert.equal(await w.ev('(equal (trans p 1 0) (list 108.6602540378 55.0 0.0) 1e-6)'), 'T');
  assert.equal(await w.ev('(equal (trans (list 10 0 0) 1 0 T) (list 8.6602540378 5.0 0.0) 1e-6)'), 'T');
  assert.equal(await w.ev('(equal (trans (trans (list 3 4 5) 0 1) 1 0) (list 3.0 4.0 5.0) 1e-9)'), 'T');
  assert.equal(await w.ev('(equal (getangle (list 0 0) "a") 0.0 1e-9)'), 'T');
  assert.equal(await w.ev('(equal (getorient (list 0 0) "b") (/ pi 2) 1e-9)'), 'T');
  await w.ev('(command "_.CIRCLE" (getpoint "c") 1)'); near(xy(w.ents('CIRCLE')[0].center), W(3, 4)); // getpoint → command gidiş dönüşü
  assert.equal(await w.ev('(equal (getvar "LASTPOINT") (list 3.0 4.0 0.0) 1e-9)'), 'T');
  await w.ev('(entmake (list (cons 0 "LINE") (list 10 1 2 0) (list 11 5 2 0)))'); near(ends(w.ents('LINE')[0]), [1, 2, 5, 2]);
  await w.ev(`(command "_.LINE" '(20 0) '(30 0) "")`);
  assert.equal(await w.ev(`(equal (mapcar '+ '(0 0) (osnap '(20.2 0.1) "_end")) '(20.0 0.0) 1e-6)`), 'T');
});
test('dönük UCS: yazı, blok, çokgen, ölçü, dizi ve yer değiştirme UCS eksenlerini izler', async () => {
  const w = ucsWorld(), near1 = (a, b) => near([a], [b]);
  await w.ev(`(command "_.TEXT" '(1 1) 2 0 "a")`); near1(w.ents('TEXT')[0].rotation, A);
  await w.ev(`(command "_.TEXT" '(1 1) 2 90 "b")`); near1(w.ents('TEXT')[1].rotation, A + Math.PI / 2);
  w.doc.blocks.set('B', { name: 'B', basePoint: { x: 0, y: 0, z: 0 }, entities: [circ(0, 0, 1)] });
  await w.ev(`(command "_.INSERT" "B" '(5 5) 1 1 0)`); const b = w.ents('INSERT')[0]; near1(b.rotation, A); near(xy(b.insertionPoint), W(5, 5));
  await w.ev(`(command "_.DIMLINEAR" '(0 0) '(10 0) '(5 5))`); const d = w.ents('DIMENSION')[0]; near1(d.rotationAngle, A);
  await w.ev(`(command "_.DIMLINEAR" '(0 0) '(0 10) '(-5 5))`); near1(w.ents('DIMENSION')[1].rotationAngle, A + Math.PI / 2);
  await w.ev(`(command "_.POLYGON" 4 '(0 0) "_I" 5)`); const v = w.ents('LWPOLYLINE')[0].vertices; near1(Math.abs(Math.sin(Math.atan2(v[1].y - v[0].y, v[1].x - v[0].x) - A) * Math.cos(Math.atan2(v[1].y - v[0].y, v[1].x - v[0].x) - A)), 0);
  const [c] = w.add(circ(0, 0, 1)); await w.ev(`(command "_.MOVE" (entlast) "" '(10 0) "")`); near(xy(w.doc.items.get(c).e.center), [10 * C, 5]);
  await w.ev(`(command "_.-ARRAY" (entlast) "" "_R" 1 2 10)`); near(xy(w.ents('CIRCLE').at(-1).center), [20 * C, 10]);
});
test('dünya UCS\'sinde nokta ve açılar değişmez', async () => {
  const w = world([[3, 4, 0]]); assert.equal(await w.ev('(getpoint "p")'), '(3.0 4.0 0.0)'); assert.equal(await w.ev("(trans '(1 2 3) 1 0)"), '(1.0 2.0 3.0)');
});
test('dönük UCS: düzenleyicinin sürdüğü komutta da liste noktası geçerli UCS koordinatıdır', async () => {
  const w = ucsWorld(); await w.ev(`(command "_.XLINE" '(0 0) '(10 0) "")`); const e = w.ents('XLINE')[0];
  near(xy(e.firstPoint || e.basePoint), W(0, 0)); near(xy(e.unitDirection || e.direction), [C, S]);
  await w.ev(`(command "_.XLINE" "*0,0" "*0,5" "")`); near(xy(w.ents('XLINE')[1].firstPoint || w.ents('XLINE')[1].basePoint), [0, 0]);
});

test('açı değişkenleri: AutoLISP radyan, tablo derece; -HATCH ve -ARRAY aynı birimi okur', async () => {
  await import('../src/ext/isodraft.js'); await import('../src/ext/hatch2.js');
  const { SYSVARS } = await import('../src/sysvars.js');
  const w = world([]);
  await w.ev('(setvar "SNAPANG" (/ pi 4))'); assert.ok(Math.abs(w.editor.snapAng - Math.PI / 4) < 1e-9); assert.equal(await w.ev('(equal (getvar "SNAPANG") (/ pi 4) 1e-9)'), 'T');
  w.add(circ(0, 0, 1)); await w.ev('(command "_.-ARRAY" (entlast) "" "_R" 1 2 10)'); near(xy(w.ents('CIRCLE')[1].center), [10 * Math.SQRT1_2, 10 * Math.SQRT1_2]); // 45°: (7,0711; 7,0711)
  await w.ev('(setvar "SNAPANG" 0)');
  await w.ev('(setvar "POLARANG" (/ pi 6))'); assert.equal(w.editor.polarInc, 30);
  await w.ev(`(progn (command "_.RECTANG" '(50 0) '(60 10)) (command "_.-HATCH" "_P" "ANSI31" 1 30 "_S" (entlast) "" ""))`);
  assert.equal(SYSVARS.get('HPANG', { editor: w.editor, app: w.app, doc: w.doc }), 30);
  SYSVARS.set('HPANG', 45, { editor: w.editor, app: w.app, doc: w.doc }); // tarama penceresinde seçilmiş açı
  await w.ev(`(progn (command "_.RECTANG" '(70 0) '(80 10)) (command "_.-HATCH" "_P" "ANSI31" 1 "" "_S" (entlast) "" ""))`);
  near([w.ents('HATCH')[1].patternAngle], [Math.PI / 4]);
  SYSVARS.set('HPANG', 0, { editor: w.editor, app: w.app, doc: w.doc });
});

test('yarım kalan BLOCK / POLYLINE kaydı, hatayla biten yordamdan sonra çizilen nesneleri yutmaz', async () => {
  const w = world([]);
  await assert.rejects(w.lisp.evalString(`(progn (entmake '((0 . "BLOCK") (2 . "YB") (70 . 0) (10 0 0 0))) (entmake '((0 . "LINE") (10 0 0 0) (11 1 1 0))) (car 5))`));
  await w.ev(`(entmake '((0 . "LINE") (10 0 0 0) (11 2 2 0)))`);
  assert.equal(w.ents('LINE').length, 1); assert.equal(w.doc.blocks.has('YB'), false);
});
test('betikteki LISP ifadesi tek geri alma adımıdır; ifadenin kendi UNDO grubu bozulmaz', async () => {
  const w = world([]), P = (x) => `(entmake '((0 . "POINT") (10 ${x} 0 0)))`;
  // betikteki U yalnız ifadeyi (üç noktayı birden) geri alır; betik bittikten sonra tek U bütün betiği geri alır (AutoCAD: betik tek gruptur)
  await w.script(`CIRCLE 0,0 1\n(progn ${P(1)} ${P(2)} ${P(3)})\nU\n`); assert.equal(w.ents().length, 1); w.doc.undo(); assert.equal(w.ents().length, 0);
  await w.script(`CIRCLE 0,0 1\n(progn ${P(1)} ${P(2)} ${P(3)})\n`); assert.equal(w.ents().length, 4); w.doc.undo(); assert.equal(w.ents().length, 0); w.doc.redo(); assert.equal(w.ents().length, 4);
  await w.script(`(command "_.UNDO" "_BE")\n${P(4)}\nCIRCLE 0,0 2\n(command "_.UNDO" "_E")\n`); assert.equal(w.ents().length, 6); w.doc.undo(); assert.equal(w.ents().length, 4);
});
test('betik ve LISP, takma adla (KAYDET, SAVEALL, SAVEASCL) da onaysız dosya yazamaz', async () => {
  const X = await import('../src/ext-api.js'), G = await import('../src/lispguard.js');
  const w = world([]), done = [], asked = []; let ok = false;
  for (const [cmd, act] of [['KAYDET', 'qsave'], ['SAVEALL', 'saveall'], ['SAVEASCL', 'saveascl']]) { X.registerCommand([cmd], act); X.registerAction(act, () => { done.push(act); }); }
  const off = X.registerLispOpenGuard(async (r) => { asked.push(r.kind); return ok; });
  try {
    await w.ev('(command "_.KAYDET")'); await w.script('SAVEALL\n'); await w.ev('(command "_.SAVEASCL" "DXF2018" "D:/baska.dxf" "Y")');
    assert.deepEqual(done, []); assert.deepEqual(asked, ['save', 'save', 'save']);
    ok = true; await w.ev('(command "_.KAYDET")'); assert.deepEqual(done, ['qsave']);
  } finally { off(); }
  for (const s of ['KAYDET', '(command "SAVEASCL" "DXF")', 'TÜMÜNÜKAYDET', 'BULUTKAYDET']) assert.equal(G.scriptPreview(s).saves, true, s);
  assert.equal(G.scriptPreview('MAKROKAYDET').saves, false);
});
test('betik ve (command …): nokta isteminde şeffaf komut, _mtp, _from ve koordinat süzgeci', async () => {
  const w = world([]), last = () => ends(w.ents('LINE').at(-1)).slice(2);
  await w.script("LINE 0,0 '_ZOOM _E 5,5 \n"); near(last(), [5, 5]); assert.equal(w.renderer.ext, true);
  await w.script("LINE 0,0 'SETVAR OSMODE 0 3,3 \n"); near(last(), [3, 3]);
  await w.script('LINE 1,1 _mtp 0,0 10,20 \n'); near(last(), [5, 10]);
  await w.script('LINE 1,1 _from 5,5 @1,2 \n'); near(last(), [6, 7]);
  await w.script('LINE 1,1 .x 5,5 0,9 \n'); near(last(), [5, 9]);
  await w.ev(`(command "_.LINE" '(0 0) "_mtp" '(2 0) '(4 0) "")`); near(last(), [3, 0]);
  await assert.rejects(w.script("LINE 0,0 'ERASE 5,5 \n"));
});
test('araç paleti makrosu: ortadaki ^C^C, ^C^C\'siz ";" satırı ve boşluklu yazı', async () => {
  const P = await import('../src/palettes.js');
  assert.deepEqual(P.parseMacro('^C^C-LAYER;_M;DIM;;^C^C_DIMLINEAR;').steps.map((s) => s.t === 'script' ? s.tokens : s.t === 'word' ? s.text : s.t), ['cancel', ['-LAYER', '_M', 'DIM', ''], 'cancel', 'DIMLINEAR']);
  assert.deepEqual(P.parseMacro("'_ZOOM;_E;").steps.map((s) => s.tokens), [["'_ZOOM", '_E']]);
  assert.equal(P.parseMacro('^C^C(princ "a ^C b");').steps.length, 2); // LISP dizesindeki ^C bölünmez
  const w = world([]), run = async (m) => { for (const s of P.parseMacro(m).steps) if (s.tokens) await w.host.command(P.withLines(s.tokens, s.tokens.map((x) => x))); };
  await run('^C^C_TEXT;0,0;2.5;0;Oda no 12;'); await run('TEXT 0,9 2.5 0 Kat 2 salon'); await run('^C^C_TEXT;0,5;2.5;0;A B;^C^C_CIRCLE;1,1;3;');
  assert.deepEqual(w.ents('TEXT').map((e) => e.text), ['Oda no 12', 'Kat 2 salon', 'A B']); assert.equal(w.ents('CIRCLE').length, 1);
});
test('*error* işleyicisi, yarım kalan komut varken de tamamlanır: ayarlar geri yüklenir, UNDO grubu kapanır', async () => {
  const w = world([]); w.lisp.sysvars.set('CMDECHO', 1n);
  await w.ev(`(defun c:h (/ *error* os) (defun *error* (m) (command "_.UNDO" "_E") (setvar "CMDECHO" os) (princ "temiz")) (setq os (getvar "CMDECHO")) (command "_.UNDO" "_BE") (setvar "CMDECHO" 0) (command "_.CIRCLE" '(0 0) 1) (command "_.LINE" '(0 0) '(5 5)) (car 5))`);
  await assert.rejects(w.run('h')); assert.match(w.text(), /temiz/); assert.equal(await w.ev('(getvar "CMDECHO")'), '1');
  w.doc.undo(); assert.equal(w.ents().length, 0); // grup kapandı: tek adım
  await w.ev(`(command "_.CIRCLE" '(0 0) 1)`); await w.ev(`(command "_.CIRCLE" '(0 0) 2)`); w.doc.undo(); assert.equal(w.ents().length, 1);
});
