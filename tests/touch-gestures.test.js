// Dokunmatik jestler (dokunmatik-jest): tanıyıcı (tek/çift dokunma, uzun bas, pinch, iptal, kalem-parmak ayrımı),
// büyüteç (yerleşim, kaynak, kalkışta yakalanan nokta), işaretçi süzgeci kaydı, editör bağlantısı ve uçtan uca süzgeç.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  GESTURE_DEFAULTS, pointerKind, toGestureEvent, createGestureRecognizer, recognize, gestureAction,
} from '../src/touch/gestures.js';
import { LOUPE_DEFAULTS, loupePlacement, loupeSource, createLoupeSession } from '../src/touch/loupe.js';
import { registry, registerPointerFilter, pointerFiltered, setSysvar, getSysvar } from '../src/ext-api.js';
import '../src/ext/touchgest.js'; // yerleşik dokunmatik süzgeci kaydeder

const read = (p) => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const T = (type, id, x, y, t, pointerType = 'touch', extra = {}) => ({ type, id, x, y, t, pointerType, button: 0, buttons: type === 'up' ? 0 : 1, ...extra });
const types = (out) => out.map((g) => g.type);
const only = (out, k) => out.filter((g) => g.type === k);

// ------------------------------------------------------------------ işaretçi türü

test('pointerKind: fare / kalem / silgi / parmak', () => {
  assert.equal(pointerKind({ pointerType: 'mouse' }), 'mouse');
  assert.equal(pointerKind({ pointerType: 'touch' }), 'touch');
  assert.equal(pointerKind({ pointerType: 'pen', button: 0, buttons: 1 }), 'pen');
  assert.equal(pointerKind({ pointerType: 'pen', button: 5, buttons: 32 }), 'eraser'); // PE3: silgi button 5 / buttons 32
  assert.equal(pointerKind({ pointerType: 'pen', button: -1, buttons: 32 }), 'eraser');
  assert.equal(pointerKind({ pointerType: '' }), 'unknown');
  assert.equal(pointerKind(null), 'unknown');
  const ev = toGestureEvent('down', { pointerId: 7, pointerType: 'touch', button: 0, buttons: 1, timeStamp: 12 }, 3, 4);
  assert.deepEqual(ev, { type: 'down', id: 7, x: 3, y: 4, t: 12, pointerType: 'touch', button: 0, buttons: 1 });
});

test('eşikler plan kabul ölçütüyle aynı: uzun bas 500 ms, < 8 px', () => {
  assert.equal(GESTURE_DEFAULTS.longPressMs, 500);
  assert.equal(GESTURE_DEFAULTS.longPressSlop, 8);
});

// ------------------------------------------------------------------ dokunma

test('tek dokunma', () => {
  const out = recognize([T('down', 1, 100, 100, 0), T('move', 1, 103, 102, 40), T('up', 1, 103, 102, 90)]);
  assert.deepEqual(types(out), ['tap']);
  assert.equal(out[0].x, 103);
  assert.equal(out[0].id, 1);
});

test('çift dokunma: süre ve mesafe içinde; yavaş ya da uzak ise iki ayrı dokunma', () => {
  const ok = recognize([T('down', 1, 100, 100, 0), T('up', 1, 100, 100, 80), T('down', 2, 110, 105, 250), T('up', 2, 110, 105, 320)]);
  assert.deepEqual(types(ok), ['tap', 'tap', 'doubletap']);
  // ikinci iniş ilk kalkıştan 300 ms'den sonra
  const slow = recognize([T('down', 1, 100, 100, 0), T('up', 1, 100, 100, 80), T('down', 2, 100, 100, 381), T('up', 2, 100, 100, 420)]);
  assert.deepEqual(types(slow), ['tap', 'tap']);
  // 24 px'ten uzak
  const far = recognize([T('down', 1, 100, 100, 0), T('up', 1, 100, 100, 80), T('down', 2, 130, 100, 200), T('up', 2, 130, 100, 260)]);
  assert.deepEqual(types(far), ['tap', 'tap']);
  // üçüncü dokunma yeni bir çift başlatır, üçlü "çift" üretmez
  const triple = recognize([
    T('down', 1, 0, 0, 0), T('up', 1, 0, 0, 50), T('down', 2, 0, 0, 150), T('up', 2, 0, 0, 200), T('down', 3, 0, 0, 300), T('up', 3, 0, 0, 350),
  ]);
  assert.equal(only(triple, 'doubletap').length, 1);
});

// ------------------------------------------------------------------ uzun bas

test('uzun bas: 500 ms ve < 8 px; 499 ms\'de yok', () => {
  const r = createGestureRecognizer();
  r.feed(T('down', 1, 50, 50, 1000));
  assert.equal(r.nextDeadline(), 1500);
  assert.deepEqual(r.tick(1499), []);
  r.feed(T('move', 1, 55, 54, 1200)); // 6,4 px — sınır içinde
  const lp = r.tick(1500);
  assert.deepEqual(types(lp), ['longpress']);
  assert.equal(lp[0].id, 1);
  assert.equal(r.mode, 'press');
  assert.deepEqual(types(r.feed(T('move', 1, 80, 60, 1600))), ['pressmove']);
  const end = r.feed(T('up', 1, 80, 60, 1700));
  assert.deepEqual(types(end), ['pressend']);
  assert.equal(end[0].x, 80);
  assert.equal(r.nextDeadline(), null);
});

test('uzun bas: 8 px\'ten fazla kayma kaydırmadır, uzun bas olmaz', () => {
  const out = recognize([T('down', 1, 0, 0, 0), T('move', 1, 9, 0, 100), T('move', 1, 20, 0, 200), { type: 'tick', t: 600 }, T('up', 1, 20, 0, 700)]);
  assert.deepEqual(types(out), ['panstart', 'pan', 'pan', 'panend']);
  assert.equal(only(out, 'pan')[0].dx, 9);
  assert.equal(only(out, 'pan')[1].dx, 11);
  // tam 8 px uzun basa engel değil (< 8 px kabul ölçütü sınırı: 8 px tap/uzun bas eşiği)
  const edge = recognize([T('down', 1, 0, 0, 0), T('move', 1, 7.9, 0, 100), { type: 'tick', t: 500 }, T('up', 1, 7.9, 0, 520)]);
  assert.deepEqual(types(edge), ['longpress', 'pressend']);
});

test('uzun bas: tick gelmese de kalkışta süre dolmuşsa uzun bas + bırakış (dokunma değil)', () => {
  const r = createGestureRecognizer();
  r.feed(T('down', 1, 10, 10, 0));
  const out = r.feed(T('up', 1, 10, 10, 650));
  assert.deepEqual(types(out), ['longpress', 'pressend']);
  // recognize() olaydan önce dolmuş zaman aşımını kendisi işler
  assert.deepEqual(types(recognize([T('down', 1, 0, 0, 0), T('move', 1, 1, 1, 520), T('up', 1, 1, 1, 560)])), ['longpress', 'pressmove', 'pressend']);
});

// ------------------------------------------------------------------ pinch ve çok parmak

test('pinch: başlangıç, ölçek, merkez kayması, bitiş; dokunma üretmez', () => {
  const out = recognize([
    T('down', 1, 100, 100, 0), T('down', 2, 200, 100, 20),
    T('move', 2, 300, 100, 60), // d 100 → 200
    T('move', 1, 0, 100, 100), // d 200 → 300
    T('up', 1, 0, 100, 200), T('up', 2, 300, 100, 210),
  ]);
  assert.deepEqual(types(out), ['pinchstart', 'pinch', 'pinch', 'pinchend']);
  const [p1, p2] = only(out, 'pinch');
  assert.equal(p1.scale, 2); assert.equal(p1.ds, 2); assert.equal(p1.dx, 50);
  assert.equal(p2.scale, 3); assert.equal(p2.ds, 1.5); assert.equal(p2.cx, 150);
  assert.equal(only(out, 'pinchend')[0].scale, 3);
  assert.equal(only(out, 'tap').length, 0);
});

test('iki ve üç parmakla dokunma; kayma ya da uzun süre varsa yok', () => {
  const two = recognize([T('down', 1, 100, 100, 0), T('down', 2, 160, 100, 30), T('up', 1, 101, 100, 150), T('up', 2, 160, 101, 170)]);
  assert.deepEqual(types(two), ['pinchstart', 'pinchend', 'twofingertap']);
  assert.equal(only(two, 'twofingertap')[0].x, 130);
  const three = recognize([
    T('down', 1, 0, 0, 0), T('down', 2, 50, 0, 10), T('down', 3, 100, 0, 20),
    T('up', 1, 0, 0, 150), T('up', 2, 50, 0, 160), T('up', 3, 100, 0, 170),
  ]);
  assert.equal(only(three, 'threefingertap').length, 1);
  assert.equal(only(three, 'twofingertap').length, 0);
  const moved = recognize([T('down', 1, 100, 100, 0), T('down', 2, 160, 100, 30), T('move', 2, 200, 100, 80), T('up', 1, 100, 100, 150), T('up', 2, 200, 100, 170)]);
  assert.equal(only(moved, 'twofingertap').length, 0);
  const slow = recognize([T('down', 1, 100, 100, 0), T('down', 2, 160, 100, 30), T('up', 1, 100, 100, 300), T('up', 2, 160, 100, 400)]);
  assert.equal(only(slow, 'twofingertap').length, 0);
});

test('kaydırma sırasında ikinci parmak: kaydırma biter, pinch başlar', () => {
  const out = recognize([T('down', 1, 0, 0, 0), T('move', 1, 30, 0, 50), T('down', 2, 100, 0, 80), T('up', 1, 30, 0, 200), T('up', 2, 100, 0, 210)]);
  assert.deepEqual(types(out), ['panstart', 'pan', 'panend', 'pinchstart', 'pinchend']);
});

// ------------------------------------------------------------------ iptal (WCAG 2.5.2)

test('iptal: pointercancel dokunma / uzun bas eylemini üretmez', () => {
  const a = recognize([T('down', 1, 0, 0, 0), T('cancel', 1, 0, 0, 100)]);
  assert.deepEqual(types(a), ['cancel']);
  const b = recognize([T('down', 1, 0, 0, 0), { type: 'tick', t: 500 }, T('cancel', 1, 0, 0, 600)]);
  assert.deepEqual(types(b), ['longpress', 'presscancel', 'cancel']);
  assert.equal(only(b, 'pressend').length, 0);
  // iptal edilen dokunma çift dokunmanın ilk yarısı sayılmaz
  const c = recognize([T('down', 1, 0, 0, 0), T('up', 1, 0, 0, 50), T('down', 2, 0, 0, 100), T('cancel', 2, 0, 0, 120), T('down', 3, 0, 0, 200), T('up', 3, 0, 0, 230)]);
  assert.equal(only(c, 'doubletap').length, 0);
  // pinch sırasında iptal: kalan parmak çok parmaklı dokunma üretmez
  const d = recognize([T('down', 1, 0, 0, 0), T('down', 2, 50, 0, 10), T('cancel', 1, 0, 0, 50), T('up', 2, 50, 0, 60)]);
  assert.equal(only(d, 'twofingertap').length, 0);
});

test('iptal: uzun bas sırasında ikinci parmak büyüteci iptal eder (presscancel, pressend yok)', () => {
  const out = recognize([T('down', 1, 0, 0, 0), { type: 'tick', t: 500 }, T('down', 2, 80, 0, 600), T('up', 1, 0, 0, 700), T('up', 2, 80, 0, 710)]);
  assert.deepEqual(types(out), ['longpress', 'presscancel', 'pinchstart', 'pinchend']);
});

// ------------------------------------------------------------------ kalem-parmak ayrımı

test('kalem değerken parmak reddedilir (avuç reddi); kalem jest üretmez', () => {
  const r = createGestureRecognizer();
  assert.deepEqual(r.feed(T('down', 9, 10, 10, 0, 'pen')), []);
  assert.equal(r.penActive(5), true);
  assert.deepEqual(types(r.feed(T('down', 1, 300, 300, 10))), ['rejected']);
  assert.deepEqual(types(r.feed(T('move', 1, 320, 300, 30))), ['rejected']);
  assert.deepEqual(types(r.feed(T('up', 1, 320, 300, 60))), ['rejected']);
  assert.equal(r.isRejected(1), false, 'kalkışta ret kaydı silinir');
  r.feed(T('up', 9, 10, 10, 100, 'pen'));
  // kalkıştan sonra penGraceMs (300) boyunca da red
  assert.deepEqual(types(r.feed(T('down', 2, 300, 300, 250))), ['rejected']);
  r.feed(T('up', 2, 300, 300, 260));
  // süre geçti: parmak yeniden kabul
  r.feed(T('down', 3, 300, 300, 500));
  assert.deepEqual(types(r.feed(T('up', 3, 300, 300, 550))), ['tap']);
  // kalemin kendisi tap üretmez (editörde fare gibi işlenir)
  assert.deepEqual(recognize([T('down', 5, 0, 0, 0, 'pen'), T('up', 5, 0, 0, 50, 'pen')]), []);
  // fare hiç izlenmez
  assert.deepEqual(recognize([T('down', 1, 0, 0, 0, 'mouse'), T('up', 1, 0, 0, 50, 'mouse')]), []);
});

test('parmak jesti sürerken kalem değerse jest iptal edilir (avuç)', () => {
  const out = recognize([T('down', 1, 0, 0, 0), { type: 'tick', t: 500 }, T('down', 9, 50, 50, 600, 'pen'), T('up', 1, 0, 0, 700)]);
  assert.deepEqual(types(out), ['longpress', 'presscancel', 'cancel', 'rejected']);
  assert.deepEqual(out[2].ids, [1]);
  assert.equal(out[2].reason, 'pen');
});

test('avuç reddi kapatılabilir', () => {
  const out = recognize([T('down', 9, 0, 0, 0, 'pen'), T('down', 1, 300, 300, 10), T('up', 1, 300, 300, 60)], { palmRejection: false });
  assert.deepEqual(types(out), ['tap']);
});

// ------------------------------------------------------------------ eylem kararı

test('gestureAction: çift dokunma, uzun bas, çok parmak', () => {
  const base = { tool: false, hit: false, dtap: 1, multiTap: 1 };
  assert.equal(gestureAction({ type: 'doubletap' }, { ...base, hit: true }), 'edit');
  assert.equal(gestureAction({ type: 'doubletap' }, base), 'fit');
  assert.equal(gestureAction({ type: 'doubletap' }, { ...base, dtap: 2 }), 'zoomin');
  assert.equal(gestureAction({ type: 'doubletap' }, { ...base, dtap: 0 }), null);
  assert.equal(gestureAction({ type: 'doubletap' }, { ...base, tool: true }), null);
  assert.equal(gestureAction({ type: 'longpress' }, { ...base, tool: true }), 'loupe');
  assert.equal(gestureAction({ type: 'longpress' }, { ...base, hit: true }), 'toggle-select');
  assert.equal(gestureAction({ type: 'longpress' }, base), 'loupe');
  assert.equal(gestureAction({ type: 'twofingertap' }, base), 'undo');
  assert.equal(gestureAction({ type: 'threefingertap' }, base), 'redo');
  assert.equal(gestureAction({ type: 'twofingertap' }, { ...base, tool: true }), null, 'araçta geri al aracı iptal ederdi');
  assert.equal(gestureAction({ type: 'twofingertap' }, { ...base, multiTap: 0 }), null);
  assert.equal(gestureAction({ type: 'tap' }, base), null);
});

// ------------------------------------------------------------------ büyüteç

test('loupePlacement: parmağın üstünde; üstte yer yoksa yanda; kenarlara kırpılır', () => {
  const a = loupePlacement({ x: 200, y: 400, viewW: 800, viewH: 600 });
  assert.equal(a.side, 'above');
  assert.equal(a.top, 400 - LOUPE_DEFAULTS.offset - LOUPE_DEFAULTS.size);
  assert.equal(a.left, 200 - LOUPE_DEFAULTS.size / 2);
  assert.ok(a.top + a.size <= 400, 'büyüteç parmağın altına girmez');
  const b = loupePlacement({ x: 700, y: 60, viewW: 800, viewH: 600 });
  assert.equal(b.side, 'left');
  assert.ok(b.left + b.size <= 700, 'sağ yarıda parmağın solunda');
  const c = loupePlacement({ x: 50, y: 60, viewW: 800, viewH: 600 });
  assert.equal(c.side, 'right');
  assert.ok(c.left >= 50);
  const d = loupePlacement({ x: 2, y: 400, viewW: 800, viewH: 600 });
  assert.equal(d.left, LOUPE_DEFAULTS.margin);
  assert.ok(LOUPE_DEFAULTS.size >= 2 * 44);
});

test('loupeSource: merkez korunur, tuval sınırında kırpılır, dpr uygulanır', () => {
  const s = loupeSource({ x: 400, y: 300, size: 120, zoom: 2, dpr: 2, canvasW: 800, canvasH: 600 });
  // yarı genişlik 120 / (2·2) = 30 CSS px → kaynak (370, 270) CSS = (740, 540) cihaz px, 60 CSS = 120 cihaz px
  assert.deepEqual(s, { sx: 740, sy: 540, sw: 120, sh: 120, dx: 0, dy: 0, dw: 120, dh: 120 });
  const e = loupeSource({ x: 10, y: 10, size: 120, zoom: 2, dpr: 1, canvasW: 800, canvasH: 600 });
  assert.equal(e.sx, 0); assert.equal(e.sw, 40); assert.equal(e.dx, 40); assert.equal(e.dw, 80);
  // merkez (10,10) → hedefte 40 + (10 − 0)·2 = 60 = size/2
  assert.equal(e.dx + (10 - e.sx) * 2, 60);
  assert.equal(loupeSource({ x: -500, y: -500, size: 120, zoom: 2, canvasW: 800, canvasH: 600 }), null);
});

test('büyüteç: parmak kalkınca YAKALANAN nokta konur (ham parmak konumu değil)', () => {
  // yakalama: 10'luk ızgara + (100, 100) yakınında uç nokta
  const snap = (sx, sy) => (Math.hypot(sx - 100, sy - 100) < 12 ? [100, 100] : [Math.round(sx / 10) * 10, Math.round(sy / 10) * 10]);
  const L = createLoupeSession({ snap, mode: 'place', bounds: { w: 800, h: 600 } });
  assert.deepEqual(L.start(1, 50, 50), [50, 50]);
  assert.equal(L.active, true);
  assert.deepEqual(L.move(91, 96), [100, 100]);
  assert.deepEqual(L.end(93, 95), { action: 'place', point: [100, 100] });
  assert.equal(L.active, false);
  assert.deepEqual(L.end(93, 95), { action: 'none' }, 'ikinci kalkış etkisiz');
  // tuval dışında kalkış iptaldir (2.5.2)
  const C = createLoupeSession({ snap, bounds: { w: 800, h: 600 } });
  C.start(1, 790, 300);
  assert.deepEqual(C.end(820, 300), { action: 'cancel' });
  // açıkça iptal
  const X = createLoupeSession({ snap });
  X.start(1, 10, 10);
  assert.deepEqual(X.cancel(), { action: 'cancel' });
  assert.deepEqual(X.cancel(), { action: 'none' });
  // inceleme kipi nokta koymaz
  const I = createLoupeSession({ snap, mode: 'inspect' });
  I.start(1, 10, 10);
  assert.deepEqual(I.end(12, 12), { action: 'none' });
});

// ------------------------------------------------------------------ süzgeç kaydı ve editör bağlantısı

test('registerPointerFilter: sıra, tüketme, çıkış, hatalı süzgeç', () => {
  const before = registry.pointerFilters.length;
  const calls = [];
  const offA = registerPointerFilter((type) => { calls.push('a:' + type); return false; }, { order: 10 });
  const offB = registerPointerFilter((type) => { calls.push('b:' + type); return type === 'down'; }, { order: -10 });
  const offC = registerPointerFilter(() => { throw new Error('bozuk'); }, { order: -20 });
  const warn = console.warn; console.warn = () => {};
  try {
    // yerleşik dokunmatik süzgeç (order 0) fare olayını tüketmez
    assert.equal(pointerFiltered('down', { pointerType: 'mouse', pointerId: 1 }, {}), true);
    assert.deepEqual(calls, ['b:down'], 'küçük order önce; ilk true kazanır; hatalı süzgeç atlanır');
    calls.length = 0;
    assert.equal(pointerFiltered('move', { pointerType: 'mouse', pointerId: 1 }, {}), false);
    assert.deepEqual(calls, ['b:move', 'a:move']);
  } finally { console.warn = warn; offA(); offB(); offC(); }
  assert.equal(registry.pointerFilters.length, before);
  assert.throws(() => registerPointerFilter(null));
});

test('editör: dört işaretçi olayı da süzgeçten geçer; ext-api ekle-çık bloğu', () => {
  const ed = read('src/editor.js');
  assert.match(ed, /import \{ registry as EXT, pointerFiltered(?:, \w+)* \} from '\.\/ext-api\.js'/);
  for (const [ev, type] of [['pointerdown', 'down'], ['pointermove', 'move'], ['pointerup', 'up'], ['pointercancel', 'cancel']]) {
    assert.match(ed, new RegExp(`addEventListener\\('${ev}', pf\\('${type}'`), ev);
  }
  const api = read('src/ext-api.js');
  const i = api.indexOf('// --- Dalga 4: dokunmatik-jest ---');
  assert.ok(i > api.indexOf('// --- Dalga 4: collab-model ---'), 'blok dosya sonunda');
  assert.match(api.slice(i), /export function registerPointerFilter/);
});

// ------------------------------------------------------------------ uçtan uca süzgeç (sahte editör)

function fakeEd({ tool = null, hits = [] } = {}) {
  const ed = {
    pointers: new Map(), drag: null, tool, sel: new Set(), cursor: [0, 0], snap: null, canvas: {},
    local: (e) => [e.clientX, e.clientY],
    r: {
      W: 800, H: 600, dpr: 1,
      toWorld: (x, y) => [x, y], toScreen: (x, y) => [x, y], request() {}, requestOverlay() {},
      panBy(dx, dy) { ed.panned.push([dx, dy]); }, zoomAt(x, y, f) { ed.zoomed.push(f); }, zoomExtents() { ed.fit++; },
    },
    tol: (px) => px,
    hitCandidates: (x, y, tol) => hits.filter((h) => Math.hypot(h.x - x, h.y - y) <= tol).map((h) => ({ id: h.id })),
    updateCursor(sx, sy) { ed.cursor = [Math.round(sx / 10) * 10, Math.round(sy / 10) * 10]; ed.snap = { k: 'node' }; },
    point() { return [...ed.cursor]; },
    app: { message() {}, onCursor() {}, editEntity: (id) => ed.edited.push(id) },
    selectionChanged() {}, run: (c) => ed.ran.push(c),
    panned: [], zoomed: [], fit: 0, edited: [], ran: [],
  };
  return ed;
}
const PE = (id, x, y, pointerType = 'touch', extra = {}) => ({ pointerId: id, clientX: x, clientY: y, pointerType, button: 0, buttons: 1, timeStamp: 0, ...extra });

test('ekran dönüşü ölçüm sırasında eski dokunuşu bırakır, yeni dokunuşta araç çalışır', async () => {
  const { cancelTouchForRotation, touchPointerFilter } = await import('../src/ext/touchgest.js');
  const points = [];
  const ed = fakeEd({ tool: { onPoint: (p) => points.push(p) } });
  cancelTouchForRotation();
  touchPointerFilter('down', PE(1, 100, 120), ed);
  ed.pointers.set(1, [100, 120]);
  ed.drag = { kind: 'touchtool' };
  cancelTouchForRotation();
  assert.equal(ed.pointers.size, 0);
  assert.equal(ed.drag, null);
  touchPointerFilter('up', PE(1, 120, 100), ed);
  assert.deepEqual(points, []);
  assert.equal(touchPointerFilter('down', PE(2, 20, 30), ed), false);
  touchPointerFilter('cancel', PE(2, 20, 30), ed);
});
const tick = () => new Promise((r) => setTimeout(r, 5));

test('süzgeç: fare ve normal parmak dokunuşu editöre gider', () => {
  const ed = fakeEd();
  assert.equal(pointerFiltered('down', PE(1, 10, 10, 'mouse'), ed), false);
  assert.equal(pointerFiltered('down', PE(2, 10, 10), ed), false);
  assert.equal(pointerFiltered('up', PE(2, 10, 10), ed), false);
});

test('süzgeç: çift dokunma nesnede düzenler, boşta sığdırır; iki parmakla dokunma geri alır', async () => {
  const ed = fakeEd({ hits: [{ id: 42, x: 100, y: 100 }] });
  for (const id of [11, 12]) { pointerFiltered('down', PE(id, 101, 100), ed); pointerFiltered('up', PE(id, 101, 100), ed); }
  await tick();
  assert.deepEqual(ed.edited, [42]);
  await new Promise((r) => setTimeout(r, GESTURE_DEFAULTS.doubleTapMs + 20)); // önceki çiftten ayrılsın
  for (const id of [13, 14]) { pointerFiltered('down', PE(id, 400, 400), ed); pointerFiltered('up', PE(id, 400, 400), ed); }
  await tick();
  assert.equal(ed.fit, 1);
  pointerFiltered('down', PE(21, 300, 300), ed); pointerFiltered('down', PE(22, 360, 300), ed);
  pointerFiltered('up', PE(21, 300, 300), ed); pointerFiltered('up', PE(22, 360, 300), ed);
  await tick();
  assert.deepEqual(ed.ran, ['U']);
});

test('süzgeç: VCLOUPE=1 araçta büyüteç; kalkışta yakalanan nokta araca verilir, editör olayı görmez', async () => {
  const placed = [];
  const ed = fakeEd({ tool: { name: 'line', onPoint: (p) => placed.push(p) } });
  const prev = getSysvar('VCLOUPE');
  setSysvar('VCLOUPE', 1);
  try {
    assert.equal(pointerFiltered('down', PE(31, 50, 50), ed), true);
    assert.equal(pointerFiltered('move', PE(31, 63, 77), ed), true);
    assert.equal(pointerFiltered('up', PE(31, 64, 76), ed), true);
    assert.deepEqual(placed, [[60, 80]], 'ham (64, 76) değil, yakalanan (60, 80)');
    // ikinci parmak iptal eder: nokta konmaz, yakınlaştırma bizde
    assert.equal(pointerFiltered('down', PE(32, 100, 100), ed), true);
    assert.equal(pointerFiltered('down', PE(33, 200, 100), ed), true);
    pointerFiltered('move', PE(33, 300, 100), ed);
    pointerFiltered('up', PE(32, 100, 100), ed); pointerFiltered('up', PE(33, 300, 100), ed);
    assert.equal(placed.length, 1);
    assert.deepEqual(ed.zoomed, [2]);
    await tick();
    assert.deepEqual(ed.ran, [], 'araçta çok parmakla dokunma geri almaz');
  } finally { setSysvar('VCLOUPE', prev ?? 0); }
});

test('süzgeç: kalem görülünce parmak yalnız gezinir, kalem değerken avuç yok sayılır', () => {
  const placed = [];
  const ed = fakeEd({ tool: { name: 'line', onPoint: (p) => placed.push(p) } });
  // kalem editöre gider
  assert.equal(pointerFiltered('down', PE(90, 10, 10, 'pen'), ed), false);
  // kalem değerken parmak (avuç) tüketilir
  assert.equal(pointerFiltered('down', PE(41, 400, 400), ed), true);
  assert.equal(pointerFiltered('up', PE(41, 400, 400), ed), true);
  assert.equal(pointerFiltered('up', PE(90, 10, 10, 'pen'), ed), false);
  // kalem kalktı ve süre geçti varsayımı yerine: kalem kipi parmağı her durumda gezinmeye ayırır
  return new Promise((resolve) => setTimeout(() => {
    assert.equal(pointerFiltered('down', PE(42, 100, 100), ed), true);
    assert.equal(pointerFiltered('move', PE(42, 140, 100), ed), true);
    assert.equal(pointerFiltered('up', PE(42, 140, 100), ed), true);
    assert.equal(placed.length, 0, 'parmak nokta koymaz');
    assert.ok(ed.panned.length >= 1, 'parmak kaydırır');
    // pointercancel her zaman editöre de gider (kendi temizliği için)
    pointerFiltered('down', PE(43, 100, 100), ed);
    assert.equal(pointerFiltered('cancel', PE(43, 100, 100), ed), false);
    setSysvar('VCTOUCHPEN', 0);
    try { assert.equal(pointerFiltered('down', PE(44, 100, 100), ed), false, 'VCTOUCHPEN=0: parmak yine editöre'); pointerFiltered('up', PE(44, 100, 100), ed); }
    finally { setSysvar('VCTOUCHPEN', 1); }
    resolve();
  }, GESTURE_DEFAULTS.penGraceMs + 30));
});

// ------------------------------------------------------------------ inceleme düzeltmeleri

const busyWait = (ms) => { const end = performance.now() + ms; while (performance.now() < end) { /* ana iş parçacığı meşgul */ } };
// Önceki sınama kalem gördü (kalem kipi modül durumunda kalır); bu sınamalar parmağı kalem kipi dışında sınar.
const noPen = (fn) => async () => { setSysvar('VCTOUCHPEN', 0); try { await fn(); } finally { setSysvar('VCTOUCHPEN', 1); } };

test('süzgeç: zamanlayıcı geç kalıp parmak 500 ms sonra kalkarsa tam bir nokta konur, büyüteç açık kalmaz', noPen(async () => {
  const placed = [];
  const ed = fakeEd({ tool: { name: 'line', onPoint: (p) => placed.push(p) } });
  assert.equal(pointerFiltered('down', PE(51, 64, 76), ed), false, 'araçta normal dokunuş editöre gider');
  busyWait(GESTURE_DEFAULTS.longPressMs + 20); // setTimeout çalışamaz
  assert.equal(pointerFiltered('up', PE(51, 64, 76), ed), true);
  assert.deepEqual(placed, [[60, 80]], 'yakalanan nokta bir kez konur');
  await new Promise((r) => setTimeout(r, 20));
  // büyüteç açık kalsaydı bu parmak onun tarafından yutulurdu; normal dokunuş yine editöre gitmeli
  assert.equal(pointerFiltered('down', PE(52, 300, 300), ed), false, 'büyüteç asılı kalmadı');
  assert.equal(pointerFiltered('up', PE(52, 300, 300), ed), false);
  assert.equal(placed.length, 1);
}));

test('süzgeç: VCLOUPE=1 ve geç kalkış: büyüteç noktayı koyar, ikinci büyüteç açılmaz', noPen(async () => {
  const placed = [];
  const ed = fakeEd({ tool: { name: 'line', onPoint: (p) => placed.push(p) } });
  const prev = getSysvar('VCLOUPE');
  setSysvar('VCLOUPE', 1);
  try {
    assert.equal(pointerFiltered('down', PE(53, 50, 50), ed), true);
    busyWait(GESTURE_DEFAULTS.longPressMs + 20);
    let started = 0;
    ed.app.onCursor = () => { started++; }; // startLoupe imleci bildirir; kalkışta yeni büyüteç açılmamalı
    assert.equal(pointerFiltered('up', PE(53, 51, 49), ed), true);
    assert.deepEqual(placed, [[50, 50]]);
    assert.equal(started, 0, 'kalkışta ikinci büyüteç açılmadı');
  } finally { setSysvar('VCLOUPE', prev ?? 0); }
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(pointerFiltered('down', PE(54, 300, 300), ed), false, 'büyüteç asılı kalmadı');
  pointerFiltered('up', PE(54, 300, 300), ed);
  assert.equal(placed.length, 1);
}));

test('süzgeç: editör parmağı kaydırmaya çevirdiyse uzun bas seçimi değiştirmez', noPen(async () => {
  const ed = fakeEd({ hits: [{ id: 7, x: 107, y: 100 }] });
  pointerFiltered('down', PE(55, 100, 100), ed);
  ed.drag = { kind: 'pan', last: [107, 100] }; // editör > 6 px'te kaydırmaya geçti (src/editor.js onMove)
  pointerFiltered('move', PE(55, 107, 100), ed); // tanıyıcı için hâlâ < 8 px
  await new Promise((r) => setTimeout(r, GESTURE_DEFAULTS.longPressMs + 40));
  assert.equal(ed.sel.size, 0, 'nesne seçime eklenmedi');
  assert.equal(ed.drag?.kind, 'pan', 'editörün kaydırması sürer');
  assert.equal(pointerFiltered('up', PE(55, 107, 100), ed), false, 'kalkış editöre gider');
}));

test('Esc büyüteci iptal ederken yayılımı durdurur (komut sürer); seçim sayısı tn() ile', () => {
  const src = read('src/ext/touchgest.js');
  assert.match(src, /e\.key !== 'Escape' \|\| !loupe\) return;\s*e\.stopImmediatePropagation\(\)/);
  assert.match(src, /tn\('Seçim: \{n\} nesne \(uzun bas: ekle \/ çıkar\)', ed\.sel\.size\)/);
  const en = JSON.parse(read('src/locales/en/w4b-dokunmatik-jest.json'));
  assert.deepEqual(Object.keys(en['Seçim: {n} nesne (uzun bas: ekle / çıkar)']), ['one', 'other']);
});
