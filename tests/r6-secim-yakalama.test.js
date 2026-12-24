// r6 — seçim ve çizim yardımcıları: yakalama doğruluğu (blok, büyük koordinat, UCS), pencereden modele yakalama, iç içe
// FROM/M2P/süzgeç, alan başına UCS, izometrik kip, SELECT, kilitli katman, grup vurgusu.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as S from '../src/snaps.js';
import * as DF from '../src/draftframe.js';
import { CadDocument } from '../src/document.js';
import { Editor } from '../src/editor.js';
import { SYSVARS } from '../src/sysvars.js';
import { __osnap, osnapAt } from '../src/ext/osnap.js';
import { cyclePlane, parsePlane, isoMenuItems } from '../src/ext/isodraft.js';
import '../src/ext/selectcmd.js';
import * as SEL from '../src/selection.js';
import { Lisp, show } from '../src/lisp.js';

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} ≠ ${b}`);
const nearP = (p, q, eps = 1e-9) => { near(p[0], q[0], eps); near(p[1], q[1], eps); };
const UP = { x: 0, y: 0, z: 1 };
const P = (x, y) => ({ x, y, z: 0 });
const B = { layer: '0', colorIndex: 256 };
const L = (x1, y1, x2, y2, o) => ({ type: 'LINE', ...B, startPoint: P(x1, y1), endPoint: P(x2, y2), ...o });
const C = (x, y, radius, o) => ({ type: 'CIRCLE', ...B, center: P(x, y), radius, extrusionDirection: UP, ...o });
const EL = (x, y, mx, my, axisRatio, startAngle, endAngle) => ({ type: 'ELLIPSE', ...B, center: P(x, y), majorAxisEndPoint: P(mx, my), axisRatio, startAngle, endAngle, extrusionDirection: UP });

function mk(ents = [], doc = new CadDocument()) {
  const r = {
    canvas: { addEventListener() {}, focus() {} }, selection: new Set(), view: { s: 1, cx: 0, cy: 0 }, W: 800, H: 600,
    viewRect: () => [-400, -300, 400, 300], toScreen: (x, y) => [x, y], toWorld: (x, y) => [x, y], request() {}, requestOverlay() {},
  };
  const msgs = [];
  const app = { renderer: r, doc, message: (m, e) => msgs.push([m, !!e]), prompt() {}, onTool() {}, inLayout: false };
  const ed = new Editor(app);
  ed.polar = false; ed.otrack = false;
  if (ents.length) doc.addEntities('t', ents);
  return { ed, doc, app, r, msgs };
}
const pointTool = (got) => ({ name: 'test', prompt: 'Nokta:', pts: [], onPoint(p) { got.push([p[0], p[1]]); } });
const only = (ed, k) => { ed.snapFilter = (x) => x === k; };
const ctx = (ed) => ({ ctx: { editor: ed, app: ed.app, doc: ed.doc } });

test('END: tam daire ve tam elipste uç nokta yoktur; açık yay, elips yayı ve spline vardır', () => {
  const { ed } = mk([C(0, 0, 10), EL(100, 0, 20, 0, 0.5, 0, Math.PI * 2), EL(200, 0, 20, 0, 0.5, 0, Math.PI)]);
  ed.tool = pointTool([]); only(ed, 'end');
  assert.equal(ed.findSnap(10, 0.2, 2), null);
  assert.equal(ed.findSnap(120, 0.2, 2), null);
  nearP([ed.findSnap(220, 0.2, 2).x, ed.findSnap(220, 0.2, 2).y], [220, 0]);
});

test('MID: yay ortası kesin; elips yayında yay uzunluğunun yarısı; kapalı polylinede köşede sahte orta nokta yok', () => {
  const { ed } = mk([
    { type: 'ARC', ...B, center: P(0, 0), radius: 1000, startAngle: 0.1, endAngle: 1.234567, extrusionDirection: UP },
    EL(5000, 0, 200, 0, 0.5, 0, Math.PI),
    { type: 'LWPOLYLINE', ...B, flag: 1, vertices: [[0, -100], [40, -100], [40, -60], [0, -60]].map(([x, y]) => ({ x, y })) },
  ]);
  ed.tool = pointTool([]); only(ed, 'mid');
  const a = (0.1 + 1.234567) / 2, m = ed.findSnap(1000 * Math.cos(a) + 1, 1000 * Math.sin(a), 5);
  nearP([m.x, m.y], [1000 * Math.cos(a), 1000 * Math.sin(a)], 1e-9);
  const e = ed.findSnap(5001, 100, 5); nearP([e.x, e.y], [5000, 100], 1e-6);
  const far = ed.findSnap(0, -100, 3); // köşede orta nokta yok; kenarın gerçek ortası uzaktan önerilir
  assert.ok(far.far); assert.ok([[20, -100], [0, -80]].some(([x, y]) => x === far.x && y === far.y));
  assert.ok(ed.findSnap(0, -80, 3), 'kapanış kenarının ortası');
});

test('büyük koordinat (UTM): T kesişimi, yay ucuna değen doğru ve teğet bulunur', () => {
  const ox = 487654.321, oy = 4512345.678;
  let miss = 0;
  for (let i = 0; i < 200; i++) {
    const a = i * 0.1234, b = a + 0.3 + (i % 17) * 0.15, r = 3.7 + i * 0.013;
    const p = [ox + r * Math.cos(a), oy + r * Math.sin(a)];
    const arc = { t: 'arc', c: [ox, oy], r, a0: S.normA(a), a1: S.normA(a) + 1, full: false };
    const far = [p[0] + 5 * Math.cos(b), p[1] + 5 * Math.sin(b)];
    if (!S.shapeIntersections({ t: 'seg', a: far, b: p, inf: 0 }, arc).some((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < 1e-6)) miss++;
    const T = [-Math.sin(a), Math.cos(a)], tl = { t: 'seg', a: [p[0] - 9 * T[0], p[1] - 9 * T[1]], b: [p[0] + 9 * T[0], p[1] + 9 * T[1]], inf: 0 };
    if (!S.shapeIntersections(tl, { t: 'arc', c: [ox, oy], r, a0: 0, a1: Math.PI * 2, full: true }).length) miss++;
  }
  assert.equal(miss, 0);
});

test('INT: değen elips ve daire (çift kök)', () => {
  const e = { t: 'ell', c: [0, 0], m: [10, 0], ratio: 0.5, u0: 0, u1: Math.PI * 2, full: true };
  const q = S.shapeIntersections(e, { t: 'arc', c: [0, 9], r: 4, a0: 0, a1: Math.PI * 2, full: true });
  assert.ok(q.some((p) => Math.hypot(p[0], p[1] - 5) < 1e-4), JSON.stringify(q));
});

test('QUA: etkin UCS ile döner; döndürülmüş bloktaki dairenin çeyrekleri blokla döner', () => {
  const doc = new CadDocument();
  doc.addBlock?.('D', [C(0, 0, 10)]) ?? doc.blocks.set('D', { name: 'D', basePoint: P(0, 0), entities: [C(0, 0, 10)] });
  const { ed } = mk([C(0, 0, 100), { type: 'INSERT', ...B, name: 'D', insertionPoint: P(500, 0), xScale: 1, yScale: 1, zScale: 1, rotation: Math.PI / 6, extrusionDirection: UP }], doc);
  ed.tool = pointTool([]); only(ed, 'quad');
  assert.ok(ed.findSnap(100, 1, 5));
  const a = Math.PI / 6;
  const b = ed.findSnap(500 + 10 * Math.cos(a), 10 * Math.sin(a) + 0.2, 1);
  assert.ok(b); nearP([b.x, b.y], [500 + 10 * Math.cos(a), 10 * Math.sin(a)], 1e-9);
  ed.setUcs({ o: [0, 0], a });
  const q = ed.findSnap(100 * Math.cos(a), 100 * Math.sin(a) + 1, 5);
  assert.ok(q); nearP([q.x, q.y], [100 * Math.cos(a), 100 * Math.sin(a)], 1e-9);
  const w = ed.findSnap(100, 0, 5); // WCS çeyreği değil; en yakın UCS çeyreği uzaktan önerilir
  assert.ok(w.far); assert.ok(Math.abs(w.y) > 1);
});

test('blok içinde kapalı katmandaki geometri yakalanmaz', () => {
  const doc = new CadDocument();
  doc.addLayer('GIZLI');
  const ents = [L(0, 0, 10, 0, { layer: 'GIZLI' }), L(0, 5, 10, 5)];
  doc.blocks.set('K', { name: 'K', basePoint: P(0, 0), entities: ents });
  const { ed } = mk([{ type: 'INSERT', ...B, name: 'K', insertionPoint: P(0, 0), xScale: 1, yScale: 1, zScale: 1, rotation: 0, extrusionDirection: UP }], doc);
  ed.tool = pointTool([]); only(ed, 'end');
  assert.ok(ed.findSnap(10, 0, 1));
  doc.layers.get('GIZLI').visible = false; doc.layers.get('GIZLI').off = true;
  assert.equal(ed.findSnap(10, 0, 1), null);
  assert.ok(ed.findSnap(10, 5, 1));
});

test('pafta: görünüm penceresinden modele END/CEN/INT; ölçek, donuk katman, çerçeve ve pencere sınırı', () => {
  const doc = new CadDocument();
  doc.addLayer('F');
  const { ed, app, r } = mk([L(1000, 1000, 1100, 1000), L(1050, 950, 1050, 1050), C(1080, 1040, 10), L(1000, 1080, 1100, 1080, { layer: 'F' })], doc);
  const vp = { viewportCenter: P(200, 150), width: 100, height: 100, displayCenter: P(1050, 1020), viewHeight: 200, frozenLayers: [] };
  app.inLayout = true; r.layout = { paperDoc: new CadDocument(), viewports: [vp] };
  Object.defineProperty(ed, 'doc', { get: () => r.layout.paperDoc });
  ed.tool = pointTool([]);
  const paper = (x, y) => [200 + (x - 1050) / 2, 150 + (y - 1020) / 2];
  const at = (k, x, y) => { only(ed, k); const p = paper(x, y), s = ed.findSnap(p[0] + 0.3, p[1] + 0.2, 2); return s && [s.x, s.y]; };
  nearP(at('end', 1100, 1000), paper(1100, 1000));
  nearP(at('int', 1050, 1000), paper(1050, 1000));
  only(ed, 'center'); const c = paper(1090, 1040), s = ed.findSnap(c[0], c[1], 1); nearP([s.x, s.y], paper(1080, 1040));
  nearP(at('end', 1000, 1080), paper(1000, 1080));
  vp.frozenLayers = ['F']; assert.equal(at('end', 1000, 1080), null, 'pencerede donuk'); vp.frozenLayers = [];
  only(ed, 'end'); const cr = ed.findSnap(150.4, 100.3, 2); nearP([cr.x, cr.y], [150, 100]);
  assert.equal(ed.findSnap(...paper(1160, 1000), 2), null, 'pencere dışı');
});

test('FROM içinde M2P, M2P içinde .X süzgeci: dıştaki zincir düşmez', () => {
  const { ed } = mk(), got = [];
  const tl = pointTool(got); ed.tool = tl; ed.inputHook = (s) => __osnap.inputHook(ed, s);
  const say = (s) => assert.equal(ed.inputHook(s), true, s);
  say('FROM'); say('M2P'); tl.onPoint([0, 0]); tl.onPoint([10, 20]); // baz (5, 10)
  assert.deepEqual(tl.base(), [5, 10]);
  tl.onPoint(ed.parsePoint('@1,2'));
  assert.deepEqual(got, [[6, 12]]);
  say('M2P'); tl.onPoint([0, 0]); say('.X'); tl.onPoint([8, 99]); tl.onPoint([77, 4]); // ikinci nokta (8, 4)
  assert.deepEqual(got[1], [4, 2]);
});

test('nokta süzgeçleri UCS koordinatını alır', () => {
  const { ed } = mk(), got = [];
  const tl = pointTool(got); ed.tool = tl; ed.inputHook = (s) => __osnap.inputHook(ed, s);
  ed.setUcs({ o: [100, 0], a: Math.PI / 2 }); // UCS X = dünya Y
  ed.inputHook('.X'); tl.onPoint([3, 40]); tl.onPoint([70, -9]); // UCS x = 40; UCS y = 30
  nearP(got[0], [70, 40]);
});

test('UCS her alana özgüdür: paftada model UCS’si uygulanmaz, dosyaya model UCS’si yazılır', () => {
  const { ed, app, doc } = mk(), paper = new CadDocument();
  let cur = doc; Object.defineProperty(ed, 'doc', { get: () => cur });
  ed.setUcs({ o: [10, 10], a: 0 });
  cur = paper; app.inLayout = true; ed.restoreUcs();
  assert.equal(ed.ucs, null); assert.deepEqual(ed.parsePoint('1,2'), [1, 2]);
  ed.setUcs({ o: [5, 0], a: 0 });
  assert.deepEqual(ed.modelUcs(), { o: [10, 10], a: 0 });
  cur = doc; app.inLayout = false; ed.restoreUcs();
  assert.deepEqual(ed.ucs, { o: [10, 10], a: 0 });
});

test('izometrik: düğüm yakalaması en yakın düğümü verir (kaba kuvvetle karşılaştırma)', () => {
  const c30 = Math.sqrt(3) / 2;
  for (let n = 0; n < 500; n++) {
    const q = [Math.sin(n * 12.9898) * 60, Math.cos(n * 78.233) * 60], s = DF.isoSnap(q, 10);
    let best = Infinity;
    for (let i = -10; i <= 10; i++) for (let j = -14; j <= 14; j++) best = Math.min(best, Math.hypot(i * 10 * c30 - q[0], j * 10 + i * 5 - q[1]));
    near(Math.hypot(s[0] - q[0], s[1] - q[1]), best, 1e-9);
  }
});

test('izometrik: Ortho etkin düzlemin eksenlerine oturur, doğrudan mesafe o yönde; F5 düzlemi değiştirir', () => {
  const { ed, msgs } = mk();
  ed.tool = { ...pointTool([]), base: () => [0, 0] }; ed.osnap = false; ed.ortho = true;
  SYSVARS.set('SNAPSTYL', 1, ctx(ed)); SYSVARS.set('SNAPISOPAIR', 1, ctx(ed));
  ed.updateCursor(100, 50); near(Math.atan2(ed.cursor[1], ed.cursor[0]), Math.PI / 6);
  nearP(ed.parsePoint('20'), [20 * Math.cos(Math.PI / 6), 10]);
  ed.updateCursor(5, 100); near(Math.abs(Math.sin(Math.atan2(ed.cursor[1], ed.cursor[0]))), 0.5); // üstte 90° yok
  cyclePlane(ed); // → sağ
  assert.equal(SYSVARS.get('SNAPISOPAIR', { editor: ed }), 2);
  near(ed.cursor[0], 0); assert.ok(msgs.at(-1)[0].length);
  cyclePlane(ed); assert.equal(ed.isoPair, 0);
  assert.equal(parsePlane('Üst'), 1); assert.equal(parsePlane('_Right'), 2); assert.equal(parsePlane('x'), null);
  assert.equal(isoMenuItems(ed).length, 4);
});

test('SNAPANG / SNAPBASE: ızgara yakalaması ve ızgara çizgileri döner; ızgara çizgileri düğümlerden geçer', () => {
  const { ed } = mk();
  SYSVARS.set('SNAPANG', 45, ctx(ed)); SYSVARS.set('SNAPBASE', '3,4', ctx(ed));
  const h = Math.SQRT1_2 * 10;
  nearP(DF.frameSnap(ed, [3 + h + 0.4, 4 + h - 0.3]), [3 + h, 4 + h]);
  for (const iso of [0, 1]) {
    ed.snapStyl = iso; ed.snapAng = iso ? 0 : ed.snapAng;
    const lines = DF.gridLines(DF.gridFrameOf(ed), 10, 10, [-50, -50, 50, 50]), n = DF.frameSnap(ed, [21, 17]);
    const on = lines.filter(([a, b, c, d]) => Math.abs((c - a) * (n[1] - b) - (d - b) * (n[0] - a)) / Math.hypot(c - a, d - b) < 1e-9);
    assert.equal(on.length, 2);
  }
  assert.deepEqual(DF.gridLines(DF.gridFrameOf(ed), 1e-9, 1e-9, [-50, -50, 50, 50]), []);
});

test('izometrik daire: her düzlemde eksen doğrultularındaki yarıçap r olur', () => {
  for (const p of [0, 1, 2]) {
    const ed = { snapStyl: 1, isoPair: p }, g = DF.isoCircle(ed, 10), M = Math.hypot(...g.major), am = Math.atan2(g.major[1], g.major[0]);
    for (const a of DF.ISO_AXES[p]) near(1 / Math.hypot(Math.cos(a - am) / M, Math.sin(a - am) / (M * g.ratio)), 10);
  }
});

test('ELLIPSE Isocircle: yalnız izometrik kipte; yarıçap yazılır', () => {
  const { ed, doc } = mk();
  ed.snapStyl = 1; ed.isoPair = 1;
  ed.run('ELLIPSE'); ed.input('I'); ed.input('0,0'); ed.input('10');
  const e = [...doc.items.values()].at(-1)?.e;
  assert.equal(e?.type, 'ELLIPSE'); near(e.majorAxisEndPoint.x, 10 * Math.sqrt(1.5)); near(e.axisRatio, 1 / Math.sqrt(3));
});

test('SELECT: seçer, PICKADD 2 iken seçili bırakır; Önceki kümeye yazar', () => {
  const { ed, doc } = mk([L(0, 0, 100, 0), L(0, 50, 100, 50)]), ids = [...doc.items.keys()];
  ed.run('SELECT'); SEL.pickAt(ed, [50, 0]); ed.enter();
  assert.deepEqual([...ed.sel], [ids[0]]);
  ed.sel.clear(); ed.run('MOVE'); ed.input('P');
  assert.deepEqual([...ed.sel], [ids[0]]);
  ed.cancel(true);
  SYSVARS.set('PICKADD', 1);
  try { ed.sel.clear(); ed.run('SELECT'); SEL.pickAt(ed, [50, 50]); ed.enter(); assert.equal(ed.sel.size, 0); assert.deepEqual(ed.prevSel.ids, [ids[1]]); } finally { SYSVARS.set('PICKADD', 2); }
});

test('kilitli katman: tıklama pencere başlatmaz, neden söylenir; pencere seçiminde sayılır; vurguda kilit simgesi', () => {
  const doc = new CadDocument(); doc.addLayer('K');
  const { ed, msgs } = mk([L(0, 0, 100, 0, { layer: 'K' }), L(0, 50, 100, 50)], doc);
  doc.layers.get('K').locked = true;
  SEL.updateHover(ed, [50, 0]); assert.equal(ed.hoverLocked, true); assert.equal(ed.r.hover, null);
  SEL.pickAt(ed, [50, 0]); assert.ok(!SEL.windowActive(ed)); assert.match(msgs.at(-1)[0], /kilitli/);
  ed.run('SELECT'); SEL.applyWindow(ed, [-10, -10], [200, 100]);
  assert.equal(ed.sel.size, 1); assert.match(msgs.at(-1)[0], /^1 nesne kilitli/);
  ed.cancel(true);
});

test('grup vurgusu: tık grubun tümünü seçecekse tümü vurgulanır', () => {
  const { ed, doc } = mk([L(0, 0, 100, 0), L(0, 50, 100, 50)]), ids = [...doc.items.keys()];
  ed.pickExpand = () => ids;
  SEL.updateHover(ed, [50, 0]); assert.deepEqual(ed.r.hoverMore, ids);
  ed.pickExpand = null; SEL.updateHover(ed, [50, 200]); assert.equal(ed.r.hoverMore, null);
});

test('pencere önizlemesi: kutunun seçeceği nesneler vurgulanır', () => {
  const { ed, doc } = mk([L(0, 0, 100, 0), L(0, 50, 100, 50), L(500, 0, 600, 0)]), ids = [...doc.items.keys()];
  SEL.startWindow(ed, [120, 60]); SEL.updateHover(ed, [50, -10]);
  assert.deepEqual([...ed.r.hoverMore].sort(), ids.slice(0, 2));
  ed.selWin.a = [-10, -10]; SEL.updateHover(ed, [120, 10]); assert.deepEqual(ed.r.hoverMore, [ids[0]]);
  SEL.dropWindow(ed); SEL.updateHover(ed, [300, 300]); assert.equal(ed.r.hover, null);
});

test('üst üste nesneler: arkadaki resim/dolgu da aday; döngüde ulaşılır', () => {
  const { ed } = mk([{ type: 'SOLID', ...B, corner1: P(0, 0), corner2: P(100, 0), corner3: P(0, 100), corner4: P(100, 100), extrusionDirection: UP }, L(0, 50, 100, 50)]);
  const n = ed.hitCandidates(50, 50.5, 5).length;
  assert.equal(n, 2);
});

test('LISP (osnap): verilen türü yakalar, yoksa nil; çalışan kipi değiştirmez', async () => {
  const { ed, doc } = mk([L(0, 0, 100, 0), C(200, 0, 10)]);
  ed.osnapAt = (p, m) => osnapAt(ed, p, m);
  const lisp = new Lisp({ doc, editor: ed, print() {} }), ev = async (s) => show(await lisp.evalString(s));
  const before = __osnap.st?.mask;
  assert.match(await ev('(osnap (list 98.0 1.0) "_end")'), /^\(100(\.0+)? 0(\.0+)? 0(\.0+)?\)$/);
  assert.match(await ev('(osnap (list 52.0 1.0) "_end,_mid")'), /^\(50/);
  assert.match(await ev('(osnap (list 210.0 1.0) "_cen")'), /^\(200/);
  assert.equal(await ev('(osnap (list 50.0 40.0) "_end")'), 'nil');
  assert.equal(__osnap.st?.mask, before);
});
