// Ü2.4 inceleme: AutoCAD AUDIT benzeri tutarlılık — tutamaçlar tekil ve $HANDSEED'in altında, bütün başvurular çözülür, IMAGE ↔ IMAGEDEF ↔
// REACTOR ↔ sözlük bağları karşılıklı; başka çizimden gelen aynı adlı resim bu çizimin tanımını ele geçirmez; ayrılan tanım geri gelmez.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as X from './raster-fixture.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { writeDwgFromDxf, DWG_DXF_OPTS } from '../src/dwg/pipeline.js';
import { rasterDefs, makeImage, freeDefKey, rasterEntities } from '../src/raster/image.js';
import { setDefPath, detachDef } from '../src/raster/edit.js';
import { buildClip, planPaste, commitPaste, commitPasteBlock } from '../src/clipboard/clip.js';
import { buildXrefContent, attachXref } from '../src/xref.js';
import { translate } from '../src/geometry.js';
import { wipeoutRing } from '../src/wipeout.js';
import { entityGrips, stretchByGrips } from '../src/grips.js';

const up = (v) => v?.trim().toUpperCase();
function audit(txt) {
  const R = X.recsOf(txt), H = new Map(), err = [], P = X.pairsOf(txt);
  const seed = parseInt(P[P.findIndex((p) => p[0] === 9 && p[1] === '$HANDSEED') + 1][1], 16);
  for (const r of R) {
    if (r.type === 'DIMSTYLE') r.h = r.P.find((p) => p[0] === 105)?.[1];
    if (!r.h || r.type === 'SECTION' || r.type === 'CLASS') continue;
    if (H.has(up(r.h))) err.push(`yinelenen ${r.h}`);
    if (parseInt(r.h, 16) >= seed) err.push(`tohumun üstünde ${r.type} ${r.h}`);
    H.set(up(r.h), r);
  }
  for (const r of H.values()) for (const [c, v] of r.P) if (((c >= 320 && c < 370) || (c >= 390 && c < 400)) && up(v) !== '0' && !H.has(up(v))) err.push(`${r.type} ${r.h}: ${c} → ${v}`);
  for (const r of R.filter((x) => x.type === 'IMAGE')) {
    const d = H.get(up(X.val(r, 340))), q = H.get(up(X.val(r, 360)));
    if (d?.type !== 'IMAGEDEF' || q?.type !== 'IMAGEDEF_REACTOR') { err.push(`IMAGE ${r.h} bağları`); continue; }
    if (up(q.P.filter((p) => p[0] === 330).at(-1)[1]) !== up(r.h)) err.push(`reaktör ${q.h}`);
    if (!d.P.some((p) => p[0] === 330 && up(p[1]) === up(q.h))) err.push(`IMAGEDEF ${d.h} reaktör listesi`);
  }
  const dicts = R.flatMap((r) => r.P.flatMap((p, i) => (p[0] === 3 && p[1] === 'ACAD_IMAGE_DICT' ? [r.P[i + 1][1]] : [])));
  if (dicts.length > 1) err.push('birden çok ACAD_IMAGE_DICT');
  const D = H.get(up(dicts[0]));
  for (const d of R.filter((x) => x.type === 'IMAGEDEF')) if (!D?.P.some((p) => p[0] === 350 && up(p[1]) === up(d.h))) err.push(`IMAGEDEF ${d.h} sözlükte yok`);
  return err;
}
const idOf = (d, h) => [...d.items].find(([, it]) => it.e.handle === h)[0];
const pathsOf = (d) => [...rasterEntities(d)].map((e) => e._idef?.path).sort();
const defPaths = (txt) => X.recsOf(txt).filter((r) => r.type === 'IMAGEDEF').map((r) => X.val(r, 1));
/** Bütün kayıt yolları: denetim + yeniden açınca aynı yollar */
function checkAll(d, what) {
  const want = pathsOf(d);
  for (const [n, o] of [['yama', {}], ['tam', { patch: false }], ['dwg', DWG_DXF_OPTS]]) {
    const t = X.quiet(() => writeDxf2004(d, o));
    assert.deepEqual(audit(t), [], `${what} / ${n}`);
    assert.deepEqual(pathsOf(X.open(t)), want, `${what} / ${n}`);
  }
  const w = X.quiet(() => writeDwgFromDxf(X.quiet(() => writeDxf2004(d, DWG_DXF_OPTS)), { lib: X.lib }));
  assert.ok(w.check.ok); assert.deepEqual(pathsOf(X.open(w.bytes, 'a.dwg')), want, `${what} / R2000`);
}

test('denetim: dokunulmamış, kopya, silme, art arda kaydetme — tutamaçlar tekil ve $HANDSEED altında', () => {
  assert.deepEqual(audit(X.rasterDxf()), []);
  const d = X.open(X.rasterDxf()); checkAll(d, 'dokunulmamış');
  d.transformIds('kopya', [idOf(d, 'C10')], translate(5, 5), true); checkAll(d, 'kopya');
  d.deleteIds('sil', [idOf(d, 'C10')]); checkAll(d, 'silme');
  // korunan tanım tutamacı (D10…) yeni verilen tutamaçların tam önünde: ikinci kez verilmemeli
  d.addEntities('çok', Array.from({ length: 400 }, (_, i) => makeImage({ path: `r${i}.png`, key: `r${i}`, w: 10, h: 10, x: i, y: 0, width: 1, props: { layer: '0' } }))); checkAll(d, 'çok resim');
});
test('başka çizimden blok olarak yapıştırılan aynı adlı resim, var olan resimlerin yolunu değiştirmez', () => {
  const o = X.open(X.rasterDxf({ path1: 'Z:\\baska\\oteki.png' })), clip = buildClip(o, [...o.items].filter(([, i]) => /IMAGE|INSERT/.test(i.e.type)).map((x) => x[0]));
  assert.ok([...rasterEntities(o)].every((e) => e._idef.h0), 'kopyalama kaynağı değiştirmez');
  const d = X.open(X.rasterDxf());
  commitPasteBlock(d, planPaste(d, clip), [500, 500], { layer: '0' }, 'yapıştır');
  assert.equal(pathsOf(d).filter((p) => p === X.PATH1D).length, 2); checkAll(d, 'blok yapıştır');
  const e = X.open(X.rasterDxf()); commitPaste(e, planPaste(e, clip), [500, 500], 'yapıştır'); checkAll(e, 'yapıştır');
});
test('aynı adlı resim taşıyan dış referans ana çizimin tanımını değiştirmez', () => {
  const d = X.open(X.rasterDxf()), c = buildXrefContent(X.parse(X.rasterDxf({ path1: 'xr.png' })), 'XB', { doc: d });
  attachXref(d, 'XB', c, { path: 'xb.dxf', found: 'C:\\q\\xb.dxf', status: 'loaded' });
  d.addEntities('ekle', [{ type: 'INSERT', layer: '0', name: 'XB', insertionPoint: { x: 500, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 }]);
  checkAll(d, 'xref');
});
test('tanım adı el değiştirirse kaynaktan aynen kalan IMAGE yeni tanıma bağlanır', () => {
  const d = X.open(X.rasterDxf()), a = d.items.get(idOf(d, 'C10')).e;
  // modelde aynı ad + kaynak tutamacıyla başka yol (sürüm farkı olan eklenti içeriği): çizim sırasında önce gelir
  const [id] = d.addEntities('x', [{ ...structuredClone(a), handle: undefined, _idef: { ...a._idef, path: 'baska.png' } }]);
  const it = d.items.get(id); d.items.delete(id); const rest = [...d.items]; d.items.clear(); d.items.set(id, it); for (const [k, v] of rest) d.items.set(k, v);
  checkAll(d, 'el değiştirme');
});
test('yol değişikliğinden önce kopyalanan resim yapıştırılınca iki tanım da doğru kalır; ayırıp yapıştırınca tanım geri gelir', () => {
  const d = X.open(X.rasterDxf()), clip = buildClip(d, [idOf(d, 'C10')]), kat = () => rasterDefs(d).find((x) => /kat/i.test(x.key));
  setDefPath(d, d, kat(), 'yeni.png', 'yol'); commitPaste(d, planPaste(d, clip), [9, 9], 'y'); checkAll(d, 'yol + yapıştır');
  const q = X.open(X.rasterDxf()), c2 = buildClip(q, [idOf(q, 'C10')]);
  detachDef(q, q, rasterDefs(q).find((x) => x.path === X.PATH1D), 'ayır'); commitPaste(q, planPaste(q, c2), [9, 9], 'y'); checkAll(q, 'ayır + yapıştır');
});
test('son resim de ayrılınca tanımı ve yolu hiçbir kayıtta geri gelmez; geri alma çerçeve ayarını bozmaz', () => {
  let s = X.rasterDxf().replace('  3\r\nbosta\r\n350\r\nD12\r\n', ''); // kullanılmayan tanımı olmayan çizim
  const a = s.indexOf('  0\r\nIMAGEDEF\r\n  5\r\nD12'), b = s.indexOf('  0\r\n', a + 5); s = s.slice(0, a) + s.slice(b);
  assert.deepEqual(audit(s), []);
  const d = X.open(s);
  for (const p of [X.PATH1D, X.PATH2]) detachDef(d, d, rasterDefs(d).find((x) => x.path === p), 'ayır');
  for (const o of [{}, { patch: false }, DWG_DXF_OPTS]) { const t = X.quiet(() => writeDxf2004(d, o)); assert.deepEqual(defPaths(t), []); assert.deepEqual(audit(t), []); }
  d._raster = { ...d._raster, vars: { ...d._raster.vars, frame: 2 } };
  d.undo(); d.undo(); assert.equal(d._raster.vars.frame, 2); checkAll(d, 'geri al'); assert.equal(defPaths(writeDxf2004(d)).length, 2);
});
test('kullanılmayan tanımla aynı adlı yeni resim: eski tanım yerinde kalır', () => {
  const d = X.open(X.rasterDxf());
  d.addEntities('e', [makeImage({ path: 'bosta.png', key: freeDefKey(d, 'bosta.png'), w: 10, h: 10, x: 0, y: 0, width: 3, props: { layer: '0' } })]);
  checkAll(d, 'bosta');
  const R = X.recsOf(writeDxf2004(d)); assert.equal(X.val(R.find((r) => r.h === 'D12'), 1), 'eski.tif');
});
test('ters kırpmalı WIPEOUT tutamaçla esnetilince görünümü ters dönmez', () => {
  const e = { type: 'WIPEOUT', layer: '0', position: { x: 0, y: 0, z: 0 }, uPixel: { x: 1, y: 0, z: 0 }, vPixel: { x: 0, y: 1, z: 0 }, imageSize: { x: 100, y: 100 }, clipping: 1, clipMode: 1,
    clippingBoundaryType: 2, clippingBoundaryPath: [[20, 20], [60, 20], [60, 60], [20, 60], [20, 20]].map(([x, y]) => ({ x, y })) };
  const area = (r) => { let s = 0; for (let i = 0; i < r.length; i += 2) { const j = (i + 2) % r.length; s += r[i] * r[j + 1] - r[j] * r[i + 1]; } return Math.abs(s / 2); };
  assert.ok(Math.abs(area(wipeoutRing(e)) - 8400) < 1e-6);
  const g = entityGrips(e).find((q) => /^w/.test(q.k) && Math.abs(q.x - 100) < 1e-6);
  assert.ok(stretchByGrips(e, [g], 0, 0)); assert.ok(Math.abs(area(wipeoutRing(e)) - 8400) < 1e-3);
});
