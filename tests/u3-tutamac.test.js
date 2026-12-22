// Ü3.3 — Tutamaçlar: konumlar, esnetme kuralları, çok işlevli seçenekler, sıcak tutamaç kipleri, sistem değişkenleri.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { Editor } from '../src/editor.js';
import { CadDocument } from '../src/document.js';
import { SYSVARS } from '../src/sysvars.js';
import { GRIP_SYSVARS, applyOption, ctrlTap, drawGrips, startGrip } from '../src/griptool.js';
import { entityGrips, stretchByGrips, gripOptions, applyGripOption } from '../src/grips.js';
import { registry, registerGripProvider } from '../src/ext-api.js';
import { splinePts } from '../src/geometry.js';
import { curveOf } from '../src/curves.js';
import { makeWipeout, wipeoutRing } from '../src/wipeout.js';
import { buildCanvasMenu } from '../src/cmdline/ctxmenu.js';
import { keywordConflicts, activeSpec } from '../src/prompt.js';

const set = (n, v) => SYSVARS.set(n, v);
beforeEach(() => { for (const [k, s] of Object.entries(GRIP_SYSVARS)) SYSVARS.set(k, s.init); });
const near = (a, b, m = '', tol = 1e-7) => assert.ok(Math.abs(a - b) <= tol, `${m} ${a} ≠ ${b}`);
const nearP = (p, q, m, tol) => { near(p.x ?? p[0], q[0], m, tol); near(p.y ?? p[1], q[1], m, tol); };

const base = { layer: '0', colorIndex: 256, isVisible: true };
const P = (x, y) => ({ x, y, z: 0 });
const line = (x0, y0, x1, y1) => ({ type: 'LINE', ...base, startPoint: P(x0, y0), endPoint: P(x1, y1) });
const circle = (x, y, r) => ({ type: 'CIRCLE', ...base, center: P(x, y), radius: r });
const arc = (x, y, r, a, b) => ({ type: 'ARC', ...base, center: P(x, y), radius: r, startAngle: a, endAngle: b });
const pline = (pts, closed = false) => ({ type: 'LWPOLYLINE', ...base, flag: closed ? 1 : 0, vertices: pts.map(([x, y, bulge = 0]) => ({ x, y, bulge })) });
const grip = (e, k, o) => { const g = entityGrips(e, o).find((q) => q.k === k); assert.ok(g, `${k} yok`); return g; };
const stretch = (e, ks, dx, dy, o) => stretchByGrips(e, [].concat(ks).map((k) => grip(e, k, o)), dx, dy);
const keys = (e, o) => entityGrips(e, o).map((g) => g.k);

/** Ekran = dünya, y ters (1 birim = 1 piksel) */
function mk(ents) {
  const doc = new CadDocument();
  doc.addEntities('kur', ents);
  const canvas = { addEventListener() {}, getBoundingClientRect: () => ({ left: 0, top: 0 }) };
  const v = { s: 1, cx: 0, cy: 0 };
  const r = {
    canvas, selection: new Set(), hover: null, view: v, W: 1000, H: 1000,
    toScreen: (x, y) => [(x - v.cx) * v.s, (v.cy - y) * v.s], toWorld: (x, y) => [x / v.s + v.cx, v.cy - y / v.s],
    viewRect: () => [-1000, -1000, 1000, 1000], request() {}, requestOverlay() {}, zoomExtents() {}, zoomBox() {},
  };
  const log = { prompts: [], msgs: [] };
  const app = { renderer: r, doc, message: (m) => log.msgs.push(m), prompt: (p) => log.prompts.push(p), onTool() {}, onSelection() {} };
  const ed = new Editor(app);
  ed.osnap = false;
  const ids = [...doc.order];
  const ev = (x, y, o = {}) => ({ clientX: x, clientY: -y, button: 0, pointerId: 1, pointerType: 'mouse', shiftKey: false, ctrlKey: false, preventDefault() {}, ...o });
  const down = (x, y, o) => ed.onDown(ev(x, y, o)), move = (x, y, o) => ed.onMove(ev(x, y, o)), up = (x, y, o) => ed.onUp(ev(x, y, o));
  const click = (x, y, o) => { move(x, y, o); down(x, y, o); up(x, y, o); };
  const drag = (a, b, o) => { move(...a, o); down(...a, o); move(...b, o); up(...b, o); };
  const e = (i) => doc.items.get(ids[i]).e;
  const all = () => ids.forEach((id) => ed.sel.add(id));
  return { ed, doc, r, app, log, ids, click, drag, down, move, up, e, all };
}

// ---------------------------------------------------------------- konumlar ve esnetme
test('çizgi: uçlar ve orta; daire: merkez ve dört çeyrek', () => {
  const L = line(0, 0, 10, 4);
  assert.deepEqual(keys(L), ['start', 'end', 'move']);
  stretch(L, 'end', 5, 5); nearP(L.endPoint, [15, 9]); nearP(L.startPoint, [0, 0]);
  stretch(L, 'move', 1, 1); nearP(L.startPoint, [1, 1]);
  const C = circle(10, 10, 5);
  assert.deepEqual(keys(C), ['move', 'q0', 'q1', 'q2', 'q3']);
  nearP(grip(C, 'q1'), [10, 15]);
  stretch(C, 'q1', 0, 3); near(C.radius, 8); nearP(C.center, [10, 10]);
  assert.equal(stretch(C, 'q0', -8, 0), false, 'sıfır yarıçap olmaz');
});

test('yay: uç ve orta tutamacı üç noktadan yay kurar; merkez taşır', () => {
  const A = arc(0, 0, 10, 0, Math.PI / 2);
  assert.deepEqual(keys(A), ['move', 'start', 'end', 'amid']);
  nearP(grip(A, 'start'), [10, 0]); nearP(grip(A, 'end'), [0, 10]); nearP(grip(A, 'amid'), [Math.SQRT1_2 * 10, Math.SQRT1_2 * 10]);
  const m = grip(A, 'amid'), en = grip(A, 'end');
  assert.ok(stretch(A, 'start', 5, -5));
  for (const [x, y] of [[15, -5], [m.x, m.y], [en.x, en.y]]) near(Math.hypot(x - A.center.x, y - A.center.y), A.radius, 'yay noktadan geçer');
  nearP(grip(A, 'start'), [15, -5]); nearP(grip(A, 'end'), [0, 10]);
  // orta nokta kirişin öteki yanına: yön korunmaz, yay yine saat yönü tersi saklanır
  const B = arc(0, 0, 10, 0, Math.PI);
  assert.ok(stretch(B, 'amid', 0, -15));
  nearP(grip(B, 'amid'), [0, -5], 'orta'); near(Math.hypot(B.center.x - 10, B.center.y), B.radius);
  const D = arc(0, 0, 10, 0, Math.PI);
  assert.equal(stretch(D, 'amid', 0, -10), false, 'doğrusal üç nokta');
  stretch(D, ['start', 'amid', 'end'], 3, 4); nearP(D.center, [3, 4]); near(D.radius, 10);
});

test('aynalı (extrusion z<0) yay ve daire dünya koordinatında doğru esner', () => {
  const C = { ...circle(-10, 0, 5), extrusionDirection: { x: 0, y: 0, z: -1 } };
  nearP(grip(C, 'move'), [10, 0]);
  stretch(C, 'q0', 2, 0); near(C.radius, 7);
  const A = { ...arc(-10, 0, 5, 0, Math.PI / 2), extrusionDirection: { x: 0, y: 0, z: -1 } };
  const s = grip(A, 'start'), e = grip(A, 'end');
  nearP(s, [5, 0]);
  stretch(A, 'start', -2, -1);
  const g = entityGrips(A).filter((q) => q.k === 'start' || q.k === 'end');
  assert.ok(g.some((q) => Math.hypot(q.x - s.x + 2, q.y - s.y + 1) < 1e-7)); assert.ok(g.some((q) => Math.hypot(q.x - e.x, q.y - e.y) < 1e-7));
});

test('elips: çeyrek eksen yarı uzunluğunu verir; küçük eksen büyürse eksenler yer değiştirir', () => {
  const E = { type: 'ELLIPSE', ...base, center: P(0, 0), majorAxisEndPoint: P(10, 0), axisRatio: 0.5, startAngle: 0, endAngle: 2 * Math.PI };
  assert.deepEqual(keys(E), ['move', 'q0', 'q1', 'q2', 'q3']);
  stretch(E, 'q0', 10, 0); near(E.majorAxisEndPoint.x, 20); near(E.axisRatio, 0.25);
  stretch(E, 'q1', 0, 35); nearP(E.majorAxisEndPoint, [0, 40]); near(E.axisRatio, 0.5);
  // elips yayında eksen değişince geometri korunur
  const A = { ...structuredClone(E), majorAxisEndPoint: P(10, 0), axisRatio: 0.5, startAngle: 0.2, endAngle: 2 };
  const s0 = grip(A, 'start'), e0 = grip(A, 'end');
  assert.ok(stretch(A, 'q1', 0, 15)); // küçük yarı eksen 5 → 20
  assert.ok(A.axisRatio <= 1);
  nearP(grip(A, 'start'), [s0.x, s0.y * 4]); nearP(grip(A, 'end'), [e0.x, e0.y * 4]);
  const w = grip(A, 'end');
  stretch(A, 'end', -w.x - 10, -w.y); nearP(grip(A, 'end'), [-10, 0]);
});

test('polyline: ortak köşe bir kez taşınır; yay ortası büker; GRIPS 1 orta tutamaç göstermez', () => {
  const L = pline([[0, 0], [10, 0], [10, 10]]);
  assert.deepEqual(keys(L), ['v0', 'v1', 'v2', 'm0', 'm1']);
  assert.deepEqual(keys(L, { mid: false }), ['v0', 'v1', 'v2']);
  stretch(L, ['v1', 'm0', 'm1'], 1, 2);
  assert.deepEqual(L.vertices.map((v) => [v.x, v.y]), [[1, 2], [11, 2], [11, 12]]);
  const A = pline([[0, 0, 1], [10, 0]]);
  nearP(grip(A, 'm0'), [5, -5]);
  stretch(A, 'm0', 0, 2.5); near(A.vertices[0].bulge, 0.5);
  const t = pline([[0, 0, 1], [10, 0]]);
  stretch(t, ['v0', 'v1', 'm0'], 3, 3); near(t.vertices[0].bulge, 1); nearP(t.vertices[1], [13, 3]);
});

test('spline: denetim noktası, kapalı eğrinin eş noktası, böl biçimi korur, köşe sil', () => {
  const cp = [[0, 0], [10, 20], [20, -20], [30, 0], [40, 10]].map(([x, y]) => P(x, y));
  const S = { type: 'SPLINE', ...base, flag: 8, degree: 3, controlPoints: cp, knots: [0, 0, 0, 0, 1, 2, 2, 2, 2], weights: [], fitPoints: [P(0, 0), P(40, 10)] };
  assert.deepEqual(keys(S), ['c0', 'c1', 'c2', 'c3', 'c4']);
  const before = curveOf(S);
  for (const k of ['c0', 'c2', 'c4']) {
    const R = structuredClone(S);
    assert.ok(applyGripOption(R, k, 'refine'));
    assert.equal(R.controlPoints.length, 6); assert.equal(R.knots.length, 10);
    const c = curveOf(R);
    for (let u = 0; u <= 2; u += 0.1) nearP(c.ev(u), before.ev(u), `${k} u=${u}`);
  }
  const D = structuredClone(S);
  assert.ok(applyGripOption(D, 'c2', 'remcv')); assert.equal(D.controlPoints.length, 4); assert.equal(D.knots.length, 8);
  assert.ok(splinePts(D).every(Number.isFinite));
  assert.equal(gripOptions(D, 'c1').find((o) => o.id === 'remcv').disabled, true);
  stretch(S, 'c1', 1, 1); nearP(S.controlPoints[1], [11, 21]); assert.deepEqual(S.fitPoints, [], 'eski uydurma noktaları bırakılır');
  const K = { ...structuredClone(D), flag: 9, controlPoints: [P(0, 0), P(10, 10), P(20, 0), P(0, 0)] };
  assert.deepEqual(keys(K), ['c0', 'c1', 'c2']);
  stretch(K, 'c0', 2, 2); nearP(K.controlPoints[3], [2, 2]);
  const F = { type: 'SPLINE', ...base, flag: 8, degree: 3, controlPoints: [], knots: [], fitPoints: [P(0, 0), P(5, 5), P(10, 0)] };
  stretch(F, 'f1', 0, 5); nearP(F.fitPoints[1], [5, 10]);
  assert.ok(applyGripOption(F, 'f2', 'addfit', [15, 5])); assert.equal(F.fitPoints.length, 4); nearP(F.fitPoints[3], [15, 5]);
  assert.ok(applyGripOption(F, 'f0', 'remfit')); assert.equal(F.fitPoints.length, 3);
});

test('yazı, MTEXT genişliği, blok öznitelikleri, dolu alan, kılavuz, sonsuz çizgi', () => {
  const T = { type: 'TEXT', ...base, text: 'abc', textHeight: 2, halign: 1, valign: 0, startPoint: P(0, 0), endPoint: P(5, 0) };
  nearP(grip(T, 'move'), [5, 0]);
  assert.deepEqual(keys(T, { bbox: [0, 0, 10, 2] }), ['move', 'move1']);
  stretch(T, 'move', 1, 1); nearP(T.endPoint, [6, 1]); nearP(T.startPoint, [1, 1]);
  const M = { type: 'MTEXT', ...base, text: 'x', textHeight: 2, insertionPoint: P(0, 0), rectWidth: 20, attachmentPoint: 1 };
  nearP(grip(M, 'w'), [20, 0]); stretch(M, 'w', 10, 50); near(M.rectWidth, 30);
  M.attachmentPoint = 3; nearP(grip(M, 'w'), [-30, 0]); stretch(M, 'w', 10, 0); near(M.rectWidth, 20);
  M.attachmentPoint = 2; nearP(grip(M, 'w'), [10, 0]); stretch(M, 'w', 5, 0); near(M.rectWidth, 30);
  assert.equal(stretch(M, 'w', -40, 0), false);
  const I = { type: 'INSERT', ...base, name: 'B', insertionPoint: P(0, 0), attribs: [{ type: 'ATTRIB', text: { text: 'A', startPoint: P(3, 3), textHeight: 1 } }, { type: 'ATTRIB', flags: 1, text: { text: 'g', startPoint: P(9, 9) } }] };
  assert.deepEqual(keys(I), ['move', 'a0'], 'gizli öznitelikte tutamaç yok');
  stretch(I, 'a0', 2, 0); nearP(I.attribs[0].text.startPoint, [5, 3]); nearP(I.insertionPoint, [0, 0]);
  const S = { type: 'SOLID', ...base, corner1: P(0, 0), corner2: P(4, 0), corner3: P(0, 4), corner4: P(4, 4) };
  stretch(S, 'k3', 1, 1); nearP(S.corner4, [5, 5]);
  const Q = { type: 'LEADER', ...base, vertices: [P(0, 0), P(5, 5)] };
  stretch(Q, 'l1', 1, 0); nearP(Q.vertices[1], [6, 5]);
  const X = { type: 'XLINE', ...base, firstPoint: P(0, 0), unitDirection: P(1, 0) };
  const d = grip(X, 'd1'); stretch(X, 'd1', -d.x, 60); nearP(X.unitDirection, [0, 1]);
});

test('resim köşesi en-boy oranını korur, karşı köşe sabit; maske köşesi', () => {
  const G = { type: 'IMAGE', ...base, position: P(0, 0), uPixel: P(0.1, 0), vPixel: P(0, 0.1), imageSize: { x: 100, y: 50 } };
  assert.deepEqual(keys(G), ['move', 'i0', 'i1', 'i2', 'i3']);
  stretch(G, 'i0', -10, -5); nearP(grip(G, 'i2'), [10, 5]); nearP(G.position, [-10, -5]); near(G.uPixel.x, 0.2); near(G.vPixel.y, 0.2);
  const W = makeWipeout([[0, 0], [10, 0], [10, 10], [0, 10]], base);
  const g = entityGrips(W), i = g.findIndex((q) => q.x === 10 && q.y === 10);
  assert.ok(stretchByGrips(W, [g[i]], 5, 5));
  const r = wipeoutRing(W); assert.ok(r.some((v, j) => !(j % 2) && Math.abs(v - 15) < 1e-9 && Math.abs(r[j + 1] - 15) < 1e-9)); assert.equal(r.length, 8);
});

test('çok işlevli seçenekler: çizgi/yay uzunluğu, yay yarıçapı, polyline', () => {
  const ids = (e, k) => gripOptions(e, k).map((o) => o.id);
  const L = line(0, 0, 10, 0), A = arc(0, 0, 10, 0, 1), Q = pline([[0, 0], [10, 0, 1], [10, 10]]);
  assert.deepEqual([ids(L, 'end'), ids(L, 'move'), ids(A, 'amid'), ids(A, 'start')], [['stretch', 'lengthen'], ['stretch'], ['stretch', 'radius'], ['stretch', 'lengthen']]);
  assert.deepEqual([ids(Q, 'v0'), ids(Q, 'm0'), ids(Q, 'm1')], [['stretch', 'addv', 'remv'], ['stretch', 'addv', 'toarc'], ['stretch', 'addv', 'toline']]);
  assert.ok(applyGripOption(L, 'end', 'lengthen', [25, 99])); nearP(L.endPoint, [25, 0]);
  assert.ok(applyGripOption(A, 'end', 'lengthen', [0, 50])); near(A.endAngle, Math.PI / 2); near(A.radius, 10);
  assert.ok(applyGripOption(A, 'amid', 'radius', [0, 7])); near(A.radius, 7);
  assert.equal(gripOptions(pline([[0, 0], [1, 1]]), 'v0')[2].disabled, true);
});

test('eklenti sağlayıcısı (ölçü kancası) yerleşik kurala baskındır', () => {
  const D = { type: 'DIMENSION', ...base, definitionPoint: P(5, 5) };
  assert.deepEqual(keys(D, { bbox: [0, 0, 10, 10] }), ['move']);
  registerGripProvider(['DIMENSION'], { grips: (e) => [{ k: 'def', x: e.definitionPoint.x, y: e.definitionPoint.y }], stretch: (e, g, dx, dy) => { e.definitionPoint.x += dx; e.definitionPoint.y += dy; return true; }, options: () => [{ id: 'stretch', label: 'Esnet' }, { id: 'flip', label: 'Oku çevir', now: true }], apply: (e, k, id) => { e.flip = id === 'flip'; return true; } });
  try {
    stretch(D, 'def', 1, 2); nearP(D.definitionPoint, [6, 7]);
    assert.equal(gripOptions(D, 'def').length, 2);
    assert.ok(applyGripOption(D, 'def', 'flip')); assert.equal(D.flip, true);
  } finally { delete registry.gripProviders.DIMENSION; }
});

// ---------------------------------------------------------------- sıcak tutamaç
test('tık ısıtır, ikinci tık esnetir; seçim kalır; tek geri alma adımı', () => {
  const T = mk([line(100, 100, 200, 100)]); T.all();
  T.click(200, 100);
  assert.equal(T.ed.tool?.name, 'gripmode');
  assert.equal(T.log.prompts.at(-1), '** ESNET ** — Esnetme noktasını belirtin veya [Baz nokta/Kopya/Geri al/Çıkış]:');
  T.click(250, 150);
  nearP(T.e(0).endPoint, [250, 150]);
  assert.equal(T.ed.tool, null); assert.equal(T.ed.sel.size, 1);
  T.doc.undo(); nearP(T.e(0).endPoint, [200, 100]);
});

test('sürükle-bırak da esnetir; yerinde ikinci tık değişiklik yazmaz', () => {
  const T = mk([line(100, 100, 200, 100)]); T.all();
  T.drag([200, 100], [220, 130]);
  nearP(T.e(0).endPoint, [220, 130]); assert.equal(T.ed.tool, null);
  const n = T.doc.undoStack.length;
  T.click(220, 130); T.click(220, 130);
  assert.equal(T.doc.undoStack.length, n); assert.equal(T.ed.tool, null);
});

test('Boşluk/Enter kipleri sırayla değiştirir; ad yazarak da seçilir', () => {
  const T = mk([line(0, 0, 100, 0)]); T.all();
  T.click(100, 0);
  const seen = [];
  for (let i = 0; i < 6; i++) { seen.push(T.ed.tool.gs.mode); T.ed.enter(); }
  assert.deepEqual(seen, ['stretch', 'move', 'rotate', 'scale', 'mirror', 'stretch']);
  T.ed.input('RO'); assert.match(T.log.prompts.at(-1), /^\*\* DÖNDÜR \*\* — Dönme açısını belirtin veya \[Baz nokta\/Kopya\/Geri al\/Referans\/Çıkış\]:$/);
  T.ed.input('ölçekle'); assert.equal(T.ed.tool.gs.mode, 'scale');
  T.ed.input('X'); assert.equal(T.ed.tool, null); assert.equal(T.ed.sel.size, 1);
});

test('istem anahtar sözcükleri çakışmaz', () => {
  const T = mk([line(0, 0, 100, 0)]); T.all(); T.click(100, 0); T.ed.input('RO');
  assert.deepEqual(keywordConflicts(activeSpec(T.ed.tool).keywords), []);
});

test('TAŞI bütün seçimi taşır; DÖNDÜR ve ÖLÇEKLE yazılan değeri alır; AYNALA kopyasız', () => {
  let T = mk([line(0, 0, 100, 0), circle(300, 0, 10)]); T.all();
  T.click(100, 0); T.ed.input('MO'); T.ed.input('@10,20');
  nearP(T.e(0).startPoint, [10, 20]); nearP(T.e(1).center, [310, 20]);
  T = mk([line(0, 0, 100, 0)]); T.all();
  T.click(0, 0); T.ed.input('RO'); T.ed.input('90'); nearP(T.e(0).endPoint, [0, 100]);
  T.click(0, 0); T.ed.input('SC'); T.ed.input('2'); nearP(T.e(0).endPoint, [0, 200]);
  T.click(0, 0); T.ed.input('MI'); T.ed.input('@10,0'); nearP(T.e(0).endPoint, [0, -200]);
  assert.equal(T.doc.items.size, 1);
});

test('Referans: açı ve uzunluk; iki noktayla da verilir', () => {
  const T = mk([line(0, 0, 100, 0)]); T.all();
  T.click(0, 0); T.ed.input('RO'); T.ed.input('R');
  assert.match(T.log.prompts.at(-1), /Referans açısını belirtin <0>:$/);
  T.ed.input('30'); assert.match(T.log.prompts.at(-1), /Yeni açıyı belirtin/);
  T.ed.input('120'); nearP(T.e(0).endPoint, [0, 100]);
  T.click(0, 0); T.ed.input('SC'); T.ed.input('R'); T.click(500, 500); T.click(500, 600);
  assert.match(T.log.prompts.at(-1), /Yeni uzunluğu belirtin/);
  T.ed.input('50'); nearP(T.e(0).endPoint, [0, 50]);
  T.click(0, 0); T.ed.input('SC'); T.ed.input('R'); T.ed.enter(); assert.equal(T.ed.tool.gs.ref, 1, 'Enter varsayılanı alır');
});

test('Baz nokta, Kopya ve Geri al', () => {
  const T = mk([line(0, 0, 100, 0)]); T.all();
  T.click(100, 0); T.ed.input('B'); T.ed.input('0,0'); T.ed.input('10,5');
  nearP(T.e(0).endPoint, [110, 5], 'taban değişince aynı öteleme');
  T.click(110, 5); T.ed.input('MO'); T.ed.input('K');
  assert.match(T.log.prompts.at(-1), /^\*\* TAŞI \(çoklu\) \*\*/);
  T.ed.input('@0,50'); T.ed.input('@0,100');
  assert.equal(T.doc.items.size, 3); nearP(T.e(0).endPoint, [110, 5]);
  T.ed.input('U'); assert.equal(T.doc.items.size, 2);
  T.ed.input('U'); assert.equal(T.doc.items.size, 1);
  T.ed.input('U'); assert.match(T.log.msgs.at(-1), /geri alınacak adım yok/);
  T.ed.input('B'); T.ed.input('0,0'); T.ed.input('U'); assert.deepEqual(T.ed.tool.gs.base, [110, 5]);
  T.ed.input('@0,50'); T.ed.enter(); assert.equal(T.ed.tool, null, 'kopyadan sonra Enter bitirir');
});

test('Ctrl+tık kopyalar; Ctrl tuşu seçenek ya da kopya değiştirir', () => {
  const T = mk([circle(100, 100, 20)]); T.all();
  T.click(100, 100); T.click(200, 100, { ctrlKey: true }); T.click(300, 100);
  assert.equal(T.doc.items.size, 3); nearP(T.e(0).center, [100, 100]);
  T.ed.enter();
  T.click(120, 100); ctrlTap(T.ed); assert.equal(T.ed.tool.gs.copy, true); ctrlTap(T.ed); assert.equal(T.ed.tool.gs.copy, false); T.ed.cancel();
  const V = mk([pline([[0, 0], [100, 0], [100, 100]])]); V.all();
  V.click(100, 0); ctrlTap(V.ed); assert.match(V.log.prompts.at(-1), /Köşe ekle.*Yeni köşenin konumunu/);
  V.click(150, 50); assert.equal(V.e(0).vertices.length, 4); nearP(V.e(0).vertices[2], [150, 50]);
  V.click(150, 50); ctrlTap(V.ed); ctrlTap(V.ed); V.click(400, 400); assert.equal(V.e(0).vertices.length, 3, 'Köşe sil tıkla uygulanır');
  set('GRIPMULTIFUNCTIONAL', 2);
  V.click(100, 0); ctrlTap(V.ed); assert.equal(V.ed.tool.gs.copy, true, 'bit 1 kapalı: Ctrl kopyadır');
});

test('aynı noktadaki uçlar birlikte esner; Shift+tık ile birden çok sıcak tutamaç', () => {
  const T = mk([line(0, 0, 100, 0), line(100, 0, 100, 100), line(300, 0, 400, 0)]); T.all();
  T.drag([100, 0], [120, 20]);
  nearP(T.e(0).endPoint, [120, 20]); nearP(T.e(1).startPoint, [120, 20]);
  T.click(0, 0, { shiftKey: true }); T.click(400, 0, { shiftKey: true });
  assert.equal(T.ed.tool, null); assert.equal(T.ed.hotGrips.size, 2);
  const n = T.doc.undoStack.length;
  T.click(400, 0); T.ed.input('@0,-50');
  nearP(T.e(0).startPoint, [0, -50]); nearP(T.e(2).endPoint, [400, -50]); nearP(T.e(2).startPoint, [300, 0]);
  assert.equal(T.doc.undoStack.length, n + 1); assert.equal(T.ed.hotGrips.size, 0);
});

test('Esc: önce sıcak tutamaç, sonra seçim', () => {
  const T = mk([line(0, 0, 100, 0)]); T.all();
  T.click(100, 0);
  assert.equal(T.ed.cancel(), true); assert.equal(T.ed.tool, null); assert.equal(T.ed.sel.size, 1);
  T.click(100, 0, { shiftKey: true });
  T.ed.cancel(); assert.equal(T.ed.hotGrips.size, 0); assert.equal(T.ed.sel.size, 1);
  T.ed.cancel(); assert.equal(T.ed.sel.size, 0);
});

test('daire çeyreğinde yazılan sayı yarıçaptır', () => {
  const T = mk([circle(100, 100, 20)]); T.all();
  T.click(120, 100); T.move(500, 500); T.ed.input('35');
  near(T.e(0).radius, 35); nearP(T.e(0).center, [100, 100]);
});

test('menüden seçenek: nokta isteyen ve anında uygulanan', () => {
  const T = mk([pline([[0, 0], [100, 0]])]); T.all();
  const g = (k) => T.ed.allGrips().find((q) => q.k === k);
  assert.ok(startGrip(T.ed, g('m0'), { opt: 'toarc' })); T.ed.input('50,-50');
  near(T.e(0).vertices[0].bulge, 1);
  startGrip(T.ed, g('m0'), { opt: 'toline' });
  assert.equal(T.ed.tool, null); assert.equal(T.e(0).vertices[0].bulge, 0);
});

test('sağ tık menüsü kipleri ve seçenekleri listeler', () => {
  const T = mk([pline([[0, 0], [100, 0]])]); T.all(); T.click(100, 0);
  const m = buildCanvasMenu('command', { toolItems: T.ed.tool.menuItems(), options: T.ed.promptOptions() });
  const ids = m.map((x) => x.id);
  for (const k of ['gopt:addv', 'gmode:move', 'gmode:mirror', 'opt:0']) assert.ok(ids.includes(k), k);
  m.find((x) => x.id === 'gmode:rotate').act.fn(); assert.equal(T.ed.tool.gs.mode, 'rotate');
});

test('GRIPS, GRIPOBJLIMIT, GRIPSIZE; seçim isteminde tutamaç yok', () => {
  const T = mk([line(0, 0, 100, 0), line(0, 50, 100, 50)]); T.all();
  assert.equal(T.ed.allGrips().length, 6);
  set('GRIPS', 0); assert.equal(T.ed.allGrips().length, 0); set('GRIPS', 2);
  set('GRIPOBJLIMIT', 1); assert.equal(T.ed.allGrips().length, 0); set('GRIPOBJLIMIT', 0); assert.equal(T.ed.allGrips().length, 6);
  assert.equal(T.ed.gripAt(110, 0), null); set('GRIPSIZE', 12); assert.equal(T.ed.gripAt(110, 0)?.k, 'end');
  T.ed.input('MOVE'); assert.equal(T.ed.tool?.name === 'gripmode', false); T.ed.cancel();
  assert.throws(() => set('GRIPS', 3)); assert.throws(() => set('GRIPOBJLIMIT', 40000));
});

test('çizim: soğuk, vurgulu ve sıcak renkler; önizleme bütün kiplerde hatasız', () => {
  globalThis.Path2D ||= class { moveTo() {} lineTo() {} };
  const fills = [], ctx = new Proxy({}, { get: (o, k) => (k in o ? o[k] : k === 'measureText' ? () => ({ width: 10 }) : k === 'fillRect' ? () => fills.push(o.fillStyle) : () => {}), set: (o, k, v) => { o[k] = v; return true; } });
  const T = mk([arc(100, 100, 50, 0, 1), pline([[0, 0, 0.3], [100, 0], [50, 80]], true)]); T.all();
  T.move(100, 100); const r = { ...T.r, toScreen: (x, y) => [x, 500 - y] };
  drawGrips(ctx, r, T.ed);
  assert.equal(new Set(fills).size, 2, 'vurgulu tutamaç ayrı renkte');
  T.click(100, 0);
  fills.length = 0; T.ed.drawOverlay(ctx, r); assert.ok(new Set(fills).size >= 2, 'sıcak tutamaç');
  for (let i = 0; i < 5; i++) { T.move(130 + i, 60); T.ed.drawOverlay(ctx, r); T.ed.enter(); }
  ctrlTap(T.ed); T.ed.drawOverlay(ctx, r); ctrlTap(T.ed); T.ed.drawOverlay(ctx, r);
});

// ---------------------------------------------------------------- inceleme düzeltmeleri
test('kilitli katman: tutamaç, seçenek ve esnetme yok; karışık seçimde yalnız kilitsiz nesne değişir', () => {
  const K = pline([[0, 0], [100, 0, 0.5], [100, 100]]);
  const T = mk([{ ...K, layer: 'KİLİT' }, line(300, 0, 400, 0)]);
  T.doc.layers.set('KİLİT', { ...(T.doc.layers.get('KİLİT') || {}), name: 'KİLİT', locked: false });
  const lock = (v) => { T.doc.layers.get('KİLİT').locked = v; };
  for (const mixed of [false, true]) {
    T.ed.sel.clear(); T.ed.sel.add(T.ids[0]); if (mixed) T.ed.sel.add(T.ids[1]);
    lock(false); const g = Object.fromEntries(T.ed.allGrips().filter((q) => q.id === T.ids[0]).map((q) => [q.k, q])); lock(true);
    assert.equal(T.ed.allGrips().length, mixed ? 3 : 0);
    assert.equal(T.ed.gripAt(100, 0), null);
    const before = structuredClone(T.e(0)), n = T.doc.undoStack.length;
    // menü katman kilitlenmeden önce açılmış olabilir: tutamaç nesnesi eldedir
    for (const [k, opt] of [['v1', 'remv'], ['v1', 'addv'], ['m1', 'toline'], ['m0', 'toarc'], ['v1', 'stretch']]) {
      assert.equal(startGrip(T.ed, g[k], { opt }), false, opt); assert.match(T.log.msgs.at(-1), /kilitli katmanda/); assert.equal(T.ed.tool, null);
      assert.equal(applyOption(T.ed, g[k], { id: opt, label: opt }, [50, 50]), false);
    }
    assert.deepEqual(T.e(0), before); assert.equal(T.doc.undoStack.length, n);
  }
  // kip sürerken kilitlenen katman
  lock(false); T.click(100, 0); T.ed.input('MO'); lock(true);
  T.ed.input('@10,0'); nearP(T.e(0).vertices[1], [100, 0]); nearP(T.e(1).startPoint, [310, 0]);
});

test('merkezden sapan ikinci tık yerinde sayılır; uzaklaşınca, yazınca ve OSNAP noktasında esner', () => {
  const T = mk([line(0, 0, 100, 0)]); T.all();
  const n = T.doc.undoStack.length, same = (m) => { assert.equal(T.ed.tool, null, m); assert.equal(T.doc.undoStack.length, n, m); nearP(T.e(0).endPoint, [100, 0], m); };
  T.click(103, 2); T.click(103, 2); same('çift tık');
  T.click(103, 2); T.click(98, -3); same('tutamaç kutusunun içi');
  T.click(103, 2); T.ed.input('MO'); T.click(103, 2); same('TAŞI');
  T.click(103, 2); ctrlTap(T.ed); assert.equal(T.ed.tool.gs.opt.id, 'lengthen'); T.click(103, 2); same('Uzunluğu değiştir');
  // OSNAP başka nokta bulsa da fare kıpırdamadıysa yerinde tıktır
  const find = T.ed.findSnap;
  T.ed.osnap = true; T.ed.findSnap = () => ({ x: 103, y: 0, type: 'nea' });
  T.click(103, 2); T.click(103, 2); same('OSNAP');
  T.click(98, 0); T.click(104, 4); nearP(T.e(0).endPoint, [103, 0], 'fare kıpırdadı: OSNAP üstün'); T.doc.undo();
  T.ed.osnap = false; T.ed.findSnap = find;
  T.click(103, 2); T.ed.input('@2,1'); nearP(T.e(0).endPoint, [102, 1], 'yazılan değer oturtulmaz'); T.doc.undo();
  T.click(103, 2); T.click(110, 2); nearP(T.e(0).endPoint, [110, 2]); T.doc.undo();
  T.click(103, 2); T.ed.input('B'); T.ed.input('90,0'); T.click(103, 2); nearP(T.e(0).endPoint, [113, 2], 'baz nokta değişti');
});

/** Verilen denetim noktalarıyla kübik eğri; uydurma noktaları düğümlerdeki noktalardır (C2 kübik kendi ara değer eğrisidir) */
function fitSpline(cps, knots, flag = 8) {
  const S = { type: 'SPLINE', ...base, flag, degree: 3, controlPoints: cps.map(([x, y]) => P(x, y)), knots, weights: [], fitPoints: [], numberOfControlPoints: cps.length };
  const c = curveOf(S), ts = knots.slice(3, cps.length + 1), use = flag & 1 ? ts.slice(0, -1) : ts;
  S.fitPoints = use.map((u) => P(...c.ev(u)));
  return S;
}
const thru = (e) => { const c = curveOf(e), closed = e.flag & 1, ts = e.knots.slice(3, e.controlPoints.length + 1); e.fitPoints.forEach((p, i) => nearP(c.ev(ts[i]), [p.x, p.y], 'uydurma noktası ' + i, 1e-6)); if (closed) nearP(c.ev(ts.at(-1)), [e.fitPoints[0].x, e.fitPoints[0].y]); };

test('uydurma noktalı spline: varsayılan uydurma tutamaçları; düzenleme eğriyi yeniden kurar, sıçratmaz', () => {
  const S = fitSpline([[0, 0], [5, 20], [30, 25], [40, -10], [60, 0], [70, 15]], [0, 0, 0, 0, 1, 2.5, 4, 4, 4, 4]);
  assert.deepEqual(keys(S), ['f0', 'f1', 'f2', 'f3']);
  assert.deepEqual(keys(S, { spline: 'cv' }), ['c0', 'c1', 'c2', 'c3', 'c4', 'c5']);
  const Z = structuredClone(S);
  assert.ok(stretch(Z, 'f1', 0, 0));
  Z.controlPoints.forEach((p, i) => nearP(p, [S.controlPoints[i].x, S.controlPoints[i].y], 'aynı eğri'));
  const M = structuredClone(S);
  assert.ok(stretch(M, 'f1', 4, -6));
  nearP(M.fitPoints[1], [S.fitPoints[1].x + 4, S.fitPoints[1].y - 6]); thru(M);
  const tan = (e) => [(e.controlPoints[1].x - e.controlPoints[0].x) / e.knots[4], (e.controlPoints[1].y - e.controlPoints[0].y) / e.knots[4]];
  nearP(tan(M), tan(S), 'uç teğeti korunur');
  const A = structuredClone(S);
  assert.ok(applyGripOption(A, 'f3', 'addfit', [90, 30])); assert.equal(A.fitPoints.length, 5); assert.equal(A.controlPoints.length, 7); assert.equal(A.numberOfControlPoints, 7); assert.equal(A.knots.length, 11); thru(A);
  assert.ok(applyGripOption(A, 'f0', 'remfit')); assert.equal(A.controlPoints.length, 6); thru(A);
  assert.equal(stretch(structuredClone(A), 'f0', A.fitPoints[1].x - A.fitPoints[0].x, A.fitPoints[1].y - A.fitPoints[0].y), false, 'çakışık komşu nokta');
  // yapısı standart olmayan veri (4 denetim, 3 uydurma noktası)
  const O = { type: 'SPLINE', ...base, flag: 8, degree: 3, controlPoints: [P(0, 0), P(10, 20), P(20, -20), P(30, 0)], knots: [0, 0, 0, 0, 1, 1, 1, 1], weights: [], fitPoints: [P(0, 0), P(15, 0), P(30, 0)] };
  assert.deepEqual(keys(O), ['f0', 'f1', 'f2']); assert.ok(stretch(O, 'f1', 0, 5)); assert.equal(O.controlPoints.length, 5); thru(O);
  // DENETİM noktası düzenlenince uydurma verisi bırakılır
  stretchByGrips(S, [grip(S, 'c1', { spline: 'cv' })], 1, 1); assert.deepEqual(S.fitPoints, []); assert.equal(keys(S)[0], 'c0');
});

test('uydurma noktalı spline: doğal uç, kiriş parametresi ve kapalı (periyodik) eğri', () => {
  // iki noktalı doğal eğri doğrudur ve doğru kalır
  const L = fitSpline([[0, 0], [10, 0], [20, 0], [30, 0]], [0, 0, 0, 0, 30, 30, 30, 30]);
  assert.ok(stretch(L, 'f1', 0, 30)); nearP(L.controlPoints[1], [10, 10]); nearP(L.controlPoints[2], [20, 20]); near(L.knots.at(-1), 30 * Math.SQRT2);
  assert.ok(applyGripOption(L, 'f1', 'addfit', [60, 0])); thru(L);
  const U = L.knots.slice(3, 6); near((U[2] - U[1]) / (U[1] - U[0]), 1, 'kiriş oranı'); // iki parça da 30√2
  const R = [[0, 0], [40, 0], [50, 30], [0, 40]];
  const C = fitSpline([...R, ...R.slice(0, 3)], Array.from({ length: 11 }, (_, i) => i - 3), 11);
  assert.deepEqual(keys(C), ['f0', 'f1', 'f2', 'f3']);
  const c0 = curveOf(C), Z = structuredClone(C); assert.ok(stretch(Z, 'f0', 0, 0));
  const z = curveOf(Z); for (let u = 0; u <= 4; u += 0.25) nearP(z.ev(u), c0.ev(u), 'kapalı u=' + u);
  assert.ok(stretch(C, 'f0', -10, -5)); thru(C); assert.equal(C.flag & 1, 1);
  const c = curveOf(C), h = 1e-5, a = c.ev(c.t0), b = c.ev(c.t0 + h), d = c.ev(c.t1), e = c.ev(c.t1 - h);
  near((b[0] - a[0]) / h, (d[0] - e[0]) / h, 'dikişte teğet', 1e-2); near((b[1] - a[1]) / h, (d[1] - e[1]) / h, 'dikişte teğet', 1e-2);
  // son noktası yinelenen kapalı eğri: tek tutamaç, birlikte taşınır
  const D = structuredClone(C); D.fitPoints.push({ ...D.fitPoints[0] });
  assert.deepEqual(keys(D), ['f0', 'f1', 'f2', 'f3']); assert.ok(stretch(D, 'f0', 3, 3)); assert.deepEqual(D.fitPoints[4], D.fitPoints[0]);
  assert.ok(applyGripOption(D, 'f0', 'remfit')); assert.equal(D.fitPoints.length, 4); assert.deepEqual(D.fitPoints[3], D.fitPoints[0]);
  // çok noktalı eğri hızlı çözülür
  const pts = Array.from({ length: 402 }, (_, i) => [i * 10, 20 * Math.sin(i)]), t0 = performance.now();
  const B = fitSpline(pts, [0, 0, 0, ...Array.from({ length: 400 }, (_, i) => i), 399, 399, 399]);
  assert.ok(stretch(B, 'f200', 0, 5)); thru(B); assert.ok(performance.now() - t0 < 2000);
});

test('uydurma / denetim noktaları geçişi görünümdür: çizim değişmez, sağ tık menüsünde de var', () => {
  const T = mk([fitSpline([[0, 0], [50, 200], [300, 250], [400, -100], [600, 0], [700, 150]], [0, 0, 0, 0, 1, 2.5, 4, 4, 4, 4])]); T.all();
  const n = T.doc.undoStack.length, ks = () => T.ed.allGrips().map((g) => g.k[0]).join('');
  assert.equal(ks(), 'ffff');
  assert.ok(gripOptions(T.e(0), 'f0').some((o) => o.id === 'showcv'));
  assert.ok(startGrip(T.ed, T.ed.allGrips()[0], { opt: 'showcv' })); assert.equal(T.ed.tool, null); assert.equal(ks(), 'cccccc');
  T.click(0, 0);
  for (let i = 0; i < 3; i++) { assert.notEqual(T.ed.tool.gs.opt.view, 'fit', 'Ctrl döngüsünde yok'); ctrlTap(T.ed); }
  const m = T.ed.tool.menuItems().find((x) => x.id === 'gopt:showfit'); m.act.fn();
  assert.equal(T.ed.tool, null); assert.equal(ks(), 'ffff'); assert.equal(T.doc.undoStack.length, n);
  const f1 = T.ed.allGrips()[1]; T.drag([f1.x, f1.y], [f1.x + 40, f1.y + 30]);
  nearP(T.e(0).fitPoints[1], [f1.x + 40, f1.y + 30]); assert.equal(T.doc.undoStack.length, n + 1); thru(T.e(0));
});
