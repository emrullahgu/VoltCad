// Ölçü / yazı / kılavuz işinin okuma denetiminde bulunan kusurların gerileme testleri: R2007+ ölçü değişkenleri, MLEADER stilleri
import test from 'node:test';
import assert from 'node:assert/strict';
import '../src/ext/dxfcompat.js';
import '../src/ext/vcad2.js';
import '../src/ext/dxfpass.js';
import '../src/ext/dimstyle.js';
import '../src/ext/annot.js';
import '../src/ext/dimtools.js';
import { registerLoadHook } from '../src/ext-api.js';
import { CadDocument, transformEntity } from '../src/document.js';
import { propsFromStyle, normalizeStyle, styleTable, styleFromRecord, isAcadDefaultStandard, overrideDimsChanges, dimXdata, setDimXdata, updateDimsChanges } from '../src/dimstyle.js';
import { nativizeDim, dimChanges } from '../src/dim/nativize.js';
import { buildMLeader, normalizeStyle as mlStyle, styleTable as mlStyles, importStyles } from '../src/mleader.js';
import { commitStyles, mlStyleUsed, mlSkipped } from '../src/ext/mleaderui.js';
import { reopen, openDxf, dims } from './_dimrt.mjs';
import { writeDxf2004 } from '../src/dxf2004.js';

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

registerLoadHook((db, doc) => { importStyles(doc._model || doc, db?.mlstyles); }); // uygulamada src/ext/annot.js registerInit
/** AutoCAD'den gelmiş gibi: VOLTCAD ek verisi olmayan MULTILEADER ve stiller */
const foreign = (d) => openDxf(writeDxf2004(d).replace(/^( *1000\r?\n)_ml/gm, '$1_yok'));
const mle = (d) => [...d.items.values()].map((i) => i.e).filter((e) => e.type === 'MULTILEADER');
test('AutoCAD MLEADER\'ı (yerel biçime çevrilmemiş) stil değişince güncellenir, ezilen özelliği kalır; geri al ve yeniden aç', async () => {
  for (const name of ['ÖZEL', 'A/B', 'Standard']) {
    const d0 = new CadDocument(), key = name.replace('/', ''), S = (mlStyles(d0)[key] = mlStyle({ h: 5, asz: 4, gap: 2, dogleg: 9 }, key));
    d0.addEntities('m', [ml(S, key), { ...ml(S, key), arrowheadSize: 3 }, ml(mlStyles(d0).DEVREBALON, 'DEVREBALON')]);
    const d = await foreign(d0), [a, b, c] = mle(d);
    assert.ok([a, b, c].every((e) => !e._ml), 'dosyadan geldiği gibi');
    if (name === 'A/B') for (const e of [a, b]) e._mlr.style = name; // AutoCAD adı, tabloda temizlenmiş olarak durur
    d.blocks.set('BLK', { name: 'BLK', basePoint: P(0, 0), entities: [structuredClone(a)] });
    d.layouts = [{ name: 'P1', entities: [structuredClone(a)] }];
    assert.equal(mlStyleUsed(d, key), true, name);
    const was = structuredClone(mle(d)), work = structuredClone(mlStyles(d));
    work[key] = mlStyle({ ...work[key], h: 7, asz: 6, lcol: 3 }, key);
    assert.equal(commitStyles({ doc: d }, work), 4, name);
    const all = [...mle(d).slice(0, 2), d.blocks.get('BLK').entities[0], [...d.layouts[0]._doc.items.values()][0].e];
    assert.deepEqual(all.map((e) => [e.textHeight, e.arrowheadSize, e._ml.style]), [[7, 6, key], [7, 3, key], [7, 6, key], [7, 6, key]]);
    assert.deepEqual(mle(d)[2], was[2], 'başka stildeki nesneye dokunulmaz');
    const r = mle(await reopen(d));
    assert.deepEqual(r.slice(0, 2).map((e) => [e.textHeight, e.arrowheadSize, e._ml.style]), [[7, 6, key], [7, 3, key]]);
    d.undo(); assert.deepEqual(mle(d), was);
    d.redo(); assert.equal(mle(d)[0].textHeight, 7);
  }
});

test('kendi genel ölçeği olan AutoCAD MLEADER\'ı stil değişince ölçeğiyle güncellenir', async () => {
  const K = 50, k = String.raw`(\r?\n *)`;
  for (const st of [1, K]) { // stil ölçeği 1 (ek açıklamalı nesne) ya da nesneninkiyle aynı
    const d0 = new CadDocument(), S = (mlStyles(d0).S1 = mlStyle({ h: 4 * K, asz: 3 * K, gap: 2 * K, dogleg: 5 * K }, 'S1'));
    d0.addEntities('m', [ml(S, 'S1')]);
    const s = writeDxf2004(d0).replace(/^( *1000\r?\n)_ml/gm, '$1_yok'), i = s.search(/\n *0\r?\nMULTILEADER/), end = s.indexOf('ENDSEC', i);
    const rec = s.slice(i, end).replace(new RegExp(`${k}42${k}150\\.0(?=\\r?\\n)`), '$142$23.0').replace(new RegExp(`${k}45${k}1\\.0(?=\\r?\\n *(?:0|1001)\\r?\\n)`), '$145$250.0');
    const d = await openDxf(s.slice(0, i) + rec + s.slice(end)), [e] = mle(d);
    assert.deepEqual([e.contentScale, e.textHeight, e.arrowheadSize], [K, 4 * K, 3 * K]); // ok boyu (42) açılışta genel ölçekle çarpılır: dxf/entextra.js
    const m = K / st;
    mlStyles(d).S1 = mlStyle({ h: (4 * K) / m, asz: (3 * K) / m, gap: (2 * K) / m, dogleg: (5 * K) / m }, 'S1');
    for (const [h, asz] of [[6, 5], [7, 4]]) {
      const work = structuredClone(mlStyles(d));
      Object.assign(work.S1, { h: (h * K) / m, asz: (asz * K) / m });
      assert.equal(commitStyles({ doc: d }, work), 1);
      assert.deepEqual([mle(d)[0].textHeight, mle(d)[0].arrowheadSize, mle(d)[0].landingGap], [h * K, asz * K, 2 * K]);
    }
  }
});

test('çevrilemeyen MLEADER stil değişince değişmez ve pencere bunu bildirir', () => {
  const d = new CadDocument(), T = mlStyles(d), e = ml(T.Standard, 'Standard');
  delete e._ml; Object.assign(e, { contentType: 3, _mlr: { style: 'Standard' } });
  d.addEntities('m', [e]);
  const work = structuredClone(T); work.Standard = mlStyle({ h: 7 }, 'Standard');
  assert.equal(mlSkipped(d, work), 1);
  assert.equal(mlSkipped(d, structuredClone(T)), 0);
  assert.equal(commitStyles({ doc: d }, work), 0);
});

test('hem DIMSCALE hem yazı boyu ezilmiş ölçü yeniden açılınca, stil güncellemesi DIMFXL\'i ikinci kez ölçeklemez', async () => {
  // DIMSCALE 2 × DIMTXT 1,5 = stilin yazı boyu: DSTYLE'da fark kalmaz, yalnız R2007+ değerleri ayrıdır
  for (const [st, ovr] of [[{ DIMFXLON: 1, DIMFXL: 8 }, { DIMSCALE: 2, DIMTXT: 1.5 }], [{}, { DIMSCALE: 2, DIMTXT: 1.5, DIMFXLON: 1, DIMFXL: 4 }], [{ DIMSCALE: 4 }, { DIMSCALE: 2, DIMTXT: 6, DIMFXLON: 1 }], [{ DIMFXLON: 1, DIMFXL: 8 }, { DIMSCALE: 2, DIMTXT: 5 }]]) for (const assoc of [0, 1]) for (const tbl of [1, 0]) {
    const d = docWith(st, ovr), m = JSON.stringify([st, ovr, assoc, tbl]), want = dims(d)[0]._dv.DIMFXL, S = styleTable(d).S1;
    if (assoc) d.modifyIds('ilişki', [...d.items.keys()], (e) => { e._dassoc = { v: 1, r: [{ u: 'yokyokyokyok' }, null] }; }); // ilişkili ölçü yüklenirken yerel olur
    if (!tbl) delete styleTable(d).S1;
    for (const x of [await reopen(d), await reopen(await reopen(d))]) {
      assert.equal(!!dims(x)[0]._native, !!assoc);
      edit(x);
      styleTable(x).S1 = { ...(styleTable(x).S1 || S), DIMDEC: 3 };
      x.commit('stil', updateDimsChanges(x, ['S1']));
      const [e] = dims(x);
      assert.equal(e._prec, 3);
      assert.equal(e._dv.DIMFXL, want, m);
    }
  }
});
