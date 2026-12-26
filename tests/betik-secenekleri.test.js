// Betik / LISP (command …): seçenekli çizim komutları düzenleyicinin gerçek komutuyla aynı sonucu verir (src/cmdline/scriptroute.js)
import test from 'node:test';
import assert from 'node:assert/strict';
import { cizim } from './_senaryo.js';
import { makeAttdef } from '../src/block/core.js';
import { needsEditorCommand } from '../src/cmdline/scriptroute.js';
import { SYSVARS } from '../src/sysvars.js';
import '../src/ext/cmdparity4.js'; // FILLMODE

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

test('betikte FILL, yazılan komut gibi FILLMODE değerini değiştirir', async () => {
  const c = cizim();
  for (const [s, v] of [['FILL OFF\n', 0], ['_.FILL _ON\n', 1], ['FILL 0\n', 0], ['FILL \nLINE 0,0 1,1 \n', 0]]) { // Enter geçerli değeri korur
    await c.script(s);
    assert.equal(SYSVARS.get('FILLMODE'), v, s);
  }
  SYSVARS.set('FILLMODE', 1);
});
