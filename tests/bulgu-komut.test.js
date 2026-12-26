// Komut denetimi (bulgu-komut): düzenleme komutlarının komut satırından denemesi. Her sınama düzeltmeden önce kırmızıydı.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { Editor } from '../src/editor.js';
import { gv, sv } from '../src/cmdvars.js';
import '../src/ext/trimmodes.js';
import '../src/ext/offset2d.js';
import '../src/ext/geomtools.js';
import '../src/ext/editcmds.js';
import '../src/ext/arrays.js';
import '../src/ext/klasikcli.js';
import '../src/ext/hatch2.js';
import '../src/ext/hatch3.js';
import '../src/ext/hatchcli.js';

const B = { layer: '0', colorIndex: 256 }, D = Math.PI / 180, DOWN = { x: 0, y: 0, z: -1 };
const line = (a, b, c, d, o = {}) => ({ type: 'LINE', ...B, startPoint: { x: a, y: b, z: 0 }, endPoint: { x: c, y: d, z: 0 }, ...o });
const arc = (x, y, r, a, b, o = {}) => ({ type: 'ARC', ...B, center: { x, y, z: 0 }, radius: r, startAngle: a * D, endAngle: b * D, ...o });
const circ = (x, y, r, o = {}) => ({ type: 'CIRCLE', ...B, center: { x, y, z: 0 }, radius: r, ...o });
const poly = (v, closed = false, o = {}) => ({ type: 'LWPOLYLINE', ...B, flag: closed ? 1 : 0, constantWidth: 0, vertices: v.map(([x, y, b = 0]) => ({ x, y, bulge: b })), ...o });
const near = (a, b, eps = 1e-6, m = '') => assert.ok(Math.abs(a - b) <= eps, `${m} ${a} ≈ ${b}`);

function rig(ents = [], { s = 10, cx = 0, cy = 0, layers = [] } = {}) {
  const doc = new CadDocument(); for (const l of layers) doc.ensureLayer ? doc.ensureLayer(l.name) : 0;
  for (const l of layers) doc.layers.set(l.name, { ...doc.layers.get('0'), ...l });
  const ids = ents.length ? doc.addEntities('x', ents) : [], msgs = [];
  const renderer = {
    canvas: { addEventListener() {} }, selection: new Set(), view: { s, cx, cy }, W: 800, H: 600,
    viewRect: () => [cx - 400 / s, cy - 300 / s, cx + 400 / s, cy + 300 / s], toScreen: (x, y) => [(x - cx) * s + 400, 300 - (y - cy) * s], toWorld: (x, y) => [(x - 400) / s + cx, (300 - y) / s + cy],
    request() {}, requestOverlay() {}, zoomExtents() {}, zoomBox() {},
  };
  const ed = new Editor({ renderer, doc, message: (m) => msgs.push(m), prompt() {}, onTool() {}, showText: (a, b) => { msgs.push(b); return true; } });
  sv(ed, 'TRIMMODE', 1); sv(ed, 'TRIMEXTENDMODE', 1); sv(ed, 'EDGEMODE', 0); sv(ed, 'FILLETRAD', 0);
  const R = {
    ed, doc, ids, msgs, go(...q) { for (const x of q) ed.input(String(x)); return R; },
    all: (ty) => doc.order.map((id) => doc.items.get(id).e).filter((e) => !ty || e.type === ty),
    idle() { assert.equal(ed.tool, null, 'komut bitti: ' + ed.tool?.prompt); return R; },
  };
  return R;
}
const sweep = (e) => ((e.endAngle - e.startAngle) / D % 360 + 360) % 360;

test('JOIN: değen iki çeyrek yay, seçim sırası ne olursa olsun yarım dairedir (tam daire değil)', () => {
  for (const list of [[arc(0, 0, 5, 0, 90), arc(0, 0, 5, 90, 180)], [arc(0, 0, 5, 90, 180), arc(0, 0, 5, 0, 90)]]) {
    const R = rig(list).go('JOIN', 'ALL', '').idle(), e = R.all()[0];
    assert.equal(R.all().length, 1); assert.equal(e.type, 'ARC');
    near(sweep(e), 180); near(Math.sin(e.startAngle), 0); near(Math.cos(e.startAngle), 1);
  }
  // kaynak seçilip öteki sonradan verilince de; ters normalde (aynalanmış çizim) de
  const S = rig([arc(0, 0, 5, 90, 180), arc(0, 0, 5, 0, 90)]).go('JOIN', '-3.53553,3.53553', '3.53553,3.53553', '');
  assert.equal(S.all()[0].type, 'ARC'); near(sweep(S.all()[0]), 180);
  // aradaki boşluk kaynaktan saat yönünün tersine dolar (belgelenmiş AutoCAD kuralı) — değişmedi
  const G = rig([arc(0, 0, 5, 100, 180), arc(0, 0, 5, 0, 90)]).go('JOIN', 'ALL', ''); near(sweep(G.all()[0]), 350);
  // gerçekten tam tur olan yaylar daire olur
  assert.equal(rig([arc(0, 0, 5, 90, 270), arc(0, 0, 5, 270, 90)]).go('JOIN', 'ALL', '').all()[0].type, 'CIRCLE');
});

test('JOIN: ters normalli iki yarım yay daire olunca yerinde kalır', () => {
  const o = { extrusionDirection: DOWN }; // OCS merkezi (-10, 3) → dünya (10, 3)
  const R = rig([arc(-10, 3, 5, 0, 180, o), arc(-10, 3, 5, 180, 0, o)]), b0 = R.doc.items.get(R.ids[0]).bbox;
  R.go('JOIN', 'ALL', '').idle();
  assert.equal(R.all()[0].type, 'CIRCLE');
  const b = R.doc.items.get(R.doc.order[0]).bbox; near((b[0] + b[2]) / 2, (b0[0] + b0[2]) / 2, 0.02); near((b[0] + b[2]) / 2, 10, 0.02);
});

test('JOIN: değen elips yayları seçim sırasından bağımsız yarım elipstir', () => {
  const el = (a, b) => ({ type: 'ELLIPSE', ...B, center: { x: 0, y: 0, z: 0 }, majorAxisEndPoint: { x: 8, y: 0, z: 0 }, axisRatio: 0.5, startAngle: a * D, endAngle: b * D, extrusionDirection: { x: 0, y: 0, z: 1 } });
  const R = rig([el(90, 180), el(0, 90)]).go('JOIN', 'ALL', '').idle();
  assert.equal(R.all().length, 1); near(sweep(R.all()[0]), 180, 1e-4);
});

test('-HATCH: desen açısı geçerli UCS X ekseninden ölçülür (HPANG varsayılanı girilen değerde kalır)', () => {
  const R = rig([poly([[0, 0], [10, 0], [10, 10], [0, 10]], true)]);
  R.ed.setUcs({ o: [0, 0], a: 30 * D });
  R.go('-HATCH', 'P', 'ANSI31', '1', '15', '#5,2', '').idle(); // iç nokta UCS'de
  const h = R.all('HATCH')[0];
  near(h.patternAngle / D, 45); near(h.definitionLines[0].angle / D, 90); // ANSI31 çizgisi 45°: 45 + 15 + 30
  assert.equal(gv(R.ed, 'HPANG'), 15);
  const W = rig([poly([[0, 0], [10, 0], [10, 10], [0, 10]], true)]).go('-HATCH', 'P', 'ANSI31', '1', '15', '#5,2', ''); // WCS: eskisi gibi
  near(W.all('HATCH')[0].patternAngle / D, 15);
});
