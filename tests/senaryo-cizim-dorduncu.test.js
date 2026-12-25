// Dördüncü inceleme: aynı seçenek yazılan komutta ve betikte / LISP (command …) içinde aynı sonucu verir; -LAYER geri alınabilir
import test from 'node:test';
import assert from 'node:assert/strict';
import { cizim } from './_senaryo.js';
import { SYSVARS } from '../src/sysvars.js';
import { layerMenu } from '../src/ui/menu/layermenu.js';

const near = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) <= e, `${a} ≈ ${b}`);
const run = async (s) => { const c = cizim(); await c.script(s); assert.deepEqual(c.errs(), []); return c; };
const r6 = (v) => +v.toFixed(6) + 0;
const xs = (c) => c.all('CIRCLE').map((e) => r6(e.center.x));
const DAIRE = 'CIRCLE 8,0 1\n';

test('COPY Dizi ve Sığdır: betik, LISP ve ekran aynı; tek geri alma adımı', async () => {
  assert.deepEqual(xs(await run(DAIRE + 'COPY L  0,0 A 3 20,0 \n')), [8, 28, 48]);
  assert.deepEqual(xs(await run(DAIRE + 'COPY L  0,0 _Array 3 _Fit 20,0 \n')), [8, 18, 28]);
  assert.deepEqual(xs(cizim().go('C', '8,0', '1', 'COPY', 'L', '', '0,0', 'A', '3', 'F', '20,0', '')), [8, 18, 28]);
  assert.deepEqual(xs(await run(DAIRE + 'COPY L  0,0 20,0 A 3 100,0 \n')), [8, 28, 108, 208]); // ilk kopyadan sonra
  const c = await run(DAIRE);
  await c.lsp('(command "_.COPY" (entlast) "" (list 0 0) "_A" 3 (list 20 0) "")'); assert.deepEqual(xs(c), [8, 28, 48]);
  c.go('U'); assert.deepEqual(xs(c), [8]);
  await assert.rejects(c.script('COPY L  0,0 A 1 20,0 \n'), /en az 2/);
  await assert.rejects(c.script('COPY L  0,0 A abc 20,0 \n')); assert.deepEqual(xs(c), [8]);
});

test('COPY / MOVE betikte: Geri al sonrası sürer, Enter gizli kopya bırakmaz, Enter = Yer değiştirme, Mod', async () => {
  assert.deepEqual(xs(await run(DAIRE + 'COPY L  0,0 20,0 U 40,0 \n')), [8, 48]);
  assert.deepEqual(xs(await run(DAIRE + 'COPY L  M 5,5 20,0 U \n')), [8]); // önceden (5,5) kadar kayık bir kopya kalıyordu
  assert.deepEqual(xs(await run(DAIRE + 'COPY L   5,5\n')), [8, 13]);
  assert.deepEqual(xs(await run(DAIRE + 'MOVE L   5,5\n')), [13]);
  assert.deepEqual(xs(await run(DAIRE + 'COPY L  O M D 5,5\n')), [8, 13]);
  assert.deepEqual(xs(await run(DAIRE + 'COPY L  0,0 20,0\nCOPY L  0,0 20,0\n')), [8, 28, 48]); // sondaki Enter'sız eski betik
  try { assert.deepEqual(xs(await run(DAIRE + 'COPY L  O S 0,0 20,0\nLINE 0,0 1,1 \n')), [8, 28]); assert.equal(SYSVARS.get('COPYMODE'), 1); } finally { SYSVARS.set('COPYMODE', 0); }
});

test('COPY Dizi: aşırı büyük dizi kurulmadan reddedilir', () => {
  const c = cizim().go('C', '0,0', '1', 'C', '5,0', '1', 'C', '9,0', '1', 'C', '12,0', '1', 'COPY', 'ALL', '', '0,0', 'A', '32767');
  assert.match(c.msg, /Dizi çok büyük/); assert.equal(c.all().length, 4);
});

test('ZOOM betikte: X soneksiz çarpan tam görünüme göre, kesirli çarpan, Merkez geçersiz değeri reddeder', async () => {
  const v = (c) => [c.app.renderer.view.s, c.app.renderer.view.cx, c.app.renderer.view.cy].map(r6);
  for (const z of ['ZOOM 2', 'ZOOM 1/2X', 'ZOOM S 0.5', 'ZOOM S 1/2X', 'ZOOM C 5,5 1/2X', 'ZOOM C 5,5 100', 'ZOOM D 5,5']) {
    const b = await run('LINE 0,0 100,0 \n' + z + '\n'), e = cizim().go('L', '0,0', '100,0', '', ...z.split(' '));
    assert.deepEqual(v(b), v(e), z);
  }
  const c = await run('LINE 0,0 100,0 \n'), v0 = v(c);
  await assert.rejects(c.script('ZOOM C 5,5 abc\n')); await assert.rejects(c.script('ZOOM C 5,5 0\n')); assert.deepEqual(v(c), v0);
  await c.script('ZOOM 2\nZOOM P\n'); assert.deepEqual(v(c), v0); // tek görünüm adımı
});

test('-ARRAY betikte: döndürmeden baz noktası, Baz seçeneği, 360 üstü açı, tam sayı olmayan öğe sayısı', async () => {
  const ln = (c) => c.all('LINE').map((e) => [e.startPoint.x, e.startPoint.y, e.endPoint.x, e.endPoint.y].map(r6).join());
  assert.deepEqual(ln(await run('LINE 10,0 12,0 \n-ARRAY L  P 0,0 3 180 N\n')), ['10,0,12,0', '0,10,2,10', '-10,0,-8,0']); // çizgi: başlangıç noktası
  assert.deepEqual(ln(await run('LINE 10,0 12,0 \n-ARRAY L  P B 12,0 0,0 3 180 N\n')), ['10,0,12,0', '-2,12,0,12', '-14,0,-12,0']);
  assert.deepEqual(ln(await run('LINE 10,0 12,0 \n-ARRAY L  P 0,0 4 720 Y\n')), ['10,0,12,0', '0,10,0,12', '-10,0,-12,0', '0,-10,0,-12']); // üst üste binmez
  for (const a of ['P 0,0 abc 360 30 Y', 'R 2.4 1 5']) { const c = await run('LINE 10,0 12,0 \n'); await assert.rejects(c.script(`-ARRAY L  ${a}\n`), /Tam sayı/); assert.equal(c.all().length, 1); }
});

test('CIRCLE 3P betikte: merkezin Z değeri yarıçap değildir', async () => {
  const e = (await run('CIRCLE 3P 0,0 5,5 10,0\n')).last('CIRCLE');
  near(e.center.x, 5); near(e.center.y, 0); near(e.radius, 5); assert.equal(e.center.z || 0, 0);
});

test('PLINE yayı betikte: Açı, Merkez, Yarıçap; Geri al teğeti ve genişliği geri getirir; PLINEGEN', async () => {
  const v = (c) => c.last('LWPOLYLINE').vertices.map((q) => [q.x, q.y, q.bulge || 0].map(r6));
  for (const [s, q, b] of [['A 90 20,10', [20, 10], 1], ['A 90 CE 10,5', [15, 5], 1], ['CE 10,5 15,5', [15, 5], 1], ['CE 10,5 A 90', [15, 5], 1], ['R 10 20,10', [20, 10], 1], ['A -90 20,10', [20, 10], -1]]) {
    const p = v(await run(`PLINE 0,0 10,0 A ${s} \n`)); near(p[2][0], q[0]); near(p[2][1], q[1]); near(p[1][2], b * Math.tan(Math.PI / 8)); // 90° yay
    assert.deepEqual(p, v(cizim().go('PL', '0,0', '10,0', 'A', ...s.split(' '), '')), s);
  }
  const u = 'PLINE 0,0 A 10,10 20,0 U 20,20 \n'; assert.deepEqual(v(await run(u)), v(cizim().go('PL', '0,0', 'A', '10,10', '20,0', 'U', '20,20', '')));
  const c = await run('PLINE 0,0 10,0 \n'); assert.equal(c.last().flag, 0);
  SYSVARS.set('PLINEGEN', 1, { ctx: c.eng.varCtx() }); await c.script('PLINE 0,0 10,0 \n'); assert.equal(c.last().flag, 128);
});

test('TEXT Sığdır / Hizala betikte iki nokta arasını doldurur', async () => {
  for (const [s, k] of [['J F 0,0 10,0 2.5', 'xScale'], ['J A 0,0 10,0', 'textHeight']]) {
    const a = (await run(`TEXT ${s} abc\n`)).last('TEXT'), b = cizim().go('TEXT', ...s.split(' '), 'abc', '').last('TEXT');
    near(a[k], b[k]); assert.equal(a.halign, b.halign);
  }
});

test('DONUT ters çaplar, MIRROR çakışık eksen, POLYGON kesirli kenar, INSERT 0 ölçek', async () => {
  near((await run('DONUT 10 5 0,0 \n')).last().constantWidth, 2.5);
  const c = await run('LINE 0,0 10,5 \n');
  await assert.rejects(c.script('MIRROR L  0,0 0,0 \n'), /çakışık/); await assert.rejects(c.script('POLYGON 5.5 0,0 I 10\n'), /Tam sayı/);
  await c.script('BLOCK B1 0,0 L \n'); await assert.rejects(c.script('INSERT B1 20,0 0 1 0\n'), /sıfır olamaz/); assert.equal(c.all().length, 0);
});

test('-HATCH betikte: HPDRAWORDER, ada biçimi ve HPANG (derece) ekrandakiyle ortak; Saydamlık uygulanır', async () => {
  const c = cizim(), ctx = { ctx: c.eng.varCtx() }, get = (n) => SYSVARS.get(n, c.eng.varCtx());
  const old = ['HPANG', 'HPDRAWORDER', 'HPNAME', 'HPSCALE'].map((n) => [n, get(n)]);
  try {
    SYSVARS.set('HPDRAWORDER', 3, ctx);
    await c.script('RECTANG 0,0 10,10\n-HATCH P ANSI31 1 45 S L  \n');
    assert.deepEqual(c.all().map((e) => e.type), ['HATCH', 'LWPOLYLINE']); // sınırın arkasında
    near(c.last('HATCH').patternAngle, Math.PI / 4); near(get('HPANG'), 45); assert.equal(c.last('HATCH').hatchStyle, get('HPISLANDDETECTION'));
    c.go('U'); SYSVARS.set('HPANG', 30, ctx); await c.script('-HATCH DR F P ANSI31 1  T 50 S L  \n');
    assert.equal(c.all().at(-1).type, 'HATCH'); near(c.last('HATCH').patternAngle, Math.PI / 6);
    const e = c.last('HATCH'); assert.ok(JSON.stringify(e).includes('transparency'), 'saydamlık yazılır');
  } finally { for (const [n, v] of old) SYSVARS.set(n, v, ctx); }
});

test('entnext oluşturulma sırasını izler: arkaya konan tarama entlast ile başlayan döngüde bulunur', async () => {
  const c = await run('RECTANG 0,0 10,10\n');
  assert.equal(await c.lsp('(progn (setq e (entlast)) (command "_.-HATCH" "_P" "ANSI31" 1 0 "_S" e "" "") (cdr (assoc 0 (entget (entnext e)))))'), 'HATCH');
  assert.equal(await c.lsp('(cdr (assoc 0 (entget (entnext))))'), 'LWPOLYLINE');
  assert.equal(await c.lsp('(entnext (entlast))'), null);
  await c.lsp('(command "_.DRAWORDER" (entlast) "" "_B")'); assert.equal(await c.lsp('(cdr (assoc 0 (entget (entnext))))'), 'LWPOLYLINE'); // çizim sırası entnext sırasını değiştirmez
});

test('-LAYER yazılan komutla: her değişiklik geri alınır, önceki çizim adımı yerinde kalır', () => {
  for (const q of [['C', '1', '0'], ['LW', '0.5', '0'], ['F', 'A'], ['LO', 'A'], ['OFF', 'A'], ['P', 'N', 'A'], ['TR', '50', 'A'], ['M', 'X'], ['N', 'P,Q']]) {
    const c = cizim(), L = () => JSON.stringify([...c.doc.layers.values()]); c.doc.addLayer('A'); c.go('L', '0,0', '10,0', '');
    const b = L(); c.go('-LAYER', ...q, ''); const a = L(); assert.notEqual(a, b, q.join());
    c.go('U'); assert.equal(L(), b, q.join()); assert.equal(c.all('LINE').length, 1, 'çizgi silinmez'); assert.equal(c.ed.currentLayer, '0');
    c.go('REDO'); assert.equal(L(), a, q.join());
  }
});

test('-LAYER: geçersiz ad ve harf farkıyla ikinci katman açılmaz; geçerli katmanı kapatmak onay ister; renk numarası eskimez', () => {
  const c = cizim().go('-LAYER', 'N', 'A/B', ''); assert.ok(!c.doc.layers.has('A/B')); assert.equal(c.errs().length, 1);
  c.go('-LAYER', 'M', 'DUVAR', 'M', '0', 'M', 'duvar', ''); assert.equal(c.doc.layers.size, 2); assert.equal(c.ed.currentLayer, 'DUVAR');
  c.go('-LAYER', 'S', 'duvar', ''); assert.equal(c.ed.currentLayer, 'DUVAR');
  c.go('-LAYER', 'OFF', '*', 'N', ''); assert.equal(c.doc.layers.get('DUVAR').off, false); assert.equal(c.doc.layers.get('0').off, true);
  c.go('-LAYER', 'OFF', 'DUVAR', '', ''); assert.equal(c.doc.layers.get('DUVAR').off, false); // Enter: Hayır
  c.go('-LAYER', 'OFF', 'DUVAR', 'Y', ''); assert.equal(c.doc.layers.get('DUVAR').off, true);
  const L = c.doc.layers.get('0'); L.aci = 255; c.go('-LAYER', 'C', '1', '0', ''); assert.notEqual(L.aci, 255);
  c.doc.layers.get('0').frozen = true; c.go('-LAYER', 'M', '0', ''); assert.equal(c.ed.currentLayer, 'DUVAR'); // donuk katman geçerli olmaz
});

test('-LAYER betikte: standart olmayan kalınlık en yakın geçerli değere yuvarlanır; saydamlık sınırı aşılmaz; donuk katman geçerli olmaz', async () => {
  const c = await run('-LAYER N A LW 0.33 A \n'); assert.equal(c.doc.layers.get('A').lw, 35);
  await assert.rejects(c.script('-LAYER TR 95 A \n'), /0 ile 90/); assert.equal(c.doc.layers.get('A').transparency, undefined);
  await c.script('-LAYER F A \n'); await assert.rejects(c.script('-LAYER M A \n'), /Donuk/); assert.equal(c.ed.currentLayer, '0');
});

test('yakalama bulunamadı iletisi: "Uç nokta noktası" yazılmaz', () => {
  const m = cizim().go('L', 'END', [50, 50]).msg; assert.match(m, /Uç nokta/); assert.doesNotMatch(m, /nokta noktası/);
});

test('katman menüsü -LAYER onayını kendisi yanıtlar: geçerli katmanı kapat, yalnız bunu göster (kapalıyken de)', () => {
  const c = cizim(), run = (n, k) => layerMenu(c.ed, n).find((x) => x.label === k).run(), off = (n) => c.doc.layers.get(n).off; c.doc.addLayer('A');
  run('0', 'Kapat'); assert.equal(off('0'), true); assert.equal(c.ed.tool, null);
  c.doc.layers.get('A').off = true; run('A', 'Yalnız bu katmanı göster');
  assert.deepEqual([off('A'), off('0'), c.ed.currentLayer, c.ed.tool, c.doc.layers.size], [false, true, 'A', null, 2]);
});
