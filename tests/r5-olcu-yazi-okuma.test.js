// Ölçü / yazı / kılavuz işinin okuma denetiminde bulunan kusurların gerileme testleri: R2007+ ölçü değişkenleri, MLEADER stilleri
import test from 'node:test';
import assert from 'node:assert/strict';
import '../src/ext/dxfcompat.js';
import '../src/ext/vcad2.js';
import '../src/ext/dxfpass.js';
import '../src/ext/dimstyle.js';
import '../src/ext/annot.js';
import '../src/ext/dimtools.js';
import { CadDocument, transformEntity } from '../src/document.js';
import { propsFromStyle, normalizeStyle, styleTable, styleFromRecord, isAcadDefaultStandard, overrideDimsChanges, dimXdata, setDimXdata } from '../src/dimstyle.js';
import { nativizeDim, dimChanges } from '../src/dim/nativize.js';
import { buildMLeader, normalizeStyle as mlStyle, styleTable as mlStyles } from '../src/mleader.js';
import { commitStyles, mlStyleUsed } from '../src/ext/mleaderui.js';
import { reopen, dims } from './_dimrt.mjs';

const P = (x, y) => ({ x, y, z: 0 });
const lin = (s, o = {}) => ({ type: 'DIMENSION', _native: true, layer: '0', colorIndex: 256, text: '', ...propsFromStyle(s, {}), dimensionType: 0, rotationAngle: 0, subDefinitionPoint1: P(0, 0), subDefinitionPoint2: P(40, 0), definitionPoint: P(40, 15), ...o });
/** S1 stilli tek ölçü; ovr DIMOVERRIDE yoluyla uygulanır */
const docWith = (style, ovr = null, name = 'S1') => {
  const d = new CadDocument(), S = (styleTable(d)[name] = normalizeStyle({ DIMTXT: 3, DIMDEC: 2, ...style }, name));
  const [id] = d.addEntities('t', [lin(S)]);
  if (ovr) d.commit('ovr', overrideDimsChanges(d, [id], ovr));
  return d;
};
const edit = (d, text = 'yeni') => { const { changes } = dimChanges(d, [...d.items.keys()], (e) => { e.text = text; }); d.commit('yazı', changes); return dims(d); };

test('DIMFXLON açık, DIMFXL varsayılan (1) stil yeniden açılınca boyunu korur', async () => {
  for (const [fx, sc] of [[1, 1], [1, 2], [5, 1]]) {
    const d = docWith({ DIMFXLON: 1, DIMFXL: fx, DIMSCALE: sc }), dv0 = dims(d)[0]._dv;
    const d2 = await reopen(d), S = styleTable(d2).S1;
    assert.deepEqual([S.DIMFXLON, S.DIMFXL, S.DIMJOGANG], [1, fx, 45]);
    assert.deepEqual(edit(d2)[0]._dv, dv0);
    assert.equal(styleTable(await reopen(d2)).S1.DIMFXL, fx);
  }
  // sabit boy kapalıyken de değer 0'a dönmez
  assert.equal(styleTable(await reopen(docWith({ DIMTFILL: 1 }))).S1.DIMFXL, 1);
});

test('yalnız R2007+ değişkeni değişen Standard stili yeniden açılınca korunur', async () => {
  for (const v of [{ DIMTFILL: 1 }, { DIMFXLON: 1, DIMFXL: 4 }, { DIMARCSYM: 2 }, { DIMJOGANG: 60 }]) {
    const d = new CadDocument(); styleTable(d).Standard = normalizeStyle({ DIMDEC: 2, ...v }, 'Standard');
    d.addEntities('t', [lin(styleTable(d).Standard)]);
    const S = styleTable(await reopen(d)).Standard;
    for (const [k, x] of Object.entries(v)) assert.ok(Math.abs(S[k] - x) < 1e-9, `${k}: ${S[k]}`);
  }
});

test('DWG kaydındaki DIMJOGANG radyandır', () => {
  assert.equal(Math.round(styleFromRecord({ name: 'A', DIMJOGANG: Math.PI / 6 }).DIMJOGANG), 30);
  for (const [a, w] of [[Math.PI / 4, true], [0, true], [Math.PI / 3, false]]) assert.equal(isAcadDefaultStandard({ name: 'Standard', DIMJOGANG: a }), w);
});

const OVR = [{ DIMTFILL: 1 }, { DIMTFILL: 1, DIMCLRT: 1 }, { DIMTFILL: 2, DIMTFILLCLR: 3 }, { DIMFXLON: 1, DIMFXL: 4 }, { DIMFXLON: 1 }, { DIMFXLON: 1, DIMFXL: 4, DIMCLRT: 1 }, { DIMARCSYM: 1 }, { DIMJOGANG: 60, DIMTSZ: 2 }];
test('ölçüye özgü R2007+ geçersiz kılmaları yeniden açılıp düzenlenince korunur', async () => {
  for (const o of OVR) {
    const m = JSON.stringify(o), d = docWith({}, o), want = dims(d)[0]._dv;
    const d2 = await reopen(d), [e] = edit(d2);
    assert.deepEqual(e._dv, want, m);
    for (const [k, v] of Object.entries(o)) assert.equal(e._dovr[k], v, m);
    assert.deepEqual(edit(await reopen(d2), 'x')[0]._dv, want, m + ' 2. kayıt');
    assert.deepEqual(edit(await reopen(await reopen(d)), 'x')[0]._dv, want, m + ' düzenlenmeden 2. kayıt');
  }
});

test('stildeki R2007+ değerini kapatan geçersiz kılma korunur', async () => {
  const d = docWith({ DIMTFILL: 1 }, { DIMTFILL: 0 });
  assert.equal(dims(d)[0]._dv?.DIMTFILL, undefined);
  assert.equal(edit(await reopen(d))[0]._dv?.DIMTFILL, undefined);
});

test('yalnız ölçünün _dv alanında duran R2007+ değeri (özellik eşleme) düzenlenince korunur', async () => {
  for (const name of ['S1', 'Standard', 'BaskaCizim']) for (const sc of [1, 2]) {
    const d = new CadDocument(); styleTable(d).S1 = normalizeStyle({ DIMTXT: 3, DIMSCALE: sc }, 'S1');
    const _dv = { DIMTFILL: 1, DIMFXLON: 1, DIMFXL: 4, DIMCLRT: 1 };
    d.addEntities('t', [{ ...lin(styleTable(d)[name] || normalizeStyle({ DIMTXT: 3 }, name)), _dv }]);
    const [e] = edit(await reopen(d));
    assert.deepEqual(e._dv, _dv, `${name} ×${sc}`);
    assert.equal(e.styleName, name);
  }
});

test('uzun geçersiz kılma listesi XDATA\'ya sığmayınca R2007+ değerleri düşmez', () => {
  const S = normalizeStyle({ DIMTXT: 3 }, 'S1'), o = { DIMTFILL: 2, DIMTFILLCLR: 3, DIMBLK1: 'A'.repeat(120), DIMBLK2: 'B'.repeat(120), DIMSAH: 1 };
  const s = dimXdata(lin(normalizeStyle({ ...S, ...o }, 'S1'), { _dovr: o })), e = {};
  assert.ok(s.length <= 240 && setDimXdata(e, s));
  assert.deepEqual(e._dovr, { DIMTFILL: 2, DIMTFILLCLR: 3 });
});

const ml = (S, name) => buildMLeader({ leaders: [[[0, 0], [40, 10]]], landing: [100, 80], text: 'A', style: S, styleName: name, props: { layer: '0', colorIndex: 256 } });
test('MLEADER stili değişince model, bütün paftalar ve blok tanımları güncellenir; tek geri alma', () => {
  const d = new CadDocument(), T = mlStyles(d);
  T.A = mlStyle({ h: 5 }, 'A'); T.B = mlStyle({ h: 5 }, 'B'); T.C = mlStyle({ h: 5 }, 'C');
  d.addEntities('m', [ml(T.A, 'A')]);
  d.blocks.set('BLK', { name: 'BLK', basePoint: P(0, 0), entities: [ml(T.A, 'A'), ml(T.C, 'C')] });
  d.layouts = [{ name: 'P1', entities: [ml(T.A, 'A')] }, { name: 'P2', entities: [ml(T.A, 'A'), ml(T.B, 'B')] }];
  d.paperDoc(d.layouts[0]);
  assert.deepEqual(['A', 'B', 'C', 'Standard'].map((n) => mlStyleUsed(d, n)), [true, true, true, false]);
  assert.equal(mlStyleUsed(d.layouts[0]._doc, 'B'), true);
  const hs = () => [[...d.items.values()][0].e, d.blocks.get('BLK').entities[0], ...d.layouts.map((L) => (L._doc ? [...L._doc.items.values()][0].e : L.entities[0]))].map((e) => e.textHeight);
  for (const ed of [{ doc: d }, { doc: d.layouts[0]._doc }]) {
    const work = structuredClone(mlStyles(d)); work.A = mlStyle({ h: 7 }, 'A');
    assert.equal(commitStyles(ed, work), 4);
    assert.deepEqual(hs(), [7, 7, 7, 7]);
    ed.doc.undo(); assert.deepEqual(hs(), [5, 5, 5, 5]); assert.equal(d._mlStyles.A.h, 5);
    ed.doc.redo(); assert.deepEqual(hs(), [7, 7, 7, 7]); assert.equal(d._mlStyles.A.h, 7);
    ed.doc.undo();
  }
});

test('ölçünün kendi DIMSCALE\'i ve yeniden açılıp taşınması / ölçeklenmesi R2007+ değerlerini bozmaz', async () => {
  const S8 = { DIMFXLON: 1, DIMFXL: 8 }, F = { DIMSCALE: 2, DIMFXLON: 1, DIMFXL: 4 };
  for (const [st, o] of [[S8, { DIMSCALE: 2, DIMFXL: 4 }], [S8, { DIMSCALE: 2 }], [{}, F], [{ DIMSCALE: 5 }, { DIMFXLON: 1 }], [S8, { DIMFXLON: 0 }], [{ DIMTFILL: 2, DIMTFILLCLR: 3 }, { DIMTFILL: 1 }], [{ DIMJOGANG: 60 }, { DIMJOGANG: 45 }]]) for (const tbl of [true, false]) {
    const m = JSON.stringify([st, o, tbl]), d = docWith(st, o), want = dims(d)[0]._dv;
    if (!tbl) delete styleTable(d).S1; // başka çizimden yapıştırılmış ölçü: stili tabloda yok
    assert.deepEqual(edit(await reopen(d))[0]._dv, want, m);
    assert.deepEqual(edit(await reopen(await reopen(d)))[0]._dv, want, m + ' 2. kayıt');
    for (const [M, f] of [[[1, 0, 0, 1, 5, 5], 1], [[0, 1, -1, 0, 0, 0], 1], [[2, 0, 0, 2, 0, 0], 2]]) {
      const x = await reopen(d);
      x.modifyIds('dönüştür', [...x.items.keys()], (e) => { transformEntity(e, M); });
      const e = edit(await reopen(x))[0], w = want && { ...want, ...(want.DIMFXLON ? { DIMFXL: (want.DIMFXL ?? 1) * f } : {}) };
      const fx = (v) => v && { ...v, ...(v.DIMFXLON ? { DIMFXL: +(v.DIMFXL ?? 1).toFixed(9) } : {}) };
      assert.deepEqual(fx(e._dv), fx(w), m + M);
    }
  }
});

test('MLEADER stili geri alınınca başka sekmede sonradan düzenlenen blok eski haline dönmez', () => {
  const d = new CadDocument(), T = mlStyles(d), pd = (d.layouts = [{ name: 'P1', entities: [] }]) && d.paperDoc(d.layouts[0]);
  T.A = mlStyle({ h: 5 }, 'A');
  d.blocks.set('BLK', { name: 'BLK', basePoint: P(0, 0), entities: [ml(T.A, 'A')] });
  const work = structuredClone(T); work.A = mlStyle({ h: 7 }, 'A');
  assert.equal(commitStyles({ doc: pd }, work), 1);
  const b = d.blocks.get('BLK');
  b.entities = [...b.entities, { type: 'LINE', layer: '0', startPoint: P(0, 0), endPoint: P(9, 9) }];
  pd.undo();
  assert.equal(b.entities.length, 2);
});
