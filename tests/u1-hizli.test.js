// Ü1.1 + Ü1.6 (ürünleşme planı §8.1): Boşluk = Enter, sağ tık = Enter/tekrar (SHORTCUTMENU), büyük/küçük harf duyarsız
// komutlar, "Z ↵ E ↵" tehlikesi (ZOOM seçenekleri), son komutu tekrarlama, Esc temiz durum (PLINE, betik), AutoCAD
// varsayılanları (Ortho/Polar), yaylı polylinede END/MID, sistem değişkeni adını komut satırına yazma.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { Editor, resolveCommand, isKnownCommand, parseZoomInput } from '../src/editor.js';
import { spaceSubmits, F_KEYS, exclusiveOrthoPolar, rightClickAction, SCM } from '../src/cmdkeys.js';
import { polySnapPts, tess } from '../src/geometry.js';
import { SYSVARS } from '../src/sysvars.js';
import { CommandEngine } from '../src/cmdengine.js';

const near = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;
const line = (x1, y1, x2, y2) => ({ type: 'LINE', layer: '0', colorIndex: 256, startPoint: { x: x1, y: y1 }, endPoint: { x: x2, y: y2 } });

/** Gerçek Editor; tuval/çizici taklit (görünüm işlemleri kaydedilir) */
function mkEditor(doc = new CadDocument()) {
  const calls = [];
  const renderer = {
    canvas: { addEventListener() {} }, selection: new Set(), view: { s: 1, cx: 0, cy: 0 }, W: 800, H: 600,
    viewRect: () => [-10, -10, 110, 70], toScreen: (x, y) => [x, y], toWorld: (x, y) => [x, y],
    request() {}, requestOverlay() {},
    zoomExtents() { calls.push(['ext']); this.view = { cx: 50, cy: 30, s: 2 }; },
    zoomBox(b, pad) { calls.push(['box', b, pad]); this.view = { cx: (b[0] + b[2]) / 2, cy: (b[1] + b[3]) / 2, s: 3 }; },
  };
  const msgs = [], prompts = [];
  const app = { renderer, doc, message: (m, err) => msgs.push([m, !!err]), prompt: (p) => prompts.push(p), onTool() {} };
  const ed = new Editor(app);
  return { ed, doc, renderer, calls, msgs, prompts, app };
}

// ---------------------------------------------------------------- Boşluk = Enter
test('Boşluk = Enter: komut ve değer gönderilir; LISP ifadesi ve boşluk kabul eden metin isteminde boşluk yazılır', () => {
  assert.equal(spaceSubmits('L'), true);
  assert.equal(spaceSubmits('line'), true);
  assert.equal(spaceSubmits('100,50'), true);
  assert.equal(spaceSubmits(''), true, 'boş: Enter (son komutu tekrarla)');
  assert.equal(spaceSubmits('   '), true);
  assert.equal(spaceSubmits('(command "LINE"'), false, 'LISP ifadesi');
  assert.equal(spaceSubmits('  (setq a'), false);
  assert.equal(spaceSubmits('Pano A', { spaces: true }), false, 'getstring T');
  assert.equal(spaceSubmits('E', { name: 'zoom' }), true, 'seçenek sözcüğü');
});

test('getstring T istemi aracı .spaces taşır; düz istem taşımaz', async () => {
  const { ed } = mkEditor();
  const p = ed.ask('string', 'Ad:', null, { spaces: true });
  assert.equal(ed.tool.spaces, true);
  ed.input('Pano A');
  assert.equal(await p, 'Pano A');
  const q = ed.ask('string', 'Kod:');
  assert.equal(ed.tool.spaces, false);
  ed.input('X1');
  assert.equal(await q, 'X1');
  const r = ed.ask('point', 'Nokta:');
  assert.equal(!!ed.tool.spaces, false);
  ed.input('1,2');
  assert.deepEqual(await r, [1, 2, 0]);
});

// ---------------------------------------------------------------- F tuşları, Ortho/Polar
test('F tuşları: AutoCAD eşlemesi; Ortho ve Polar birbirini kapatır', () => {
  assert.deepEqual({ ...F_KEYS }, { F3: 'osnap', F7: 'grid', F8: 'ortho', F9: 'snap', F10: 'polar', F11: 'otrack', F12: 'dyn' });
  assert.deepEqual(exclusiveOrthoPolar({ ortho: false, polar: true }, 'ortho', true), { ortho: true, polar: false });
  assert.deepEqual(exclusiveOrthoPolar({ ortho: true, polar: false }, 'polar', true), { ortho: false, polar: true });
  assert.deepEqual(exclusiveOrthoPolar({ ortho: true, polar: false }, 'ortho', false), { ortho: false, polar: false });
  assert.deepEqual(exclusiveOrthoPolar({ ortho: false, polar: true }, 'polar', false), { ortho: false, polar: false });
});

// ---------------------------------------------------------------- sağ tık
test('sağ tık (SHORTCUTMENU): 0 her yerde Enter; menü bitleri; süreye bağlı kip', () => {
  for (const st of [{}, { tool: true }, { selection: true }, { tool: true, options: true }]) assert.equal(rightClickAction(0, st), 'enter');
  assert.equal(rightClickAction(SCM.DEFAULT, {}), 'menu');
  assert.equal(rightClickAction(SCM.DEFAULT, { selection: true }), 'enter');
  assert.equal(rightClickAction(SCM.EDIT, { selection: true }), 'menu');
  assert.equal(rightClickAction(SCM.COMMAND, { tool: true }), 'menu');
  assert.equal(rightClickAction(SCM.COMMAND_OPTIONS, { tool: true }), 'enter', 'seçeneksiz istem');
  assert.equal(rightClickAction(SCM.COMMAND_OPTIONS, { tool: true, options: true }), 'menu');
  assert.equal(rightClickAction(11, { tool: true, options: false }), 'enter', 'AutoCAD varsayılanı 11: seçeneksiz komutta Enter');
  assert.equal(rightClickAction(16, { pressMs: null }), 'defer');
  assert.equal(rightClickAction(16, { pressMs: 120, duration: 250 }), 'enter');
  assert.equal(rightClickAction(16, { pressMs: 400, duration: 250 }), 'menu');
});

test('Editor sağ tık: varsayılan Enter (boşta son komut); süreye bağlı kipte bırakınca karar; menü yoksa Enter', () => {
  const { ed, app } = mkEditor();
  let n = 0;
  ed.enter = () => { n++; };
  ed.rightClick({ pointerId: 1 }, null);
  assert.equal(n, 1);
  SYSVARS.set('SHORTCUTMENU', 16);
  try {
    ed.rightClick({ pointerId: 1 }, null);
    assert.equal(n, 1, 'basılırken karar yok');
    assert.ok(ed._rcDown);
    ed.rightClick({ pointerId: 1 }, 50);
    assert.equal(n, 2, 'hızlı tık = Enter');
    let menu = 0;
    app.canvasMenu = () => { menu++; return true; };
    ed.rightClick({ pointerId: 1 }, 900);
    assert.equal(menu, 1, 'uzun basış = menü');
    assert.equal(n, 2);
    app.canvasMenu = () => false; // menü gösterilemedi → Enter
    ed.rightClick({ pointerId: 1 }, 900);
    assert.equal(n, 3);
  } finally { SYSVARS.set('SHORTCUTMENU', 0); }
});

// ---------------------------------------------------------------- büyük/küçük harf, takma adlar
test('komut adları büyük/küçük harf duyarsız; Z/ZOOM seçenekli, ZE kapsam, P/PAN kaydır', () => {
  assert.equal(resolveCommand('PAN'), 'pan');
  assert.equal(resolveCommand('Pan'), 'pan');
  assert.equal(resolveCommand('p'), 'pan');
  assert.equal(resolveCommand('Line'), 'line');
  assert.equal(resolveCommand('PLINE'), 'pline');
  assert.equal(resolveCommand('Z'), 'zoom');
  assert.equal(resolveCommand('zoom'), 'zoom');
  assert.equal(resolveCommand('ZE'), 'zoomext');
  assert.equal(resolveCommand('zoomext'), 'zoomext');
  assert.equal(resolveCommand('ZOOMEXT'), 'zoomext', 'iç ad büyük harfle de');
  assert.equal(resolveCommand('DIMLIN'), 'dimlin');
  assert.equal(resolveCommand('symbol:VC_Priz'), 'symbol:VC_Priz', 'değer kısmı korunur');
  assert.equal(resolveCommand('BILINMEYEN'), 'BILINMEYEN');
  assert.ok(isKnownCommand('erase') && isKnownCommand('zoom') && isKnownCommand('gc:HOR'));
  assert.ok(!isKnownCommand('cancel') && !isKnownCommand('BILINMEYEN') && !isKnownCommand(''));
  const { ed } = mkEditor();
  ed.run('PAN');
  assert.equal(ed.tool?.name, 'pan');
  ed.cancel();
  ed.run('LiNe');
  assert.equal(ed.tool?.name, 'line');
});

// ---------------------------------------------------------------- "Z ↵ E ↵" tehlikesi
test('"Z ↵ E ↵": ZOOM Kapsam olur, seçili nesneler silinmez', () => {
  const doc = new CadDocument();
  doc.addEntities('x', [line(0, 0, 10, 0), line(0, 5, 10, 5)]);
  const { ed, calls, renderer } = mkEditor(doc);
  for (const id of doc.order) renderer.selection.add(id);
  ed.input('Z');
  assert.equal(ed.tool?.name, 'zoom');
  ed.input('E');
  assert.deepEqual(calls, [['ext']]);
  assert.equal(ed.tool, null);
  assert.equal(doc.items.size, 2, 'ERASE çalışmadı');
  assert.equal(renderer.selection.size, 2, 'seçim korunur');
  // küçük harf ve Türkçe tam sözcük
  ed.input('z'); ed.input('kapsam');
  assert.equal(calls.length, 2);
  ed.input('ZOOM'); ed.input('a');
  assert.equal(calls.length, 3);
});

test('istem içinde komut adı yazmak etkin komutu değiştirmez (ÇİZGİ\'de "E" silmez)', () => {
  const doc = new CadDocument();
  doc.addEntities('x', [line(0, 0, 10, 0)]);
  const { ed, msgs, renderer } = mkEditor(doc);
  renderer.selection.add(doc.order[0]);
  ed.run('L');
  ed.input('E');
  assert.equal(ed.tool?.name, 'line', 'komut sürer');
  assert.equal(doc.items.size, 1);
  assert.ok(msgs.at(-1)[1], 'hata iletisi');
  ed.input('0,0'); ed.input('10,10'); ed.enter();
  assert.equal(doc.items.size, 2);
  ed.run('PAN'); ed.input('L'); // girdi beklemeyen KAYDIR'da yazılan komut çalışır
  assert.equal(ed.tool?.name, 'line');
});

test('ZOOM seçenekleri: pencere, nX, Önceki, Merkez, Nesne, Enter; girdi ayrıştırma', () => {
  assert.deepEqual(parseZoomInput('E'), { opt: 'extents' });
  assert.deepEqual(parseZoomInput('w'), { opt: 'window' });
  assert.deepEqual(parseZoomInput('önceki'), { opt: 'previous' });
  assert.deepEqual(parseZoomInput('2x'), { scale: 2, rel: true });
  assert.deepEqual(parseZoomInput('0,5X'), { scale: 0.5, rel: true });
  assert.deepEqual(parseZoomInput('2xp'), { scale: 2, rel: true });
  assert.deepEqual(parseZoomInput('3'), { scale: 3, rel: false });
  assert.deepEqual(parseZoomInput('1.5'), { scale: 1.5, rel: false });
  assert.equal(parseZoomInput('1,5'), null, 'virgüllü sayı X soneki olmadan nokta (x,y) sayılır');
  assert.equal(parseZoomInput('Q'), null);
  assert.equal(parseZoomInput('-2x'), null);

  const doc = new CadDocument();
  doc.addEntities('x', [line(10, 10, 20, 30)]);
  const { ed, renderer, calls } = mkEditor(doc);
  renderer.view = { cx: 0, cy: 0, s: 1 };
  ed.run('ZOOM');
  ed.tool.onPoint([0, 0]); ed.tool.onPoint([40, 20]); // tıklanan iki köşe = pencere
  assert.deepEqual(calls.at(-1), ['box', [0, 0, 40, 20], 0]);
  assert.equal(ed.tool, null);
  ed.run('Z'); ed.input('2x');
  assert.equal(renderer.view.s, 6);
  ed.run('Z'); ed.input('P');
  assert.deepEqual(renderer.view, { cx: 20, cy: 10, s: 3 }, 'Önceki: bir önceki görünüm');
  ed.run('Z'); ed.input('P');
  assert.deepEqual(renderer.view, { cx: 0, cy: 0, s: 1 });
  ed.run('Z'); ed.input('C'); ed.tool.onPoint([5, 5]); ed.input('100');
  assert.deepEqual(renderer.view, { cx: 5, cy: 5, s: 6 }, 'yükseklik 100 → s = H / 100');
  ed.run('Z'); ed.input('W'); ed.input('1,1'); ed.input('3,5');
  assert.deepEqual(calls.at(-1), ['box', [1, 1, 3, 5], 0]);
  ed.run('Z'); ed.input('O');
  assert.equal(ed.tool?.name, 'zoom', 'seçim yokken Nesne: nesne seçme istemi');
  renderer.selection.add(doc.order[0]); // Ü1.3: nesne seçilir, Enter ile yakınlaşılır (AutoCAD)
  ed.enter();
  assert.deepEqual(calls.at(-1), ['box', [10, 10, 20, 30], undefined]);
  ed.run('Z'); ed.enter();
  assert.equal(ed.tool?.realtime, 'zoom', 'Enter: gerçek zamanlı yakınlaştırma');
  ed.enter();
  assert.equal(ed.tool, null, 'gerçek zamanlıdan Enter ile çıkılır');
});

// ---------------------------------------------------------------- son komutu tekrarlama
test('boşta Enter son komutu tekrarlar (ERASE, U, ZOOM dahil); ESC ve bilinmeyen ad son komutu bozmaz', () => {
  const doc = new CadDocument();
  doc.addEntities('x', [line(0, 0, 10, 0), line(0, 5, 10, 5), line(0, 9, 10, 9)]);
  const { ed, renderer } = mkEditor(doc);
  renderer.selection.add(doc.order[0]);
  ed.run('E');
  assert.equal(doc.items.size, 2);
  assert.equal(ed.lastCommand, 'erase');
  ed.input('ESC');
  assert.equal(ed.lastCommand, 'erase', 'ESC takma adı');
  ed.input('XYZBILINMEYEN');
  assert.equal(ed.lastCommand, 'erase', 'bilinmeyen komut');
  ed.enter(); // seçim yok: "Nesneleri seçin" istemi
  assert.equal(ed.pendingCommand, 'erase');
  renderer.selection.add(doc.order[0]);
  ed.enter(); // seçimi bitirir → silinir
  assert.equal(doc.items.size, 1);
  ed.run('U');
  assert.equal(doc.items.size, 2);
  ed.enter(); // U tekrarı
  assert.equal(doc.items.size, 3);
  ed.run('Z'); ed.input('E');
  ed.enter();
  assert.equal(ed.tool?.name, 'zoom', 'ZOOM tekrarlanır');
});

test('"Nesneleri seçin" isteminde seçim boşken Enter komutu bitirir (son komut tekrarlanmaz)', () => {
  const doc = new CadDocument();
  doc.addEntities('x', [line(0, 0, 10, 0)]);
  const { ed, prompts } = mkEditor(doc);
  ed.lastCommand = 'line';
  ed.run('M');
  assert.equal(ed.pendingCommand, 'move');
  ed.enter();
  assert.equal(ed.pendingCommand, null);
  assert.equal(ed.tool, null, 'LINE başlamadı');
  assert.equal(prompts.at(-1), 'Komut:');
});

// ---------------------------------------------------------------- Esc
test('Esc: PLINE çizilen parçaları korur; tek noktada nesne oluşmaz; seçim ve istem temizlenir', () => {
  const doc = new CadDocument();
  const { ed, renderer, prompts } = mkEditor(doc);
  ed.run('PL'); ed.input('0,0'); ed.input('10,0'); ed.input('10,10');
  ed.cancel();
  assert.equal(doc.items.size, 1);
  const e = doc.items.get(doc.order[0]).e;
  assert.equal(e.type, 'LWPOLYLINE');
  assert.equal(e.vertices.length, 3);
  assert.equal(ed.tool, null);
  ed.run('PL'); ed.input('5,5');
  ed.cancel();
  assert.equal(doc.items.size, 1, 'tek nokta: nesne yok');
  renderer.selection.add(doc.order[0]);
  ed.cancel();
  assert.equal(renderer.selection.size, 0);
  assert.equal(prompts.at(-1), 'Komut:');
});

test('Esc çalışan betiği keser; motor durumu sıfırlanır', async () => {
  let calls = 0, eng = null;
  eng = new CommandEngine({ doc: new CadDocument(), editor: {}, app: {}, evalLisp: async () => { calls++; if (calls === 3) eng.abort(); return null; } });
  assert.equal(eng.running, false);
  eng.abort(); // çalışmıyorken etkisiz
  const toks = Array.from({ length: 50 }, () => ({ lisp: '(princ)' }));
  await assert.rejects(eng.run(toks), (err) => err.lispCancel === true);
  assert.equal(calls, 3);
  assert.equal(eng.running, false);
  calls = -100;
  await eng.run([{ lisp: '(princ)' }]); // sonraki betik normal çalışır
  assert.equal(calls, -99);
});

// ---------------------------------------------------------------- yaylı polyline END/MID
test('yaylı polyline: END her köşede, MID yay parçasında yayın ortası (tek yay parçası olsa da)', () => {
  // (0,0) → (10,0) düz, (10,0) → (10,10) yarım daire (bulge 1), (10,10) → (0,10) düz
  const pl = { type: 'LWPOLYLINE', layer: '0', colorIndex: 256, flag: 0, vertices: [{ x: 0, y: 0 }, { x: 10, y: 0, bulge: 1 }, { x: 10, y: 10 }, { x: 0, y: 10 }] };
  const doc = new CadDocument();
  doc.addEntities('x', [pl]);
  const { ed } = mkEditor(doc);
  const it = doc.items.get(doc.order[0]);
  const snaps = ed.snapsOf(it);
  const ends = snaps.filter((s) => s.k === 'end').map((s) => [s.x, s.y]);
  const mids = snaps.filter((s) => s.k === 'mid').map((s) => [s.x, s.y]);
  assert.deepEqual(ends, [[0, 0], [10, 0], [10, 10], [0, 10]], 'ara köşeler de END');
  assert.equal(mids.length, 3);
  assert.deepEqual(mids[0], [5, 0]);
  assert.ok(near(mids[1][0], 15) && near(mids[1][1], 5), `yay ortası ${mids[1]}`); // bulge 1 (CCW): sağa (+x) şişer
  assert.deepEqual(mids[2], [5, 10]);
});

test('polySnapPts: kapalı polyline, eksi bulge, matris dönüşümü; düz polylinede ilkel işaretsiz kalır', () => {
  const v = [{ x: 0, y: 0, bulge: -1 }, { x: 0, y: 10 }, { x: -5, y: 5 }];
  const sn = polySnapPts(v, true);
  assert.equal(sn.length, (3 + 3) * 3);
  // (0,0)→(0,10), bulge -1 (CW): yön +y, sola (−x) şişer → ortası (−5, 5)
  assert.ok(near(sn[9], -5) && near(sn[10], 5) && sn[11] === 1, String(sn.slice(9, 12)));
  // kapanış parçası (-5,5)→(0,0) düz: orta (-2,5; 2,5)
  assert.deepEqual(sn.slice(15, 18), [-2.5, 2.5, 1]);
  const moved = polySnapPts(v, true, [2, 0, 0, 2, 100, 200]); // 2× ölçek + öteleme
  assert.deepEqual(moved.slice(0, 3), [100, 200, 0]);
  assert.ok(near(moved[9], 90) && near(moved[10], 210));
  // tess: yaylı polyline ilkeli sn taşır, düz polyline taşımaz
  const out = [];
  tess({ type: 'LWPOLYLINE', layer: '0', vertices: [{ x: 0, y: 0, bulge: 0.5 }, { x: 10, y: 0 }] }, { m: [1, 0, 0, 1, 0, 0], depth: 0 }, out);
  assert.ok(Array.isArray(out[0].sn) && out[0].sn.length === 9);
  const out2 = [];
  tess({ type: 'LWPOLYLINE', layer: '0', vertices: [{ x: 0, y: 0 }, { x: 10, y: 0 }] }, { m: [1, 0, 0, 1, 0, 0], depth: 0 }, out2);
  assert.equal(out2[0].sn, undefined);
});

// ---------------------------------------------------------------- Ü1.6 sistem değişkeni adı
test('sistem değişkeni adı komut satırına yazılır: "Yeni değer <geçerli>", Enter değiştirmez, hata istemde kalır', () => {
  const { ed, msgs, prompts } = mkEditor();
  ed.input('shortcutmenu');
  assert.equal(ed.tool?.name, 'sysvar');
  assert.match(prompts.at(-1), /SHORTCUTMENU .*<0>/);
  ed.input('99');
  assert.ok(msgs.at(-1)[1], 'aralık dışı: hata');
  assert.equal(ed.tool?.name, 'sysvar', 'istem sürer');
  ed.input('16');
  assert.equal(SYSVARS.get('SHORTCUTMENU'), 16);
  assert.equal(ed.tool, null);
  assert.equal(ed.lastCommand, 'SHORTCUTMENU');
  ed.input('SHORTCUTMENU'); ed.enter();
  assert.equal(SYSVARS.get('SHORTCUTMENU'), 16, 'Enter: değişmez');
  SYSVARS.set('SHORTCUTMENU', 0);
  ed.input('DWGNAME');
  assert.equal(ed.tool, null, 'salt okunur: yalnız değer');
  assert.match(msgs.at(-1)[0], /DWGNAME = /);
});

test('çizim yardımcısı değişkenleri: POLARANG, ORTHOMODE ↔ Polar, AUTOSNAP, DYNMODE, GRIDMODE', () => {
  const { ed, renderer, app } = mkEditor();
  let changed = 0;
  app.onDraftingChange = () => { changed++; };
  SYSVARS.bindContext({ editor: ed, app, doc: app.doc });
  try {
    ed.polarInc = 90; ed.polar = true; ed.ortho = false; ed.otrack = true; ed.dyn = true;
    assert.equal(SYSVARS.get('POLARANG'), 90);
    ed.input('POLARANG'); ed.input('45');
    assert.equal(ed.polarInc, 45);
    assert.throws(() => SYSVARS.set('POLARANG', 0));
    assert.equal(SYSVARS.get('AUTOSNAP'), 63);
    ed.input('ORTHOMODE'); ed.input('1');
    assert.equal(ed.ortho, true);
    assert.equal(ed.polar, false, 'Ortho açılınca Polar kapanır');
    assert.equal(SYSVARS.get('AUTOSNAP'), 63 - 8);
    SYSVARS.set('AUTOSNAP', 63);
    assert.equal(ed.polar, true);
    assert.equal(ed.ortho, false, 'Polar açılınca Ortho kapanır');
    SYSVARS.set('AUTOSNAP', 39);
    assert.equal(ed.polar, false); assert.equal(ed.otrack, false);
    SYSVARS.set('DYNMODE', -3);
    assert.equal(ed.dyn, false);
    assert.equal(SYSVARS.get('DYNMODE'), -3);
    SYSVARS.set('DYNMODE', 0);
    assert.equal(ed.dyn, false);
    assert.equal(SYSVARS.get('DYNMODE'), 0, 'Ü1.5: 0 her şeyi kapatır (AutoCAD)');
    SYSVARS.set('DYNMODE', 3);
    assert.equal(ed.dyn, true);
    SYSVARS.set('GRIDMODE', 1);
    assert.equal(renderer.showGrid, true);
    assert.equal(ed.snapMode, false, 'Ü1.8: F7/GRIDMODE yalnız görüntü; yakalama F9/SNAPMODE');
    assert.equal(SYSVARS.get('GRIDMODE'), 1);
    assert.ok(changed >= 6, `durum düğmeleri yenilendi (${changed})`);
  } finally { SYSVARS.bindContext(null); }
});

test('kullanıcı kapsamlı yerleşik değişken depo sonradan bağlanınca geri yüklenir', () => {
  const mem = new Map([['voltcad.sysvars', JSON.stringify({ SHORTCUTMENU: 16, SHORTCUTMENUDURATION: 99999 })]]);
  const storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
  try {
    SYSVARS.attachStorage(storage);
    assert.equal(SYSVARS.get('SHORTCUTMENU'), 16);
    assert.equal(SYSVARS.get('SHORTCUTMENUDURATION'), 250, 'geçersiz kayıt: varsayılan');
    SYSVARS.set('SHORTCUTMENU', 0);
    assert.equal(JSON.parse(mem.get('voltcad.sysvars')).SHORTCUTMENU, 0);
  } finally { SYSVARS.attachStorage(null); SYSVARS.set('SHORTCUTMENU', 0); }
});
