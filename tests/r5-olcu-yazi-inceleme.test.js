// Ölçü / yazı / kılavuz işinin bağımsız incelemesinde bulunan kusurların gerileme testleri
import test from 'node:test';
import assert from 'node:assert/strict';
import '../src/ext/dxfcompat.js';
import '../src/ext/vcad2.js';
import '../src/ext/dxfpass.js';
import '../src/ext/dimstyle.js';
import '../src/ext/annot.js';
import '../src/ext/dimtools.js';
import '../src/ext/texttools.js';
import { CadDocument, transformEntity } from '../src/document.js';
import { tess, I } from '../src/geometry.js';
import { propsFromStyle, normalizeStyle } from '../src/dimstyle.js';
import { moveDimText } from '../src/dim/edit.js';
import { nativizeDim } from '../src/dim/nativize.js';
import { makeWipeout } from '../src/wipeout.js';
import { reopen, dims } from './_dimrt.mjs';

const P = (x, y) => ({ x, y, z: 0 });
const st = (v) => propsFromStyle(normalizeStyle({ DIMTXT: 2.5, DIMASZ: 2.5, DIMDEC: 2, ...v }, 'S'), {});
const dim = (v, o) => ({ type: 'DIMENSION', _native: true, layer: '0', colorIndex: 256, text: '', ...st(v), ...o });
const lin = (v = {}, o = {}) => dim(v, { dimensionType: 0, rotationAngle: 0, subDefinitionPoint1: P(0, 0), subDefinitionPoint2: P(40, 0), definitionPoint: P(40, 15), ...o });
const rad = (v = {}, o = {}) => dim(v, { _kind: 'rad', centerPoint: P(0, 0), radius: 10, arcPoint: P(14, 0), ...o });
const prims = (e, doc) => { const out = []; tess(e, { m: I, layer: null, color: null, blocks: doc?.blocks || new Map(), styles: doc?.textStyles, depth: 0 }, out); return out; };
const pts = (l) => l.flatMap((p) => { const a = p.t === 'text' ? [p.x, p.y] : p.pts || p.rings.flat(), r = []; for (let i = 0; i < a.length; i += 2) r.push([a[i], a[i + 1]]); return r; });
const same = (a, b, eps = 1e-6) => { assert.equal(a.length, b.length); a.forEach((p, i) => assert.ok(Math.hypot(p[0] - b[i][0], p[1] - b[i][1]) < eps, `${i}: ${p} / ${b[i]}`)); };
const docOf = (...ents) => { const d = new CadDocument(); d.addEntities('t', ents); return d; };

test('yazısı taşınmış yarıçap ölçüsü taşınınca kılavuz ucu iki kez kaymaz', () => {
  const e = rad({ DIMTMOVE: 0 });
  moveDimText(e, P(20, 12));
  const f = structuredClone(e);
  transformEntity(f, [1, 0, 0, 1, 100, -30]);
  same(pts(prims(e)).map(([x, y]) => [x + 100, y - 30]), pts(prims(f)));
});

test('sabit uzatma çizgisi (DIMFXLON) varsayılan boyda da ölçekle büyür', () => {
  const e = lin({ DIMFXLON: 1 }, { definitionPoint: P(40, 30), text: 'x' }), f = structuredClone(e);
  transformEntity(f, [3, 0, 0, 3, 0, 0]);
  same(pts(prims(e)).map(([x, y]) => [x * 3, y * 3]), pts(prims(f)));
});

test('açı / yay ölçüsü aynalanınca DIMSE1, DIMSD1 aynı uçta kalır', () => {
  for (const k of ['ang', 'arclen']) {
    const e = dim({ DIMSE1: 1, DIMSD1: 1 }, { _kind: k, text: ' ', centerPoint: P(0, 0), firstPoint: P(20, 0), arcPoint: P(0, 20), textPoint: P(20, 20) }), f = structuredClone(e);
    transformEntity(f, [-1, 0, 0, 1, 0, 0]);
    const bb = (l) => [Math.min(...l.map((p) => p[0])), Math.min(...l.map((p) => p[1])), Math.max(...l.map((p) => p[0])), Math.max(...l.map((p) => p[1]))].map((v) => Math.round(v * 1e6) / 1e6 + 0);
    assert.deepEqual(bb(pts(prims(f))), bb(pts(prims(e)).map(([x, y]) => [-x, y])), k);
  }
});

test('stilsiz ölçü yeniden açılıp düzenlenince boyunu, rengini, ok biçimini ve hanesini korur', async () => {
  for (const name of ['Standard', 'BaskaCizim']) {
    const d = docOf(lin({ DIMTXT: 50, DIMASZ: 40, DIMTSZ: 10, DIMCLRD: 1, DIMDEC: 3 }, { styleName: name, _jog: 0.25 }), lin({ DIMTXT: 50, DIMASZ: 40, DIMTSZ: 10, DIMCLRD: 1, DIMDEC: 3 }, { styleName: name }));
    const d2 = await reopen(d);
    for (const e of dims(d2)) {
      const n = nativizeDim(d2, e);
      assert.equal(n._dimTxt, 50); assert.equal(n._dimAsz, 40); assert.equal(n._prec, 3); assert.equal(n.styleName, name);
      assert.equal(n._dv.DIMTSZ, 10); assert.equal(n._dv.DIMCLRD, 1);
    }
  }
});

test('denetim çerçeveli / kırılmış yarıçap ve kırıklı yarıçap ölçüsü yeniden açılınca aynı çizilir', async () => {
  const insp = { shape: 'round', label: 'A', rate: '100%' };
  const jog = dim({}, { _kind: 'jog', centerPoint: P(0, 0), radius: 30, arcPoint: P(18, 0), _ovr: P(4, 3), _jogPt: P(12, 0), _txtPt: P(25, 14) });
  const ord = dim({ DIMTIH: 1 }, { _kind: 'ord', _axis: 'X', basePoint: P(0, 0), firstPoint: P(10, 5), textPoint: P(30, 20), _txtPt: P(44, 22), _insp: insp });
  const d = docOf(rad({}, { _insp: insp }), rad({}, { arcPoint: P(6, 0), _brk: [{ x: 3, y: 0, r: 1 }] }), jog, ord), d2 = await reopen(d);
  const B = dims(d2);
  d.order.forEach((id, i) => { assert.ok(B[i]._native); same(pts(prims(d.items.get(id).e, d)), pts(prims(B[i], d2)), 1e-4); });
});

test('çok sayıda kırılma dosyada saklanır; sığmayan liste öbür verileri götürmez', async () => {
  const brk = (n) => Array.from({ length: n }, (_, i) => ({ x: 0.123456789 * i, y: 15, r: 0.05 }));
  const [a, b] = dims(await reopen(docOf(lin({}, { _brk: brk(150) }), lin({}, { _brk: brk(3000), _jog: 0.25 }))));
  assert.equal(a._brk.length, 150);
  a._brk.forEach((q, i) => assert.ok(Math.abs(q.x - 0.123456789 * i) < 1e-6 && q.r === 0.05));
  assert.equal(b._jog, 0.25);
});

test('çerçevesiz maske (TEXTMASK) ve ölçü yazısı zemini yeniden açılınca çerçeve kazanmaz', async () => {
  const w = (frame, x) => makeWipeout([[x, 0], [x + 10, 0], [x + 10, 5], [x, 5]], { layer: '0', colorIndex: 256 }, { frame });
  const frames = (d) => d.order.map((id) => d.items.get(id).e).filter((e) => e.type === 'WIPEOUT').map((e) => e._frame !== false);
  assert.deepEqual(frames(await reopen(docOf(w(false, 0)))), [false]);
  const d2 = await reopen(docOf(w(false, 0), w(true, 20), lin({ DIMTFILL: 1 })));
  assert.deepEqual(frames(d2), [false, true]);
  const inDim = [...d2.blocks.values()].filter((b) => /^\*D/.test(b.name)).flatMap((b) => b.entities).filter((e) => e.type === 'WIPEOUT');
  assert.ok(inDim.length && inDim.every((e) => e._frame === false));
});
