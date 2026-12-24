// r6-pafta: görünüm penceresi matematiği, dosya gidiş-dönüşü, pencerelerin nesne olarak düzenlenmesi
import test from 'node:test';
import assert from 'node:assert/strict';
import { openDxf, LN, VP, audit, recsOf, typ, g } from './fixtures/u2-10a.mjs';
import { CadDocument, transformEntity } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { plotPage } from '../src/pdf.js';
import * as PW from '../src/dxf/patchwriter.js';
import { vpMap, setVpTwist, setVpBox, vpModelCenter, setVpModelCenter, clipRing, vpLocked, vpScaleN, setVpScaleN, inVp, transformVp, clipCandidate } from '../src/layout/vp.js';
import { vpIds, vpIdOf, editVps, expandClip } from '../src/layout/vpitems.js';

const near = (a, b, e = 1e-9) => assert.ok(Math.abs(a - b) <= e, `${a} ≠ ${b}`);
const PL = (pts, layer = '0') => ({ type: 'LWPOLYLINE', layer, flag: 1, vertices: pts.map(([x, y]) => ({ x, y, bulge: 0 })) });
function base(vps = [VP(100)], ents = [LN(5)]) {
  const d = new CadDocument();
  for (const e of [LN(1), LN(2)]) d._insert(e);
  d.layouts = [{ name: 'P1', tab: 1, min: { x: 0, y: 0 }, max: { x: 420, y: 297 }, entities: ents, viewports: vps }];
  d.reindex();
  return d;
}

test('dönük pencere: model ↔ kâğıt gidiş-dönüş, hedef noktası, ortadaki nokta sabit', () => {
  const vp = { ...VP(100), targetPoint: { x: 1000, y: -50 }, twistAngle: 30 };
  const m = vpMap(vp), p = m.toPaper(1003, -47), q = m.toModel(...p);
  near(q[0], 1003); near(q[1], -47);
  const M = m.matrix(); near(M[0] * 1003 + M[2] * -47 + M[4], p[0]); near(M[1] * 1003 + M[3] * -47 + M[5], p[1]);
  const c = vpModelCenter(vp);
  setVpTwist(vp, 75); const c2 = vpModelCenter(vp); near(c[0], c2[0], 1e-8); near(c[1], c2[1], 1e-8);
  // 90°: modelde sağa giden doğrultu kâğıtta yukarı gider
  const v = { ...VP(0), twistAngle: 90, displayCenter: { x: 0, y: 0 } }, a = vpMap(v).toPaper(0, 0), b = vpMap(v).toPaper(10, 0);
  near(b[0] - a[0], 0); near(b[1] - a[1], 20);
});

test('pencere boyutu: ölçek ve modelin kâğıttaki yeri korunur; ölçek 1:N', () => {
  const vp = VP(100), p0 = vpMap(vp).toPaper(7, 7), n0 = vpScaleN(vp, 1);
  setVpBox(vp, [40, 70, 160, 170]);
  const p1 = vpMap(vp).toPaper(7, 7); near(p0[0], p1[0]); near(p0[1], p1[1]); near(vpScaleN(vp, 1), n0);
  setVpScaleN(vp, 50, 1000); near(vpScaleN(vp, 1000), 50);
});

test('DXF: dönüklük, kapalı, kilit ve çokgen sınır tam yazımda ve yeniden açılışta korunur', () => {
  const clip = PL([[60, 60], [140, 60], [100, 140]]);
  const a = { ...VP(100), twistAngle: 30, locked: true }, b = { ...VP(250), off: true }, c = { ...VP(100), clipUid: 'sinir1' };
  clip.uid = 'sinir1';
  const txt = writeDxf2004(base([a, b, c], [LN(5), clip]));
  audit(txt);
  const vr = recsOf(txt).filter((r) => typ(r) === 'VIEWPORT').slice(1);
  assert.equal(Number(g(vr[0], 51)), 30); assert.equal(Number(g(vr[1], 68)), 0); assert.ok(Number(g(vr[1], 90)) & 0x20000);
  assert.ok(Number(g(vr[2], 90)) & 0x10000); assert.ok(g(vr[2], 340));
  const d = openDxf(txt), V = d.layouts[0].viewports;
  assert.equal(V.length, 3, 'kapalı pencere kaybolmaz');
  near(V[0].twistAngle, 30); assert.ok(vpLocked(V[0])); assert.ok(V[1].off); assert.ok(!V[0].off);
  assert.ok(V[2].clipUid); const pd = d.paperDoc(d.layouts[0]);
  assert.equal(clipRing(pd, V[2])[0], 60);
  assert.ok(inVp(pd, V[2], 100, 70) && !inVp(pd, V[2], 65, 135));
  // ikinci tam yazım
  const t2 = writeDxf2004(d); audit(t2);
  const d2 = openDxf(t2).layouts[0].viewports;
  near(d2[0].twistAngle, 30); assert.ok(d2[1].off && d2[2].clipUid);
});

test('PDF: kapalı pencere yok, dönük pencere cm ile, çokgen sınır kırpma yolu; çerçeve çizdirilmez', async () => {
  const clip = PL([[60, 60], [140, 60], [100, 140]]); clip.uid = 's1';
  const d = base([{ ...VP(100), twistAngle: 90 }, { ...VP(250), off: true }, { ...VP(100), clipUid: 's1' }], [clip]), L = d.layouts[0], pd = d.paperDoc(L);
  const pg = await plotPage(pd, { paper: 'A3', landscape: true, window: [0, 0, 420, 297], scale: 1, unitMm: 1, noFrame: true, layout: { viewports: L.viewports, modelDoc: d } });
  const s = Buffer.isBuffer(pg.content) ? pg.content.toString('latin1') : typeof pg.content === 'string' ? pg.content : JSON.stringify(pg);
  assert.equal((s.match(/ re W n/g) || []).length, 3, 'kâğıt + iki açık pencere'); assert.equal((s.match(/h W\* n/g) || []).length, 1);
  assert.match(s, /0 1 -1 0 [\d.]+ -?[\d.]+ cm/);
});

test('pencere nesnedir: taşı, sil, geri al; liste ve başvuru kimliği korunur; çizim sırasına girmez', () => {
  const d = base([VP(100), VP(250)]), L = d.layouts[0], pd = d.paperDoc(L), [v0, v1] = L.viewports, ids = vpIds(pd);
  assert.equal(ids.length, 2); assert.equal(pd.order.length, 1);
  const move = (id, m) => { const before = structuredClone(pd.items.get(id).e), after = structuredClone(before); transformEntity(after, m); return { id, before, after }; };
  pd.commit('taşı', [move(ids[0], [1, 0, 0, 1, 20, 0])]);
  assert.equal(L.viewports[0], v0); assert.equal(v0.viewportCenter.x, 120); assert.equal(v0.displayCenter.x, 5);
  pd.commit('sil', [{ id: ids[0], before: structuredClone(v0), after: null }]);
  assert.deepEqual(L.viewports, [v1]);
  pd.undo(); assert.equal(L.viewports[0], v0); assert.equal(L.viewports[1], v1); assert.equal(v0.viewportCenter.x, 120);
  pd.undo(); assert.equal(v0.viewportCenter.x, 100);
  pd.redo(); pd.redo(); assert.equal(L.viewports.length, 1);
  pd.undo(); pd.undo();
  editVps(pd, 'dön', [v0], (e) => setVpTwist(e, 45)); near(v0.twistAngle, 45); pd.undo(); assert.ok(!v0.twistAngle);
  assert.equal(pd.order.length, 1);
  assert.equal(d.toNative().layouts[0].entities.length, 1);
});

test('kırpılmış pencere: sınırla birlikte taşınır; yalnız sınır esnetilince model yerinde kalır; kopya kendi sınırına bağlanır', () => {
  const clip = PL([[60, 60], [140, 60], [140, 140], [60, 140]]); clip.uid = 's1';
  const d = base([{ ...VP(100), clipUid: 's1' }], [clip]), L = d.layouts[0], pd = d.paperDoc(L), vp = L.viewports[0], cid = pd.order[0], vid = vpIdOf(pd, vp);
  assert.deepEqual(new Set(expandClip(pd, [vid])), new Set([vid, cid]));
  assert.deepEqual(pd.items.get(vid).prims, [], 'çerçeve sınır nesnesidir');
  const step = (ids, f) => pd.commit('x', ids.map((id) => { const before = structuredClone(pd.items.get(id).e), after = structuredClone(before); f(after); return { id, before, after }; }));
  step([cid, vid], (e) => transformEntity(e, [1, 0, 0, 1, 10, 0]));
  near(vp.viewportCenter.x, 110); near(vp.displayCenter.x, 5);
  const p0 = vpMap(vp).toPaper(5, 5);
  step([cid], (e) => { e.vertices[1].x += 20; e.vertices[2].x += 20; });
  near(vp.width, 100); const p1 = vpMap(vp).toPaper(5, 5); near(p0[0], p1[0]);
  pd.undo(); near(vp.width, 80); pd.undo(); near(vp.viewportCenter.x, 100);
  const copy = [cid, vid].map((id) => { const after = structuredClone(pd.items.get(id).e); transformEntity(after, [1, 0, 0, 1, 200, 0]); return { id: 900000 + id, before: null, after }; });
  pd.commit('kopya', copy);
  assert.equal(L.viewports.length, 2); const c2 = L.viewports[1];
  assert.notEqual(c2.clipUid, 's1'); assert.equal(clipRing(pd, c2)[0], 260); assert.equal(vp.clipUid, 's1');
  pd.undo(); pd.redo(); assert.equal(clipRing(pd, L.viewports[1])[0], 260);
});

test('ölçekleme içeriğin ölçeğini değiştirmez; 90° döndürme en/boyu değiştirir ve görünümü döndürür', () => {
  const v = VP(100), k = v.height / v.viewHeight;
  transformVp(v, [2, 0, 0, 2, 0, 0]); near(v.width, 200); near(v.height / v.viewHeight, k);
  transformVp(v, [0, 1, -1, 0, 0, 0]); near(v.width, 160); near(v.height, 200); near(v.twistAngle, 90); near(v.height / v.viewHeight, k);
  assert.ok(clipCandidate({ type: 'CIRCLE' })); assert.ok(!clipCandidate({ type: 'LWPOLYLINE', flag: 0, vertices: [{ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 0 }] }));
  const w = VP(0); setVpModelCenter(w, 3, 4); assert.deepEqual(vpModelCenter(w).map((x) => +x.toFixed(9)), [3, 4]);
});

test('yerinde DXF kaydı: pencere kapatma, çokgen sınır ekleme / kaldırma ve silme', () => {
  const src = writeDxf2004(base([VP(100), VP(250)]));
  const save = (d) => { const t = writeDxf2004(d); assert.equal(PW.lastPatchReport.mode, 'patch', JSON.stringify(PW.lastPatchReport)); audit(t); return t; };
  const open = (t) => { const d = openDxf(t), L = d.layouts[0]; return { d, L, pd: d.paperDoc(L) }; };
  assert.equal(save(open(src).d), save(openDxf(src)), 'paftanın açılması dosyayı değiştirmez');
  let o = open(src);
  editVps(o.pd, 'kapat', [o.L.viewports[0]], (e) => { e.off = true; });
  o = open(save(o.d)); assert.ok(o.L.viewports[0].off && !o.L.viewports[1].off);
  editVps(o.pd, 'aç', [o.L.viewports[0]], (e) => { e.off = false; e.twistAngle = 15; e.locked = true; });
  o = open(save(o.d)); assert.ok(!o.L.viewports[0].off && vpLocked(o.L.viewports[0])); near(o.L.viewports[0].twistAngle, 15);
  // çokgen sınır eklenir
  const clip = PL([[60, 60], [140, 60], [100, 140]]); clip.uid = 'yeni1';
  o.pd.commit('sınır', [{ id: 800001, before: null, after: clip, keepUid: true }]);
  editVps(o.pd, 'kırp', [o.L.viewports[0]], (e) => { e.clipUid = 'yeni1'; });
  o = open(save(o.d)); assert.ok(clipRing(o.pd, o.L.viewports[0]), 'sınır yerinde kayıtta bağlandı');
  // sınırın biçimi değişir (kutusu aynı): bağ kopmaz
  const cid = o.pd.order.find((id) => o.pd.items.get(id).e.type === 'LWPOLYLINE'), b = structuredClone(o.pd.items.get(cid).e), a = structuredClone(b);
  a.vertices[2].x = 80; o.pd.commit('köşe', [{ id: cid, before: b, after: a }]);
  o = open(save(o.d)); assert.ok(clipRing(o.pd, o.L.viewports[0]).includes(80));
  editVps(o.pd, 'dikdörtgen', [o.L.viewports[0]], (e) => { e.clipUid = null; });
  o = open(save(o.d)); assert.equal(clipRing(o.pd, o.L.viewports[0]), null);
  const id = vpIds(o.pd)[1]; o.pd.commit('sil', [{ id, before: structuredClone(o.pd.items.get(id).e), after: null }]);
  o = open(writeDxf2004(o.d)); assert.equal(o.L.viewports.length, 1);
});

test('kullanıcının adlandırdığı boş pafta açılışta kaybolmaz, "Layout2" gösterilmez', () => {
  const d = base(); d.layouts.push({ name: 'KAPAK', tab: 2, entities: [], viewports: [] }, { name: 'Layout2', tab: 3, entities: [], viewports: [] });
  assert.deepEqual(openDxf(writeDxf2004(d)).layouts.map((l) => l.name), ['P1', 'KAPAK']);
});
