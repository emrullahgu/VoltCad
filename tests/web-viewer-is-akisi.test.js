// Web görüntüleyici: AutoCAD iş akışları komut satırından uçtan uca (paftada ölçüm, büyük koordinat, yazdır / bul / pafta komutları).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registry } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { Editor, fmt, COMMANDS } from '../src/editor.js';
import { entityInfo } from '../src/modify2.js';
import { spaceUnits, viewportSpan } from '../src/measuregeom.js';
import { measureGeomTool } from '../src/ext/geomtools.js';
import { viewerCommand, installViewerCommands, installViewportSnap } from '../src/viewer/commands.js';
import { printViewer } from '../src/viewer/print.js';

const line = (x1, y1, x2, y2, layer = '0') => ({ type: 'LINE', layer, startPoint: { x: x1, y: y1, z: 0 }, endPoint: { x: x2, y: y2, z: 0 } });
/** 1:50 pencere: kâğıtta (100,100) merkezli 100×80 mm, modelde (2000,1000) merkezli; units: INSUNITS */
function mk({ units = 4, k = 50, ents = [line(0, 0, 4000, 2000)], view = {}, limits = [0, 0, 420, 297] } = {}) {
  const doc = new CadDocument();
  doc.load({ header: { INSUNITS: units }, layers: [{ name: '0' }, { name: 'GIZLI', off: true }], blocks: [], entities: ents }, 'a.dxf');
  const vp = { viewportCenter: { x: 100, y: 100 }, displayCenter: { x: 2000, y: 1000 }, width: 100, height: 80, viewHeight: 80 * k, ...view };
  doc.layouts = [{ name: 'Zemin Kat', entities: [], viewports: [vp] }, { name: 'ÇATI', entities: [], viewports: [] }];
  const r = { canvas: { addEventListener() {} }, selection: new Set(), view: { s: 4, cx: 100, cy: 100 }, W: 800, H: 600, layout: null,
    viewRect: () => [0, 0, 420, 297], toScreen: (x, y) => [x, y], toWorld: (x, y) => [x, y], request() {}, requestOverlay() {} };
  const msgs = [], errs = [], calls = [];
  const app = { renderer: r, doc, inLayout: false, layoutIndex: -1, message: (m, e) => (e ? errs : msgs).push(m), prompt() {}, onTool() {}, showTab: (n) => calls.push('tab:' + n),
    setLayout(i) { calls.push('layout:' + i); app.inLayout = i >= 0; app.layoutIndex = i; r.layout = i < 0 ? null : { paperDoc: doc.paperDoc(doc.layouts[i]), viewports: doc.layouts[i].viewports, limits }; } };
  const ed = new Editor(app);
  return { H: { app, editor: ed, renderer: r, modelDoc: doc, toast: (m) => errs.push(m) }, doc, app, ed, msgs, errs, calls };
}
const type = (ed, ...s) => { for (const x of s) ed.input(x); };

test('sayılar üstel yazılmaz: ülke koordinatı, 1 km üstü mesafe ve mm² alan son basamağına kadar okunur', () => {
  assert.equal(fmt(4415234.567), '4.415.234,567');
  assert.equal(fmt(-0.0001), '0');
  const { ed, msgs } = mk();
  ed.run('ID'); type(ed, '500123.4567,4415234.567');
  assert.equal(msgs.at(-1), 'X = 500.123,4567   Y = 4.415.234,567   Z = 0');
  ed.run('AREA'); type(ed, '0,0', '4321,0', '4321,3000', '0,3000', '');
  assert.equal(msgs.at(-1), 'Alan: 12.963.000 mm² (12,963 m²)  |  Çevre: 14.642 mm'); // 4321 · 3000; 2 · 7321
  ed.run('DIST'); type(ed, '0,0', '3000000,4000000.5');
  assert.match(msgs.at(-1), /^Mesafe: 5\.000\.000,4 mm/); // √(3e6² + 4000000,5²) = 5000000,400
});

test('LIST: yaylı kapalı polyline alanı ve çevresi büyük koordinatta da tam; X ile Y ondalık virgülle karışmaz', () => {
  const v = [{ x: 500000, y: 4400000, bulge: 1 }, { x: 500010, y: 4400000, bulge: 1 }]; // çap 10 daire
  const s = entityInfo({ type: 'LWPOLYLINE', layer: '0', flag: 1, vertices: v }, (x) => x.toFixed(4)).join('\n');
  assert.ok(s.includes((25 * Math.PI).toFixed(4)) && s.includes((10 * Math.PI).toFixed(4)), s);
  assert.match(entityInfo(line(1.5, 2.5, 3, 4), (x) => fmt(x)).join('\n'), /başlangıç 1,5; 2,5 {3}bitiş 3; 4/);
});

test('paftada ölçüm: kâğıt birimi mm, aynı pencerede modeldeki uzunluk ve alan da verilir', () => {
  const { app, ed, msgs } = mk({ units: 6, k: 0.05 }); // metre çizimi, 1:50
  app.setLayout(0);
  assert.equal(ed.unitName(), 'mm', 'metre çizimindeki pafta metre değildir');
  ed.run('DIST'); type(ed, '80,100', '120,130'); // 50 mm kâğıt → 2,5 m
  assert.equal(msgs.at(-1), 'Mesafe: 50 mm  |  ΔX: 40  ΔY: 30  |  Açı: 36,87°  |  Modelde: 2,5 m');
  ed.run('AREA'); type(ed, '80,80', '120,80', '120,120', '80,120', ''); // 40×40 mm → 2×2 m
  assert.equal(msgs.at(-1), 'Alan: 1.600 mm²  |  Çevre: 160 mm  |  Modelde alan: 4 m²   çevre: 8 m');
  ed.tool = measureGeomTool(ed); ed.tool.onPoint([80, 100]); ed.tool.onPoint([120, 130]);
  assert.match(msgs.at(-1), /Mesafe: 50 mm .*Modelde: 2,5 m$/);
  ed.cancel(true);
  ed.run('DIST'); type(ed, '80,100', '300,100'); // pencerenin dışına çıkan ölçüm yalnız kâğıttadır
  assert.doesNotMatch(msgs.at(-1), /Modelde/);
  app.setLayout(-1);
  ed.run('DIST'); type(ed, '0,0', '3,4');
  assert.equal(msgs.at(-1), 'Mesafe: 5 m  |  ΔX: 3  ΔY: 4  |  Açı: 53,13°');
});

test('paftada ölçüm: inç pafta inçtir; plan olmayan pencerede model uzunluğu verilmez', () => {
  const a = mk({ units: 1, limits: [0, 0, 17, 11] }); a.app.setLayout(0);
  assert.equal(spaceUnits(a.ed), 1);
  const b = mk({ view: { viewDirection: { x: 1, y: 1, z: 1 } } }); b.app.setLayout(0);
  assert.equal(viewportSpan(b.ed, [[100, 100], [110, 100]]), null);
});

test('paftada yakalama: pencere içinde model nesnesinin ucu kâğıt koordinatında; kapalı katman ve pencere dışı yakalanmaz', () => {
  const { H, app, ed, doc } = mk({ ents: [line(1000, 500, 3000, 1500), line(2000, 500, 2000, 700, 'GIZLI'), line(2000, 1000, 9000, 1000)] });
  installViewportSnap(H); installViewportSnap(H);
  app.setLayout(0); ed.run('DIST');
  const tool = ed.tool;
  const s = ed.findSnap(80.4, 90.3, 2); // (1000,500) → 100 + (1000 − 2000)/50 = 80 ; 100 + (500 − 1000)/50 = 90
  assert.deepEqual([s.k, s.x, s.y], ['end', 80, 90]);
  assert.equal(ed.findSnap(100, 90.2, 2), null, 'kapalı katman');
  assert.equal(ed.findSnap(240, 100, 2), null, 'pencere dışındaki uç');
  assert.equal(ed.tool, tool); assert.equal(ed.doc, doc.layouts[0]._doc, 'etkin belge yine pafta');
  app.setLayout(-1); ed.run('DIST');
  assert.equal(ed.findSnap(1000.4, 500, 2).x, 1000, 'modelde davranış aynı');
});

test('komut satırı: PLOT / PUBLISH / FIND / HELP / REGEN / MODEL / LAYOUT görüntüleyen karşılığını çalıştırır; düzenleme komutu eşlenmez', () => {
  for (const [c, id] of [['plot', 'print'], ['_PLOT', 'print'], ['PRINT', 'print'], ['YAZDIR', 'print'], ['PUBLISH', 'printall'], ['FIND', 'find'], ['BUL', 'find'], ['?', 'help'], ['HELP', 'help'],
    ['RE', 'regen'], ['REGENALL', 'regen'], ['MODEL', 'model'], ['LAYOUT', 'layout'], ['LO', 'layout']]) assert.equal(viewerCommand(c), id, c);
  for (const c of [...Object.keys(COMMANDS), 'LAYOUTNEW', 'PAGESETUP', 'QSAVE', 'toString', '']) if (COMMANDS[c] !== 'plot') assert.equal(viewerCommand(c), null, c);
  assert.equal(viewerCommand('YZ', { YZ: 'PLOT' }), 'print', 'kullanıcı takma adı');

  const { H, ed, errs, calls } = mk(), old = { ...registry.actions };
  registry.actions.reviewprint = () => calls.push('print'); registry.actions.reviewpublish = () => calls.push('printall');
  try {
    installViewerCommands(H);
    ed.run('PLOT'); ed.run('PUBLISH'); ed.run('FIND');
    ed.run('LAYOUT'); type(ed, 'olmayan');
    assert.match(errs.at(-1), /Pafta bulunamadı: olmayan\. Paftalar: Zemin Kat, ÇATI/);
    type(ed, 'çatı'); ed.run('LAYOUT'); type(ed, 'zemin kat'); ed.run('MODEL'); ed.run('MODEL');
    assert.deepEqual(calls, ['print', 'printall', 'tab:find', 'layout:1', 'layout:0', 'layout:-1']);
  } finally { registry.actions.reviewprint = old.reviewprint; registry.actions.reviewpublish = old.reviewpublish; }
});

test('REVIEWPUBLISH: dolu ama paftasız çizimde "çizim yok" değil "pafta yok" denir', () => {
  const { H, doc, errs } = mk(); doc.layouts = [];
  assert.equal(printViewer(H, true), false);
  assert.match(errs.at(-1), /pafta \(layout\) yok/);
});
