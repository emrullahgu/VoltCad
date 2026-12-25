// Dosyadan açılan ölçü SCALE'den sonra eski değerini gösteriyordu (30 → 30; kaydedilip açılınca 60).
// Ekran yazısı, dimValue ve LISP ölçümü her ölçü türünde, düzenlemeden ve yeniden açmadan güncel olmalı.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cizim } from './_senaryo.js';
import { reopen, dims } from './_dimrt.mjs';
import { tess, I } from '../src/geometry.js';
import { dimValue } from '../src/smartdim.js';
import { dimMeasure } from '../src/lispdim.js';
import { nativizeDim } from '../src/dim/nativize.js';

const P = (x, y) => ({ x, y, z: 0 });
const near = (a, b, m) => assert.ok(Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(b)), `${m}: ${a} ≈ ${b}`);
const shown = (e, doc) => { const o = []; tess(e, { m: I, layer: null, color: null, blocks: doc.blocks, styles: doc.textStyles, depth: 0 }, o); return o.filter((p) => p.t === 'text').map((p) => p.str).join('|'); };
// her türün değeri 30 birim; açısal 90°
const KINDS = {
  dogrusal: ['', { dimensionType: 0, rotationAngle: 0, subDefinitionPoint1: P(0, 0), subDefinitionPoint2: P(30, 5), definitionPoint: P(30, 15) }],
  dondurulmus: ['', { dimensionType: 0, rotationAngle: Math.PI / 2, subDefinitionPoint1: P(0, 0), subDefinitionPoint2: P(5, 30), definitionPoint: P(15, 30) }],
  hizali: ['', { dimensionType: 1, rotationAngle: 0, subDefinitionPoint1: P(0, 0), subDefinitionPoint2: P(18, 24), definitionPoint: P(10, 30) }],
  yaricap: ['R', { _kind: 'rad', centerPoint: P(5, 5), radius: 30, arcPoint: P(40, 5) }],
  cap: ['Ø', { _kind: 'dia', centerPoint: P(5, 5), radius: 15, arcPoint: P(30, 5) }],
  acisal: ['', { _kind: 'ang', centerPoint: P(0, 0), firstPoint: P(30, 0), arcPoint: P(0, 30), textPoint: P(14, 14) }],
  koordinatX: ['', { _kind: 'ord', _axis: 'X', basePoint: P(0, 0), firstPoint: P(30, 5), textPoint: P(30, 20) }],
  koordinatY: ['', { _kind: 'ord', _axis: 'Y', basePoint: P(0, 0), firstPoint: P(5, 30), textPoint: P(20, 30) }],
};
/** Türün ölçüsünü yazıp komut düzeneğinin içine açar: ölçü ham (dosya) ölçüsüdür */
async function opened(kind, extra = {}) {
  const src = cizim(), c = cizim();
  src.doc.addEntities('t', [{ type: 'DIMENSION', _native: true, layer: '0', colorIndex: 256, text: '', _dimTxt: 2.5, _prec: 2, ...KINDS[kind][1], ...extra }]);
  await reopen(src.doc, c.doc);
  const e = () => dims(c.doc)[0];
  assert.ok(!e()._native && e()._pass?.rec, 'ham ölçü');
  return { c, e, id: c.doc.order.find((i) => c.doc.items.get(i).e.type === 'DIMENSION') };
}
/** v: birim değer; metin: beklenen yazı (yoksa türün öneki + v × lfac) */
function check(kind, e, doc, v, { lfac = 1, text = null, m = '' } = {}) {
  const ang = kind === 'acisal', msg = `${kind} ${m}`;
  assert.equal(shown(e, doc), text ?? (ang ? '90°' : KINDS[kind][0] + +(v * lfac).toFixed(2)), msg);
  near(dimValue(e), ang ? 90 : v, `${msg} dimValue`);
  near(dimMeasure(e), ang ? Math.PI / 2 : v, `${msg} LISP`);
}

for (const kind of Object.keys(KINDS)) {
  test(`${kind}: SCALE (çarpan, referans), geri al / yinele, yeniden aç`, async () => {
    const { c, e } = await opened(kind);
    check(kind, e(), c.doc, 30, { m: 'açılış' });
    c.go('SC', 'ALL', '', '0,0', '2'); check(kind, e(), c.doc, 60, { m: 'çarpan' });
    c.go('U'); check(kind, e(), c.doc, 30, { m: 'geri al' });
    c.go('REDO'); check(kind, e(), c.doc, 60, { m: 'yinele' });
    c.go('SC', 'ALL', '', '7,3', 'R', '10', '5'); check(kind, e(), c.doc, 30, { m: 'referans' });
    c.go('SC', 'ALL', '', '7,3', 'R', '10', '15'); check(kind, e(), c.doc, 45, { m: 'referans 2' });
    assert.ok(!e()._native, 'ölçü hâlâ dosya ölçüsü');
    const d = await reopen(c.doc); check(kind, dims(d)[0], d, 45, { m: 'yeniden açma' });
    check(kind, nativizeDim(c.doc, e()), c.doc, 45, { m: 'düzenleme' });
  });

  test(`${kind}: ölçek + döndürme + aynalama, DIMLFAC, kullanıcı metni`, async () => {
    const a = 0.4, rot = [Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), 5, 7], mir = [-1, 0, 0, 1, 3, 0], sc = [2, 0, 0, 2, 1, 1];
    for (const seq of [[rot, sc], [sc, mir], [mir, sc, rot]]) {
      const { c, e, id } = await opened(kind);
      for (const m of seq) c.doc.transformIds('m', [id], m, false);
      check(kind, e(), c.doc, 60, { m: `dizi ${seq.length}` });
      const d = await reopen(c.doc); check(kind, dims(d)[0], d, 60, { m: 'dizi, yeniden açma' });
    }
    const pre = KINDS[kind][0], ang = kind === 'acisal';
    for (const [x, o] of [[{ _lfac: 10 }, { lfac: 10 }], [{ text: 'A <> m' }, { text: ang ? 'A 90° m' : `A ${pre}60 m` }], [{ text: 'SABİT' }, { text: 'SABİT' }], [{ text: '30' }, { text: '30' }]]) {
      const { c, e, id } = await opened(kind, x);
      c.doc.transformIds('s', [id], sc, false);
      check(kind, e(), c.doc, 60, { ...o, m: JSON.stringify(x) });
      const d = await reopen(c.doc); check(kind, dims(d)[0], d, 60, { ...o, m: JSON.stringify(x) + ' yeniden açma' });
    }
  });
}

test('iki doğrulu açısal ölçü (DXF 70 = 2) ölçekle değişmez', () => {
  const e = { type: 'DIMENSION', dimensionType: 2, definitionPoint: P(0, 30), textPoint: P(12, 12), measurement: 0, _xf: [3, 0, 0, 3, 0, 0],
    _pass: { rec: [[100, 'AcDbDimension'], [10, 0], [20, 30], [70, 2], [100, 'AcDb2LineAngularDimension'], [13, 10], [23, 0], [14, 30], [24, 0], [15, 0], [25, 10], [16, 14], [26, 14]] } };
  near(dimValue(e), 90, 'dimValue'); near(dimMeasure(e), Math.PI / 2, 'LISP');
});

test('blok grafiği olmayan dosya ölçüsü de ölçekten sonra güncel değeri çizer', async () => {
  for (const kind of ['dogrusal', 'hizali']) {
    const { c, e, id } = await opened(kind);
    c.doc.blocks.delete(e().name);
    c.doc.transformIds('s', [id], [2, 0, 0, 2, 0, 0], false);
    assert.equal(+shown(e(), c.doc).replace(',', '.'), 60, kind);
  }
});
