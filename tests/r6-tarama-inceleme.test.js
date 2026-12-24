// r6 tarama bağımsız inceleme: yazılan tutamaçlar, aynalanmış taramalar, çoklu HATCHEDIT, HPSEPARATE + nesne seçimi
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { boundaryPathOf, findRegionAt, makeAssoc, ringPath } from '../src/hatchassoc.js';
import { hatchNetArea } from '../src/hatchgeom.js';
import { hatchSettingsOf } from '../src/hatchpat.js';
import { applyHatchEdits, currentHatchSettings, editedHatch, fieldsFor, hatchEditInit, reassociate } from '../src/ext/hatch2.js';
import { hatchTool } from '../src/ext/hatch3.js';
import { hatchWithOrigin } from '../src/ext/hatch4.js';
import { setSysvar } from '../src/ext-api.js';
import { writeDxf2004 } from '../src/dxf2004.js';

const near = (a, b, rel = 1e-9) => assert.ok(Math.abs(a - b) <= rel * Math.max(1, Math.abs(b)), `${a} ≠ ${b}`);
const L = (a, b, c, d) => ({ type: 'LINE', layer: '0', colorIndex: 256, startPoint: { x: a, y: b }, endPoint: { x: c, y: d } });
const C = (x, y, r) => ({ type: 'CIRCLE', layer: '0', colorIndex: 256, center: { x, y }, radius: r });
const R = (a, b, c, d, type = 'LWPOLYLINE') => ({ type, layer: '0', colorIndex: 256, flag: 1, vertices: [{ x: a, y: b }, { x: c, y: b }, { x: c, y: d }, { x: a, y: d }] });
const mk = (es) => { const d = new CadDocument(); d.addEntities('x', es); return d; };
const PI = Math.PI, V = [-500, -500, 1500, 1500];
const ids = (d, f) => [...d.items.values()].filter((q) => f(q.e)).map((q) => q.id);
const ED = (d, sel = []) => ({ doc: d, sel: new Set(sel), app: { message() {} }, r: { viewRect: () => V, view: { s: 1 } }, tol: () => 1, hitTest: () => null, setPrompt() {}, selectionChanged() {}, finishTool() {}, newEntityProps: () => ({ layer: '0', colorIndex: 256 }) });

/** DXF kayıtları: [{tür, çiftler}] */
function records(txt) {
  const l = txt.split(/\r?\n/), out = [];
  for (let i = 0; i + 1 < l.length; i += 2) { const c = +l[i]; if (c === 0) out.push({ type: l[i + 1], p: [] }); else out.at(-1)?.p.push([c, l[i + 1]]); }
  return out;
}
const val = (r, c) => r.p.find((q) => q[0] === c)?.[1];
/** Dosyadaki taramanın 71 değeri ve 330 başvurularının gösterdiği kayıt türleri */
function written(d) {
  const rs = records(writeDxf2004(d)), h = rs.find((r) => r.type === 'HATCH');
  const k = h.p.findIndex((q) => q[0] === 91), refs = h.p.slice(k).filter((q) => q[0] === 330).map((q) => q[1]);
  const src = refs.map((x) => rs.find((r) => val(r, 5) === x));
  return { assoc: val(h, 71), types: src.map((r) => r?.type), back: src.every((r) => r?.p.some((q) => q[0] === 330 && q[1] === val(h, 5))) };
}

test('DXF: eski tip POLYLINE sınırı ve şablonla çakışan tutamaçlar ilişkiyi düşürmez', () => {
  for (const type of ['LWPOLYLINE', 'POLYLINE2D']) for (const low of [false, true]) {
    const src = R(0, 0, 100, 50, type);
    if (low) src.handle = '1F';
    const d = mk([src]), o = d.items.get(ids(d, (e) => e.type === type)[0]).e;
    const h = { type: 'HATCH', layer: '0', colorIndex: 256, patternName: 'SOLID', solidFill: 1, hatchStyle: 0, associativity: 1, boundaryPaths: [boundaryPathOf(o)], _hassoc: { v: 1, o: [o.uid] } };
    if (low) h.handle = '2';
    d.addEntities('h', [h]);
    assert.deepEqual(written(d), { assoc: '1', types: [type === 'POLYLINE2D' ? 'POLYLINE' : type], back: true }, `${type} ${low}`);
  }
});

const base = () => ({ ...currentHatchSettings(), originMode: 'current', style: 0, assoc: false, separate: false });
const pat = (path, o = {}) => ({ type: 'HATCH', layer: '0', colorIndex: 256, ...fieldsFor({ ...base(), kind: 'pattern', patternName: 'ANSI31', scale: 1, angle: 0, ...o }, [path]), boundaryPaths: [path] });
/** Aynalanmış düzlem (OCS z = −1): dünyada x → −x */
const mirrored = (e) => ({ ...e, extrusionDirection: { x: 0, y: 0, z: -1 } });

test('aynalanmış tarama: orijin komutu ve HATCHEDIT orijin kipleri dünya koordinatındadır', () => {
  const e = mirrored(pat(boundaryPathOf(R(-110, 0, -10, 50)))); // dünyada x 10…110
  const o = hatchWithOrigin(e, [100, 50]);
  assert.deepEqual([o._hatchOrigin.x, o._hatchOrigin.y], [-100, 50]);
  near(o.definitionLines[0].base.x - e.definitionLines[0].base.x, -100);
  const init = hatchEditInit(o);
  assert.deepEqual([init.origin.x, init.origin.y], [100, 50]); // iletişim kutusunda dünya koordinatı
  assert.deepEqual(editedHatch(o, { ...init, originMode: 'xy' })._hatchOrigin, { x: -100, y: 50 });
  assert.deepEqual(editedHatch(o, { ...init, originMode: 'bl' })._hatchOrigin, { x: -10, y: 0 });
  assert.deepEqual(editedHatch(o, { ...init, originMode: 'tr' })._hatchOrigin, { x: -110, y: 50 });
  assert.deepEqual(editedHatch(o, init)._hatchOrigin, { x: -100, y: 50 });
  // OCS sayıları dünyadaki başka bir nesneyle çakışsa da ona ilişkilendirilmez
  const d = mk([R(-110, 0, -10, 50)]), [h] = d.addEntities('h', [e]);
  assert.equal(reassociate(d, d.items.get(h)), null);
});

test('çoklu HATCHEDIT: dolu taramayla açılınca girilen desen, ölçek ve açı hepsine; dokunulmayan ölçek kendinde kalır', () => {
  const run = (S) => {
    const d = new CadDocument(), hs = d.addEntities('h', [pat(boundaryPathOf(R(0, 0, 10, 10)), { kind: 'solid' }), pat(boundaryPathOf(R(20, 0, 30, 10)), { scale: 5, angle: 30 })]);
    const its = hs.map((id) => d.items.get(id)), init = hatchEditInit(its[0].e);
    applyHatchEdits(ED(d), its, { ...structuredClone(init), kind: 'pattern', patternName: 'ANSI32', patternObj: null, ...S }, init);
    return hs.map((id) => { const s = hatchSettingsOf(d.items.get(id).e); return [s.patternName, s.scale, s.angle]; });
  };
  assert.deepEqual(run({ scale: 2, angle: 45 }), [['ANSI32', 2, 45], ['ANSI32', 2, 45]]);
  setSysvar('HPSCALE', 1); setSysvar('HPANG', 0); setSysvar('HPNAME', 'ANSI31');
  assert.deepEqual(run({}), [['ANSI32', 1, 0], ['ANSI32', 5, 30]]);
});

test('HPSEPARATE: çizgilerle çevrili odada seçilen kolon ada kalır, alan iki kez dolmaz; ayrı odalar ayrı tarama', async () => {
  const room = (x) => [L(x, 0, x + 100, 0), L(x + 100, 0, x + 100, 100), L(x + 100, 100, x, 100), L(x, 100, x, 0), C(x + 50, 50, 10)];
  try {
    setSysvar('HPASSOC', 1); setSysvar('HPSEPARATE', 1); setSysvar('HPISLANDDETECTION', 0); setSysvar('HPNAME', 'SOLID');
    const d = mk([...room(0), ...room(200)]);
    await hatchTool(ED(d, ids(d, () => true)), { dialog: false }).finish();
    const h = ids(d, (e) => e.type === 'HATCH');
    assert.equal(h.length, 2);
    for (const id of h) { near(hatchNetArea(d.items.get(id).e), 1e4 - 100 * PI); assert.ok(d.items.get(id).e._hassoc); }
    d.modifyIds('r', ids(d, (e) => e.type === 'CIRCLE' && e.center.x === 50), (e) => { e.radius = 20; });
    assert.deepEqual(h.map((id) => Math.round(hatchNetArea(d.items.get(id).e))).sort(), [Math.round(1e4 - 400 * PI), Math.round(1e4 - 100 * PI)].sort());
  } finally { setSysvar('HPSEPARATE', 0); setSysvar('HPNAME', 'ANSI31'); }
});

test('sınırın tümü döndürülür, ölçeklenir ya da aynalanırsa (tarama seçilmeden) tarama aynı yüzde kalır', () => {
  // çerçeveyi kesen uzun çizgiler: eski yerindeki kenarlarla örtüşen başka yüzler de vardır
  const src = () => [L(0, 0, 100, 0), L(100, 0, 100, 100), L(100, 100, 0, 100), L(0, 100, 0, 0), L(30, -200, 30, 300), L(-200, 20, 300, 20), C(65, 60, 10)];
  const about = (a, b, c, d) => [a, b, c, d, 50 - a * 50 - c * 50, 50 - b * 50 - d * 50], cs = Math.cos(0.3), sn = Math.sin(0.3);
  for (const [x, y, A] of [[60, 90, 70 * 80 - 100 * PI], [10, 50, 30 * 80], [10, 10, 600], [65, 60, 100 * PI]]) {
    for (const m of [about(0, 1, -1, 0), about(-1, 0, 0, -1), about(cs, sn, -sn, cs), about(-1, 0, 0, 1), about(2, 0, 0, 2)]) {
      const d = mk(src()), all = ids(d, () => true), r = findRegionAt(d, x, y, { view: V, nested: true });
      const h = { type: 'HATCH', layer: '0', colorIndex: 256, patternName: 'SOLID', solidFill: 1, hatchStyle: 0, associativity: 1, boundaryPaths: [r.outer, ...r.islands].map(ringPath), _hassoc: makeAssoc(d, { regions: [{ ...r, seed: [x, y] }] }) };
      const [id] = d.addEntities('h', [h]);
      near(hatchNetArea(d.items.get(id).e), A);
      d.transformIds('t', all, m);
      const e = d.items.get(id).e, s = e._hassoc?.s[0], back = findRegionAt(d, m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5], { view: V, nested: true });
      near(hatchNetArea(e), A * Math.abs(m[0] * m[3] - m[1] * m[2]), 1e-6);
      assert.ok(s && Math.abs(Math.abs(back.area) - hatchNetArea(e)) < 1e-3);
      const b = d.items.get(id).bbox, X = m[0] * x + m[2] * y + m[4], Y = m[1] * x + m[3] * y + m[5];
      assert.ok(X >= b[0] && X <= b[2] && Y >= b[1] && Y <= b[3], `${x},${y} ${m}`);
      d.undo(); near(hatchNetArea(d.items.get(id).e), A);
    }
  }
});

test('dosya taramasının kaynakları çözülemeyen kopyası ilişkisizdir (71 = 0)', () => {
  const d = new CadDocument(), p = boundaryPathOf(R(0, 0, 10, 10));
  const [id] = d.addEntities('kopya', [{ type: 'HATCH', layer: '0', colorIndex: 256, patternName: 'SOLID', solidFill: 1, hatchStyle: 0, associativity: 1, boundaryPaths: [p], _hsrc: [['FFFF']] }]);
  const e = d.items.get(id).e;
  assert.deepEqual([e._hsrc, e._hassoc, e.associativity], [undefined, undefined, 0]);
  assert.equal(written(d).assoc, '0');
});
