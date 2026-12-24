// r6 inceleme — iç nokta / nesne tıklatan araçlarda yakalama yok, pencere dışındaki model noktası önerilmez, bozuk sayı, günlük UCS'si
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { Editor } from '../src/editor.js';
import { boundaryTool } from '../src/ext/geomtools.js';
import '../src/ext/hatch3.js';
import '../src/ext/constraints2.js';
import { pathHit } from '../src/pathsnap.js';
import { gridSnap } from '../src/tracking.js';
import { isoSnap } from '../src/draftframe.js';

const UP = { x: 0, y: 0, z: 1 }, P = (x, y) => ({ x, y, z: 0 }), B = { layer: '0', colorIndex: 256, extrusionDirection: UP };
const L = (x1, y1, x2, y2) => ({ type: 'LINE', ...B, startPoint: P(x1, y1), endPoint: P(x2, y2) });
const C = (x, y, radius) => ({ type: 'CIRCLE', ...B, center: P(x, y), radius });
function mk(ents = []) {
  const doc = new CadDocument(), r = {
    canvas: { addEventListener() {}, focus() {}, setPointerCapture() {}, style: {} }, selection: new Set(), view: { s: 1, cx: 0, cy: 0 }, W: 800, H: 600,
    viewRect: () => [-400, -300, 400, 300], toScreen: (x, y) => [x, y], toWorld: (x, y) => [x, y], request() {}, requestOverlay() {}, invalidate() {},
  };
  const msgs = [], app = { renderer: r, doc, message: (m, e) => msgs.push([m, !!e]), prompt() {}, onTool() {}, inLayout: false };
  const ed = new Editor(app);
  ed.polar = false; ed.otrack = false; ed.osnap = true; ed.snapFilter = (k) => ['end', 'mid', 'int', 'center', 'gcen'].includes(k);
  if (ents.length) doc.addEntities('t', ents);
  return { ed, doc, app, r, msgs };
}
const click = (ed, x, y) => { ed.updateCursor(x, y); return ed.toolClick({ button: 0 }); };
const ROOM = () => [L(0, 0, 200, 0), L(200, 0, 200, 100), L(200, 100, 0, 100), L(0, 100, 0, 0)];

test('iç nokta: duvara 6 birim yakın tıklama köşeye / ortaya çekilmez (alan, aydınlatma, sınır, tarama)', () => {
  const { ed } = mk(ROOM());
  const got = [];
  ed.app.lightDialog = (ring) => got.push(ring);
  ed.run('light');
  assert.ok(ed.picking); click(ed, 60, 6);
  assert.equal(got.length, 1, 'oda bulundu');
  ed.run('areapick'); assert.ok(ed.picking); click(ed, 60, 6);
  assert.match(ed.measure?.label || '', /20[.\s]?000/);
  assert.deepEqual([...ed.measure.at], [60, 6]);
  ed.tool = boundaryTool(ed); ed.updateCursor(60, 6); assert.deepEqual(ed.cursor, [60, 6]);
});

test('kısıt: çizginin gövdesine tıklamak ucu değil nesneyi, polyline’da tıklanan kenarı seçer', () => {
  const pl = { type: 'LWPOLYLINE', ...B, flag: 0, vertices: [[0, 0], [200, 0], [200, 100]].map(([x, y]) => ({ x, y })) };
  const { ed, doc } = mk([L(0, 300, 200, 300), pl]);
  const [line, poly] = [...doc.items.keys()];
  ed.run('gc:FIX'); assert.ok(ed.picking); click(ed, 60, 301);
  assert.deepEqual(doc.constraints.map((c) => [c.type, c.a.id, c.a.k ?? null]), [['FIX', line, null]], 'uç değil nesnenin tümü');
  ed.run('gc:VER'); click(ed, 199, 40); // uzak uç (200, 0) her iki kenarın da köşesidir
  const v = doc.constraints.find((c) => c.type === 'VER');
  assert.deepEqual([v?.a.id, v?.a.s], [poly, 1]);
});

test('açısal ve yarıçap ölçüsü: yalnız nesne seçerken yakalama kapalı', () => {
  const { ed } = mk([L(0, 0, 200, 0), L(0, 0, 0, 200), C(300, 0, 50)]);
  ed.run('dimang'); assert.ok(ed.picking);
  click(ed, 90, 1); assert.ok(ed.picking); click(ed, 1, 90); assert.equal(ed.picking, false);
  ed.cancel(true); ed.run('dimrad'); assert.ok(ed.picking); click(ed, 350, 1); assert.equal(ed.picking, false);
});

test('görünüm penceresi: pencere dışında kalan model ucu ve merkezi önerilmez', () => {
  const { ed, app, r, doc } = mk([L(0, 0, 1000, 0), C(0, 300, 280)]);
  const paper = new CadDocument();
  app.inLayout = true;
  r.layout = { paperDoc: paper, viewports: [{ viewportCenter: P(100, 100), width: 100, height: 100, viewHeight: 100, displayCenter: P(500, 0) }] };
  assert.equal(ed.doc, paper); assert.equal(app.doc, doc);
  ed.tool = { name: 'x', prompt: '?', pts: [], onPoint() {} };
  ed.snapFilter = (k) => k === 'end';
  ed.updateCursor(80, 101); assert.equal(ed.snap, null, 'uçlar pencerenin dışında');
  ed.snapFilter = (k) => k === 'mid';
  ed.updateCursor(80, 101); assert.deepEqual([ed.snap.x, ed.snap.y], [100, 100]);
  r.layout.viewports[0].displayCenter = P(0, 20);
  ed.snapFilter = (k) => k === 'center';
  ed.updateCursor(100, 101); assert.equal(ed.snap, null, 'merkez pencerenin dışında');
});

test('koordinat girişi: bitişik işaret ve üs birleştirilip yanlış sayı üretmez', () => {
  const { ed } = mk();
  ed.tool = { name: 'x', prompt: '?', pts: [], base: () => [0, 0], onPoint() {} }; ed.updateCursor(10, 0);
  for (const s of ['10+5,3', '1e3.5,2', '3,1e2e1', '1+2', '1/-2,3', '--5,3']) assert.equal(ed.parsePoint(s), null, s);
  assert.deepEqual(ed.parsePoint('+1.5e2,.5'), [150, 0.5]);
});

test('polar ışını: tabandan geçen nesnede büyük koordinatta taban kesişim sayılmaz', () => {
  let bad = 0;
  for (let i = 0; i < 400; i++) {
    const o = [487654.123 + i * 0.37, 4512345.678 + i * 0.91], a = 0.05 + i * 0.0137, b = a + 0.4 + (i % 9) * 0.2;
    const sh = { t: 'seg', a: [o[0] - 37 * Math.cos(b), o[1] - 37 * Math.sin(b)], b: [o[0] + 53 * Math.cos(b), o[1] + 53 * Math.sin(b)], inf: 0 };
    if (pathHit([o[0] + Math.cos(a), o[1] + Math.sin(a)], 5, [{ o, a, ray: true }], [sh])) bad++;
  }
  assert.equal(bad, 0);
});

test('izometrik düğüm gerçekten en yakın düğümdür (kaba kuvvetle karşılaştırma)', () => {
  const st = 10, c = Math.sqrt(3) / 2;
  for (let n = 0; n < 500; n++) {
    const q = [((n * 7.31) % 97) - 48, ((n * 3.77) % 89) - 44], p = isoSnap(q, st);
    let bd = Infinity;
    for (let i = -8; i <= 8; i++) for (let j = -12; j <= 12; j++) bd = Math.min(bd, Math.hypot(i * st * c - q[0], (i / 2 + j) * st - q[1]));
    assert.ok(Math.abs(Math.hypot(p[0] - q[0], p[1] - q[1]) - bd) < 1e-9);
  }
  assert.deepEqual([...gridSnap([12, 27], [10, 10])], [10, 30]);
});
