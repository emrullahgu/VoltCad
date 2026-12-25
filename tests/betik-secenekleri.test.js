// Betik / LISP (command …): seçenekli çizim komutları düzenleyicinin gerçek komutuyla aynı sonucu verir (src/cmdline/scriptroute.js)
import test from 'node:test';
import assert from 'node:assert/strict';
import { cizim } from './_senaryo.js';
import { makeAttdef } from '../src/block/core.js';
import { needsEditorCommand } from '../src/cmdline/scriptroute.js';

const near = (a, b, e = 1e-9) => assert.ok(Math.abs(a - b) <= e, `${a} ≈ ${b}`);
const run = async (s) => { const c = cizim(); await c.script(s); return c; };

test('kısa yol yalnız düz kullanımda', () => {
  assert.equal(needsEditorCommand('LINE', ['0,0', '1,1', '']), false);
  assert.equal(needsEditorCommand('LINE', ['0,0', '1,1', '2,2', 'C', 'CIRCLE']), false);
  assert.equal(needsEditorCommand('LINE', ['0,0', '1,1', 'U', '']), true);
  assert.equal(needsEditorCommand('CIRCLE', ['0,0', '5', 'LINE']), false);
  assert.equal(needsEditorCommand('CIRCLE', ['3P']), true);
  assert.equal(needsEditorCommand('PLINE', ['0,0', 'W', '1', '1', '5,5', '']), false);
});

test('LINE U ve _C; PLINE yay; Enter ile sürdürme', async () => {
  assert.equal((await run('LINE 0,0 10,0 10,10 _C\n')).all('LINE').length, 3);
  assert.equal((await run('LINE 0,0 10,0 U 20,0 \n')).last('LINE').endPoint.x, 20);
  const p = (await run('PLINE 0,0 10,0 A 10,10 L 0,10 C\n')).last('LWPOLYLINE');
  assert.equal(p.vertices.length, 4); near(p.vertices[1].bulge, 1);
  assert.deepEqual((({ startPoint: s }) => [s.x, s.y])((await run('LINE 0,0 10,0 \nLINE \n10,10 \n')).last('LINE')), [10, 0]);
});

test('CIRCLE, ARC, RECTANG, POLYGON seçenekleri', async () => {
  near((await run('CIRCLE 3P 0,0 10,0 0,10\n')).last('CIRCLE').radius, Math.SQRT1_2 * 10);
  near((await run('CIRCLE _2P 0,0 10,0\n')).last('CIRCLE').radius, 5);
  near((await run('ARC C 0,0 10,0 A 90\n')).last('ARC').endAngle, Math.PI / 2);
  assert.equal((await run('RECTANG F 2 0,0 10,10\n')).last('LWPOLYLINE').vertices.length, 8);
  // yazılan yarıçapta çokgenin alt kenarı yataydır (AutoCAD)
  const v = (await run('POLYGON 4 0,0 I 10\n')).last('LWPOLYLINE').vertices;
  const lo = v.filter((q) => q.y < 0); assert.equal(lo.length, 2); near(lo[0].y, lo[1].y);
});

test('ROTATE / SCALE Kopya ve Referans', async () => {
  const c = await run('LINE 0,0 10,0 \nROTATE L \n0,0 C 90\n');
  assert.equal(c.all('LINE').length, 2); near(c.last('LINE').endPoint.y, 10);
  near((await run('LINE 0,0 10,0 \nSCALE L \n0,0 R 10 25\n')).last('LINE').endPoint.x, 25);
});

test('LISP (command …) seçenekleri', async () => {
  const c = cizim();
  await c.lsp('(progn (command "_.LINE" (list 0 0) (list 10 0) "_U" (list 5 5) "") (command "_.CIRCLE" "_2P" (list 0 0) (list 4 0)))');
  assert.equal(c.all('LINE').length, 1); assert.equal(c.last('CIRCLE').radius, 2);
});

test('INSERT öznitelikleri sırayla sorulur; eksik değer varsayılan', async () => {
  const c = cizim();
  c.doc.blocks.set('KAPI', { name: 'KAPI', basePoint: { x: 0, y: 0, z: 0 }, entities: [
    { type: 'LINE', layer: '0', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 9, y: 0, z: 0 } },
    makeAttdef({ tag: 'NO', prompt: 'Kapı no', value: 'K1', pt: [1, 1] }), makeAttdef({ tag: 'TIP', value: 'AHSAP', pt: [1, 4] }),
  ] });
  await c.lsp('(command "INSERT" "KAPI" (list 10 10) 1 1 90 "K7" "")');
  await c.lsp('(command "INSERT" "KAPI" (list 20 10) 1 1 0)');
  const val = (e) => Object.fromEntries(e.attribs.map((a) => [a.tag, a.text]));
  assert.deepEqual(c.all('INSERT').map(val), [{ NO: 'K7', TIP: 'AHSAP' }, { NO: 'K1', TIP: 'AHSAP' }]);
  near(c.all('INSERT')[0].rotation, Math.PI / 2);
});

test('ZOOM betikte / LISP içinde seçenekleriyle çalışır (nX, Merkez, köşe, nXP)', async () => {
  const v = (c) => [+c.app.renderer.view.s.toFixed(3), c.app.renderer.view.cx, c.app.renderer.view.cy];
  const c = cizim(); await c.script('LINE 0,0 100,0 \nZOOM 2X\nLINE 0,0 1,1 \n'); assert.equal(c.all('LINE').length, 2); assert.deepEqual(v(c), [2, 0, 0]);
  await c.lsp('(command "_.ZOOM" "_C" (list 5 5) 100)'); assert.deepEqual(v(c), [6, 5, 5]);
  await c.lsp('(command "_.ZOOM" (list 0 0) (list 50 50))'); assert.deepEqual(v(c), [12, 25, 25]);
  const p = cizim(); await p.script('RECTANG 0,0 100,50\n-LAYOUT N PL1\n-LAYOUT S PL1\nMSPACE\nZOOM 1/50XP\nPSPACE\n');
  const vp = p.doc.layouts[0].viewports[0]; assert.ok(Math.abs(vp.viewHeight / vp.height - 50) < 1e-9);
});

test('COPY birden çok nokta, Dizi, Enter ile yer değiştirme; MOVE Enter — betikte ve LISP içinde, sonraki komut yutulmaz', async () => {
  const xs = (c) => c.all('CIRCLE').map((e) => [e.center.x, e.center.y, e.radius].map((v) => +v.toFixed(6)).join());
  const nl = '\n', bas = 'CIRCLE 8,0 1' + nl, son = nl + 'CIRCLE 0,0 3' + nl;
  const B = async (s) => { const c = await run(bas + s + son); assert.deepEqual(c.errs(), []); assert.equal(c.ed.tool, null); return xs(c); };
  assert.deepEqual(await B('COPY L  0,0 20,0 40,0 '), ['8,0,1', '28,0,1', '48,0,1', '0,0,3']);
  assert.deepEqual(await B('COPY L  0,0 A 3 20,0 '), ['8,0,1', '28,0,1', '48,0,1', '0,0,3']);
  assert.deepEqual(await B('COPY L  20,5 '), ['8,0,1', '28,5,1', '0,0,3']);
  assert.deepEqual(await B('MOVE L  20,5 '), ['28,5,1', '0,0,3']);
  assert.deepEqual(await B('COPY L  0,0 20,0'), ['8,0,1', '28,0,1', '0,0,3']); // sondaki Enter'sız eski betik
  const c = await run(bas);
  await c.lsp('(command "_.COPY" (entlast) "" (list 0 0) (list 20 0) (list 40 0) "")');
  assert.deepEqual(xs(c), ['8,0,1', '28,0,1', '48,0,1']);
  c.go('U'); assert.equal(xs(c).length, 1); // tek geri alma adımı
});

test('LISP dilden bağımsız sözcükler: _non nokta, -LAYER _M / _C Enter / _LW, CHPROP _LW, ZOOM _W, MIRROR _Y, TEXT _J', async () => {
  const L = async (s) => { const c = await run('CIRCLE 8,0 1'); await c.lsp(s); assert.deepEqual(c.errs(), []); assert.equal(c.ed.tool, null); return c; };
  const at = (c) => c.all('CIRCLE').map((e) => [e.center.x, e.center.y].map((v) => +v.toFixed(6) + 0));
  assert.deepEqual(at(await L('(command "_.MOVE" "_L" "" "_non" (list 0 0) "_non" (list 5 5))')), [[13, 5]]);
  assert.deepEqual(at(await L('(command "_.ROTATE" "_L" "" "_non" (list 0 0) 90)')), [[0, 8]]);
  assert.deepEqual(at(await L('(command "_.MIRROR" "_L" "" "_non" (list 0 0) "_non" (list 0 1) "_Y")')), [[-8, 0]]);
  assert.deepEqual(at(await L('(command "_.MIRROR" "_L" "" (list 0 0) (list 0 1) "_N")')), [[8, 0], [-8, 0]]);
  const la = (await L('(command "_.-LAYER" "_M" "X1" "_C" "1" "" "_LW" "0.5" "" "_OFF" "0" "")')).doc.layers; // Enter: geçerli katman
  assert.deepEqual([la.get('X1').color, la.get('X1').lw, !!la.get('0').off], ['#ff0000', 50, true]);
  const ch = (await L('(command "_.CHPROP" "_L" "" "_LA" "Q" "_LW" "0.5" "")')).last('CIRCLE');
  assert.equal(ch.layer, 'Q'); assert.ok(ch.lineweight > 0);
  const z = (await L('(command "_.ZOOM" "_W" "_non" (list 0 0) (list 10 10))')).app.renderer.view;
  assert.deepEqual([z.s, z.cx, z.cy], [60, 5, 5]);
  const tx = (await L('(command "_.TEXT" "_J" "_MC" "_non" (list 0 0) 2.5 0 "AB")')).last('TEXT');
  assert.deepEqual([tx.halign, tx.valign, tx.text], [1, 2, 'AB']);
});

test('düzenleyiciye yönlenen betik komutu belirteç başına zamanlayıcı beklemez', async () => {
  const real = globalThis.setTimeout; let n = 0;
  globalThis.setTimeout = (...a) => { n++; return real(...a); };
  try {
    const c = await run(Array(20).fill('DIMLINEAR 0,0 10,0 5,-5').join(String.fromCharCode(10)));
    assert.equal(c.all('DIMENSION').length, 20);
  } finally { globalThis.setTimeout = real; }
  assert.ok(n <= 60, `${n} zamanlayıcı`); // önce: komut başına belirteç sayısı + 1
});
