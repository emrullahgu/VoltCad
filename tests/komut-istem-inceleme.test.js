// Komut istemi ve geri alma incelemesi: her sınama düzeltmeden önce kırılıyordu (belge: docs/features/undo.md)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { cizim } from './_senaryo.js';
import { undoKey } from '../src/cmdundo.js';
import { undoSettings, setUndoControl } from '../src/undomem.js';
import { pointInputText } from '../src/cmdline/dyn.js';
import { parseCoord } from '../src/cmdline/coord.js';
import { isLispLine, giveLispPoint } from '../src/cmdline/lispline.js';

const xs = (R) => R.all('LINE').map((e) => [e.startPoint.x, e.endPoint.x]);
const soon = (p) => Promise.race([p, new Promise((r) => { setTimeout(r, 20, 'askıda'); })]);
const said = (R, re) => R.msgs.some(([m]) => re.test(m));
const control = (m, fn) => { setUndoControl(m); try { return fn(); } finally { setUndoControl('ALL'); } };

test('1: PLINE Uzunluk isteminde Enter polylineı atmaz, istem sürer', () => {
  const R = cizim().go('PL', '0,0', '@10,0', '@10,0', '_Length', '');
  assert.equal(R.ed.tool?.name, 'pline');
  assert.ok(said(R, /Sayı.*gerekli/));
  R.go('5', '');
  assert.equal(R.all('LWPOLYLINE')[0].vertices.length, 4);
});

test('1: ilk istemde Enter komutu bitirir', () => {
  assert.equal(cizim().go('C', '').ed.tool, null);
});

test('2: seçim isteminde Ctrl+Z son seçimi bırakır; çizim ve komut durur', () => {
  const R = cizim().go('L', '0,0', '10,0', '20,0', '', 'M', 'ALL');
  assert.equal(R.ed.sel.size, 2);
  undoKey(R.ed);
  assert.equal(R.ed.sel.size, 0);
  assert.equal(R.all('LINE').length, 2);
  assert.equal(R.ed.pendingCommand, 'move');
  R.go('ALL', '', '0,0', '5,0');
  assert.deepEqual(xs(R), [[5, 15], [15, 25]]);
});

test('4: TARAMA sınır isteminde Ctrl+Z yalnız son sınırı bırakır', () => {
  const R = cizim().go('C', '0,0', '10', 'H', '10,0');
  assert.match(R.prompt, /1 sınır/);
  undoKey(R.ed);
  assert.equal(R.all('CIRCLE').length, 1);
  assert.match(R.prompt, /0 sınır/);
});

test('4: seçeneği düz metin olan araçlarda da Ctrl+Z yalnız kendi adımını alır', () => {
  const R = cizim().go('L', '0,0', '100,0', '', 'MEASUREGEOM', 'AR', '0,0', '10,0', '10,10');
  const n = R.ed.tool.pts.length;
  undoKey(R.ed);
  assert.equal(R.ed.tool.pts.length, n - 1);
  assert.equal(R.all('LINE').length, 1);
});

test('sembol yerleştirmede Ctrl+Z son sembolü alır, sonra önceki çizime dokunmaz', () => {
  const R = cizim().go('L', '0,0', '100,0', '');
  R.ed.run('symbol:VC_PRIZ_TOPRAKLI'); R.go('10,10', '20,20');
  assert.equal(R.all('INSERT').length, 2);
  undoKey(R.ed); assert.equal(R.all('INSERT').length, 1);
  undoKey(R.ed); undoKey(R.ed); assert.equal(R.all('INSERT').length, 0);
  assert.equal(R.all('LINE').length, 1);
  assert.equal(R.ed.tool?.name, 'symbol');
});

test("5: şeffaf 'Z içinde Ctrl+Z dış komutu bölmez; yeni komut dış grubu kapatır", () => {
  const R = cizim().go('L', '0,0', '@10,0', '@10,0', "'Z");
  undoKey(R.ed);
  assert.equal(R.all('LINE').length, 2);
  R.ed.run('C'); R.ed.cancel(); // araç çubuğundan yeni komut: şeffaf ve dış komut iptal
  assert.equal(R.doc.undoStack.length, 1, 'iki parça tek adım');
  R.go('U'); assert.equal(R.all('LINE').length, 0);
});

test("5: şeffaf 'P (KAYDIR) içinde Ctrl+Z ya da yazılan U dış komutu kesmez, önceki çizime dokunmaz", () => {
  for (const press of [(R) => undoKey(R.ed), (R) => R.go('U')]) {
    const R = cizim().go('L', '50,50', '60,60', '', 'L', '0,0', '10,0', '20,0', "'P");
    assert.equal(R.ed.tool.name, 'pan');
    press(R);
    assert.equal(R.ed.tool?.name, 'line');
    assert.deepEqual(xs(R), [[50, 60], [0, 10]]);
    const Q = cizim().go('L', '50,50', '60,60', '', 'M', 'ALL', "'P");
    press(Q);
    assert.equal(Q.ed.pendingCommand, 'move');
    assert.equal(Q.ed.sel.size, 0);
    assert.equal(Q.all('LINE').length, 1);
  }
});

test('YAKINLAŞTIR Ölçek isteminde boş Enter nokta değil değer ister', () => {
  const R = cizim().go('Z', '_Scale', '');
  assert.equal(R.msg, 'Değer gerekli.');
  assert.equal(R.ed.tool?.name, 'zoom');
});

test('3: geri alma kapalıyken ÇİZGİ Geri al üst üste parça bırakmaz', () => control('NONE', () => {
  const R = cizim();
  R.go('L', '0,0', '@10,0', '@10,0', 'U', '@20,0'); R.ed.cancel();
  assert.deepEqual(xs(R), [[0, 10], [10, 30]]);
}));

test('3: geri alma kapalıyken ÖTELE Geri al "geri alındı" demez', () => control('NONE', () => {
  const R = cizim().go('L', '0,0', '100,0', '', 'O', '10', [50, 0], [50, 40], 'U');
  assert.ok(said(R, /geri alma kapalı/));
  assert.ok(!said(R, /Son öteleme geri alındı/));
}));

test('8: Denetim Bir: tek adım bütün komutu kapsar', () => control('ONE', () => {
  const R = cizim().go('C', '0,50', '5', 'L', '0,0', '@10,0', '@10,0', '@10,0'); R.ed.cancel();
  assert.equal(R.doc.undoStack.length, 1);
  R.go('U');
  assert.equal(R.all('LINE').length, 0); assert.equal(R.all('CIRCLE').length, 1);
}));

test('8: Denetim Bir: betikte de', async () => {
  setUndoControl('ONE');
  try {
    const R = cizim();
    await R.script('CIRCLE 0,50 5\nLINE 0,0 10,0 10,10 C\n');
    assert.equal(R.doc.undoStack.length, 1);
    R.go('U');
    assert.equal(R.all('LINE').length, 0); assert.equal(R.all('CIRCLE').length, 1);
  } finally { setUndoControl('ALL'); }
  assert.equal(undoSettings.control, 'ALL');
});

const src = (f) => fs.readFileSync(new URL('../src/' + f, import.meta.url), 'utf8');
test('14: Geri al düğmeleri Ctrl+Z ile aynı işlevi kullanır', () => {
  assert.match(src('main.js'), /tbtn\('undo',[^\n]*undoKey\(editor\)/);
  for (const f of ['ext/menus.js', 'ext/touchpalette.js', 'ext/touchgest.js', 'ext/ctxmenu.js']) assert.match(src(f), /runButton\(/, f);
});

test('10: DEVRE pano yerini, sembol ve blok tanımına dokunmadan önce sorar', () => {
  const s = src('main.js'), f = s.slice(s.indexOf('app.circuitAssign ='), s.indexOf('app.reportDialog ='));
  const ask = f.indexOf("editor.ask('point'");
  assert.ok(ask > 0 && ask < f.indexOf('ensureAttdefs(') && ask < f.indexOf('setAttr(') && ask < f.indexOf('tagPanel('));
});

test('7: "1 2" 12 değildir', () => {
  const R = cizim().go('L', '0,0', '10,0', '', 'M', 'ALL', '', '0,0');
  R.ed.cursor = [50, 0];
  R.go(pointInputText('1 2', { hasBase: true, relative: true }));
  assert.equal(R.ed.tool?.name, 'move');
  assert.deepEqual(xs(R), [[0, 10]]);
  R.go(pointInputText('6 1/2', { hasBase: true, relative: true }));
  assert.deepEqual(xs(R), [[6.5, 16.5]]);
  assert.equal(parseCoord('1 2,3'), null);
  assert.deepEqual([parseCoord(' 10 , -5 ').x, parseCoord('10, -5').y, parseCoord('@ 5 < 45').a], [10, -5, 45]);
});

test('9: yarıda kesilen ssget yeni komutun Enterını yutmaz ve LISP programını sürdürmez', async () => {
  const R = cizim().go('L', '0,0', '10,0', '');
  const p = R.ed.askSelection('Seç:'), q = [];
  R.go('ALL'); R.ed.run('L');
  assert.equal(await soon(p), undefined);
  R.go('0,20', '10,20', '');
  assert.equal(R.ed.tool, null, 'Enter ÇİZGİ komutunu bitirir');
  assert.equal(R.all('LINE').length, 2);
  R.ed.askSelection('Seç:', { strict: true }).catch((e) => q.push(e.lispCancel));
  R.ed.run('C'); await null; await null;
  assert.deepEqual(q, [true]);
});

test("9: şeffaf komuttan başlatılan yeni komut da ssget'i kapatır", async () => {
  const R = cizim().go('L', '0,0', '10,0', '');
  const p = R.ed.askSelection('Seç:');
  R.go("'Z"); R.ed.run('L');
  assert.equal(await soon(p), undefined);
  assert.equal(R.ed.lispSelect, null);
});

test('9: seçimi soran komut (TARAMA S, QSELECT) kesilince yeni komutun üstüne açılmaz; Esc ile sürer', async () => {
  const start = () => cizim().go('C', '0,0', '10', 'H', '10,0', 'S');
  const tick = async () => { for (let i = 0; i < 5; i++) await null; };
  const R = start(); R.ed.run('L'); await tick();
  assert.equal(R.ed.tool?.name, 'line');
  const L = start(); L.ed.cancel(true); await tick(); // pafta/sekme değişimi
  assert.equal(L.ed.tool, null);
  const Q = start(); Q.ed.cancel(); await tick();
  assert.equal(Q.ed.tool?.name, 'hatch'); assert.match(Q.prompt, /1 sınır/);
  const p = Q.ed.askSelection('Seç:'); Q.ed.run('L');
  assert.equal(await soon(p), undefined);
  for (const f of ['ext/qselect.js', 'ext/blocks.js']) assert.match(src(f), /ids === undefined\) return/, f);
});

test('4: boşluk toleransı alt isteminde Ctrl+Z sınırı değil alt istemi bırakır (TARAMA, SINIR)', () => {
  const R = cizim().go('C', '0,0', '10', 'H', '10,0', 'T');
  undoKey(R.ed);
  assert.match(R.prompt, /1 sınır/); assert.ok(!R.ed.tool._askTol);
  const B = cizim().go('C', '0,0', '10', 'BO', [3, 0], 'T');
  const n = B.ed.tool._askTol; undoKey(B.ed);
  assert.ok(n && !B.ed.tool._askTol); assert.match(B.prompt, /1/);
});

test('12: (getpoint) istemine LISP ile verilen noktanın Z değeri korunur', async () => {
  const R = cizim(), p = R.lsp('(getpoint "n")');
  for (let i = 0; i < 50 && !R.ed.tool; i++) await null;
  assert.equal(giveLispPoint(R.ed, [1, 2, 3]), true);
  assert.deepEqual((await p).map(Number), [1, 2, 3]);
});

test('6: UNDO geçersiz sayıyı reddeder, istem açık kalır', async () => {
  for (const bad of ['.2', '.', '0', '-1', '1.5']) {
    const R = cizim().go('C', '0,0', '5', 'C', '0,0', '6', 'UNDO', bad);
    assert.equal(R.all('CIRCLE').length, 2, bad);
    assert.ok(R.ed.tool, bad);
    R.go('');
    assert.equal(R.all('CIRCLE').length, 1, 'boş Enter 1 adım');
  }
});

test('13: ÇİZGİ ve PLINE Geri al sonrası "@" kalan uçtan ölçülür', () => {
  const R = cizim().go('L', '0,0', '@10,0', '@10,0', 'U'); R.ed.cancel();
  R.go('L', '@', '@1,0'); R.ed.cancel();
  assert.deepEqual(xs(R).at(-1), [10, 11]);
  const Q = cizim().go('L', '5,5', '6,6', '', 'L', '50,50', 'U'); Q.ed.cancel();
  assert.deepEqual(Q.ed.lastPoint, [6, 6]);
  const P = cizim().go('PL', '0,0', '10,0', '20,0', 'U'); P.ed.cancel();
  assert.deepEqual(P.ed.lastPoint, [10, 0]);
});

const image = (R) => { R.ed.app.pendingImage = { src: 'x', w: 100, h: 50, name: 'plan.png' }; R.ed.run('imageplace'); return R; };
test('11: ALTLIK Esc geçerli katmanı ve katman listesini değiştirmez', () => {
  const R = image(cizim()); const L = R.ed.currentLayer; R.ed.cancel();
  assert.equal(R.doc.layers.has('ALTLIK'), false);
  image(R).go('0,0', '@10,0');
  assert.equal(R.all('IMAGE')[0].layer, 'ALTLIK');
  assert.equal(R.ed.currentLayer, L);
  assert.ok(!/currentLayer = 'ALTLIK'/.test(src('main.js')));
});

test('17: ALTLIK sıfır genişliği reddeder, istem açık kalır', () => {
  const R = image(cizim()).go('0,0', '@0,0');
  assert.ok(!said(R, /plan\.png eklendi/));
  assert.equal(R.ed.tool?.name, 'imageplace');
  R.go('@10,0'); assert.equal(R.all('IMAGE').length, 1);
});

test('12: LISP noktası Z ile verilir ve son nokta olur', () => {
  const R = cizim().go('L', '0,0', '10,0', '', 'M', 'ALL', '', '0,0');
  assert.equal(giveLispPoint(R.ed, [5n, 6, 7]), true);
  const p = R.all('LINE')[0].startPoint;
  assert.deepEqual([p.x, p.y, p.z], [5, 6, 7]);
  R.go('C');
  assert.equal(giveLispPoint(R.ed, [1, 2, 3, 4]), false);
  assert.equal(giveLispPoint(R.ed, 5), false);
});

test('15: KOPAR ikinci noktasında Enter komutu bitirmez; Esc seçimi bırakır', () => {
  const R = cizim().go('L', '0,0', '10,0', '', 'BR', [5, 0], '');
  assert.equal(R.ed.tool?.name, 'break');
  R.ed.cancel(); assert.equal(R.ed.sel.size, 0);
});

test('16: DÖNDÜR çakışık referans noktalarını kabul etmez', () => {
  const R = cizim().go('L', '0,0', '10,0', '', 'RO', 'ALL', '', '0,0', '_Reference', '0,0', '0,0');
  assert.ok(said(R, /çakışık/));
  R.go('0,5', '0'); // referans 90°, yeni açı 0°
  assert.ok(Math.abs(R.all('LINE')[0].endPoint.y + 10) < 1e-9);
  const Q = cizim().go('L', '0,0', '10,0', '', 'RO', 'ALL', '', '0,0', '_Reference', '0', '_Points', '3,3', '3,3');
  assert.equal(Q.ed.tool?.name, 'rotate');
  Q.go('3,9'); assert.ok(Math.abs(Q.all('LINE')[0].endPoint.y - 10) < 1e-9);
});

test('18: metin isteminde "(TYP)" LISP değildir', () => {
  const R = cizim().go('DLI', '0,0', '@10,0', '_Text');
  assert.equal(isLispLine(R.ed, '(TYP)'), false);
  R.go('(TYP)', '5,5');
  assert.match(JSON.stringify(R.all('DIMENSION')[0] || R.all().at(-1)), /\(TYP\)/);
  R.go('L');
  assert.equal(isLispLine(R.ed, '(list 1 2)'), true);
  assert.equal(isLispLine(R.ed, '!p1'), true);
  assert.equal(isLispLine(R.ed, '10,0'), false);
});
