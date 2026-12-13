// Ek açıklama ölçeği (src/annoscale.js) — saf mantık ve belge davranışı
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import {
  kOfN, curK, curN, cfgOf, cfgRef, nOfName, makeAnno, makeAnnoFromPaper, setCannoscale, planCannoscale, isAnno, annoKind, readSizes,
  annoHidden, annoViewOf, displayEntity, viewportN, reconcileChanges, setPaperHeight, paperHeight, annotateNew, sameSizes,
  annoXdataPart, annoXdataSet, finishDxfLoad, markImportedAnnotative, planAnnoUpdate, unitMmOf, addScaleTo, removeScaleFrom, ANNO_XKEYS,
} from '../src/annoscale.js';
import { buildMLeader } from '../src/mleader.js';

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(a), Math.abs(b)), `${a} ≉ ${b}`);
const P = (x, y) => ({ x, y, z: 0 });
const text = (o = {}) => ({ type: 'TEXT', layer: '0', text: 'PANO', startPoint: P(10, 20), endPoint: P(0, 0), textHeight: 250, rotation: 0, halign: 0, valign: 0, ...o });
const mtext = (o = {}) => ({ type: 'MTEXT', layer: '0', text: 'A\\PB', insertionPoint: P(5, 5), textHeight: 250, rectWidth: 4000, attachmentPoint: 1, ...o });
const dim = (o = {}) => ({ type: 'DIMENSION', _native: true, layer: '0', dimensionType: 1, subDefinitionPoint1: P(0, 0), subDefinitionPoint2: P(5000, 0), definitionPoint: P(5000, 800), text: '', _dimTxt: 250, _dimAsz: 250, _prec: 0, ...o });
const ml = (o = {}) => buildMLeader({ leaders: [[[0, 0]]], landing: [1000, 800], text: 'NOT', style: { h: 250 }, props: { layer: '0' }, ...o });

/** mm çizim, CANNOSCALE 1:100, nesneler ek açıklamalı (geçerli boyut kâğıt boyutu × 100) */
function setup(units = 4, ents = [text(), mtext(), dim(), ml()]) {
  const doc = new CadDocument();
  doc.units = units;
  cfgRef(doc).cur = '1:100';
  const ids = doc.addEntities('ekle', ents);
  doc.modifyIds('ek açıklamalı', ids, (e) => makeAnno(doc, e));
  return { doc, ids, e: (i) => doc.items.get(ids[i]).e };
}

test('kâğıt ↔ model dönüşümü: mm ve m birimi', () => {
  const mm = new CadDocument(); mm.units = 4;
  const m = new CadDocument(); m.units = 6;
  assert.equal(unitMmOf(mm), 1); assert.equal(unitMmOf(m), 1000);
  near(kOfN(mm, 100), 100); near(kOfN(m, 100), 0.1); near(kOfN(m, 50), 0.05);
  // 2,5 mm kâğıt yazısı 1:100'de: mm çizimde 250, m çizimde 0,25
  const t1 = text({ textHeight: 1 }), t2 = text({ textHeight: 1 });
  cfgRef(mm).cur = '1:100'; cfgRef(m).cur = '1:100';
  makeAnnoFromPaper(mm, t1, { h: 2.5 }); makeAnnoFromPaper(m, t2, { h: 2.5 });
  near(t1.textHeight, 250); near(t2.textHeight, 0.25);
  assert.deepEqual(t2._anno.scales, ['1:100']);
  near(curK(m), 0.1); assert.equal(curN(m), 100);
  assert.equal(nOfName(m, '1:33,3'), 33.3); assert.ok(Number.isNaN(nOfName(m, 'abc')));
});

test('varsayılan CANNOSCALE: listede 1:100 varsa o, yoksa ilk kayıt', () => {
  const d = new CadDocument();
  assert.equal(cfgOf(d).cur, '1:100');
  assert.equal(d.annoscale, undefined, 'okuma belgeye yazmaz');
  d._scaleList = [{ name: 'A', paper: 1, drawing: 20 }, { name: 'B', paper: 1, drawing: 40 }];
  assert.equal(cfgOf(d).cur, 'A');
});

test('tür ve boyutlar: yalnız TEXT/MTEXT/yerel ölçü/yerel MLEADER', () => {
  assert.equal(annoKind(text()), 'text'); assert.equal(annoKind(mtext()), 'mtext'); assert.equal(annoKind(dim()), 'dim'); assert.equal(annoKind(ml()), 'mleader');
  assert.equal(annoKind({ ...dim(), _native: false }), null); assert.equal(annoKind({ ...text(), _xf: [1, 0, 0, 1, 0, 0] }), null);
  assert.equal(annoKind({ type: 'LINE' }), null);
  assert.deepEqual(readSizes(dim({ _dimExo: 60 })), { txt: 250, asz: 250, exo: 60 });
  const s = readSizes(ml());
  assert.equal(s.h, 250); assert.equal(s.asz, 250); assert.equal(s.gap, 125); assert.equal(s.dl, 500);
});

test('CANNOSCALE değişimi: yazı/MTEXT/ölçü/MLEADER bağlantı noktası çevresinde yeniden boyutlanır', () => {
  const { doc, e } = setup();
  const tip0 = { ...e(3).leaderSections[0].leaderLines[0].vertices[0] }, land0 = { ...e(3).leaderSections[0].lastLeaderLinePoint };
  const r = setCannoscale(doc, '1:50');
  assert.equal(r.name, '1:50'); assert.equal(r.count, 4);
  assert.equal(cfgOf(doc).cur, '1:50');
  near(e(0).textHeight, 125); assert.deepEqual([e(0).startPoint.x, e(0).startPoint.y], [10, 20]);
  near(e(1).textHeight, 125); near(e(1).rectWidth, 2000); assert.deepEqual([e(1).insertionPoint.x, e(1).insertionPoint.y], [5, 5]);
  near(e(2)._dimTxt, 125); near(e(2)._dimAsz, 125);
  assert.deepEqual(e(2).subDefinitionPoint2, P(5000, 0)); assert.deepEqual(e(2).definitionPoint, P(5000, 800));
  const m = e(3);
  near(m.textHeight, 125); near(m.arrowheadSize, 125); near(m.landingGap, 62.5); near(m.leaderSections[0].doglegLength, 250);
  assert.deepEqual(m.leaderSections[0].leaderLines[0].vertices[0], tip0, 'ok ucu sabit');
  assert.deepEqual(m.leaderSections[0].lastLeaderLinePoint, land0, 'iniş noktası sabit');
  near(m.textAnchor.x, 1000 + 250 + 62.5); // kırılma ucu + boşluk
  // kâğıt boyutu değişmez; k yeni ölçekte
  near(e(0)._anno.paper.h, 2.5); near(e(0)._anno.k, 50);
  // geçersiz ölçek
  assert.equal(setCannoscale(doc, 'yok'), null);
});

test('ek açıklamasız nesneler dokunulmaz; değişen nesne yoksa da ölçek değişimi geri alınabilir adımdır (aynı ölçek: adım yok)', () => {
  const { doc, ids } = setup(4, [text(), text({ textHeight: 77 })]);
  doc.modifyIds('kaldır', [ids[1]], (e) => { delete e._anno; });
  const n0 = doc.undoStack.length;
  setCannoscale(doc, '1:20');
  assert.equal(doc.items.get(ids[1]).e.textHeight, 77);
  assert.equal(doc.undoStack.length, n0 + 1);
  const empty = new CadDocument();
  empty.addEntities('x', [text()]);
  const m0 = empty.undoStack.length;
  assert.equal(setCannoscale(empty, '1:20').count, 0);
  assert.equal(empty.undoStack.length, m0 + 1);
  assert.equal(cfgOf(empty).cur, '1:20');
  assert.equal(empty.items.values().next().value.e.textHeight, 250);
  assert.equal(setCannoscale(empty, '1:20').count, 0);
  assert.equal(empty.undoStack.length, m0 + 1); // aynı ölçek yeniden: adım yok
  empty.undo();
  assert.equal(cfgOf(empty).cur, '1:100');
});

test('ANNOAUTOSCALE: açıkken yeni ölçek eklenir, kapalıyken eklenmez', () => {
  const { doc, e } = setup(4, [text()]);
  setCannoscale(doc, '1:50');
  assert.deepEqual(e(0)._anno.scales, ['1:100', '1:50']);
  cfgRef(doc).auto = 0;
  setCannoscale(doc, '1:20');
  assert.deepEqual(e(0)._anno.scales, ['1:100', '1:50']);
  near(e(0).textHeight, 50, 1e-9); // boyut yine geçerli ölçekte
  const plan = planCannoscale(doc, '1:10', { auto: true });
  assert.deepEqual(plan.changes[0].after._anno.scales, ['1:100', '1:50', '1:10']);
});

test('ANNOALLVISIBLE: 0 iken geçerli ölçeği desteklemeyen gizlenir (model alanı)', () => {
  const { doc, ids, e } = setup(4, [text(), text({ startPoint: P(100, 0) })]);
  cfgRef(doc).auto = 0;
  doc.modifyIds('ölçek', [ids[1]], (x) => addScaleTo(x, '1:50'));
  setCannoscale(doc, '1:50');
  assert.equal(annoHidden(doc, e(0)), false, 'ANNOALLVISIBLE=1');
  assert.equal(annoViewOf(doc), null, 'hızlı yol');
  cfgRef(doc).allVis = 0;
  assert.equal(annoHidden(doc, e(0)), true);
  assert.equal(annoHidden(doc, e(1)), false);
  assert.equal(doc.isVisible(doc.items.get(ids[0])), false, 'seçim/yakalama da görmez');
  assert.equal(doc.isVisible(doc.items.get(ids[1])), true);
  const v = annoViewOf(doc);
  assert.equal(v(doc.items.get(ids[0])), null);
  assert.equal(v(doc.items.get(ids[1])), doc.items.get(ids[1]));
  // ek açıklamasız nesne her zaman görünür
  const [pid] = doc.addEntities('düz', [{ type: 'LINE', layer: '0', startPoint: P(0, 0), endPoint: P(1, 1) }]);
  assert.equal(doc.isVisible(doc.items.get(pid)), true);
});

test('pafta penceresi: görüntü dönüşümü pencere ölçeğinde, belge değişmez; ANNOALLVISIBLE pencerede de geçerli', () => {
  const { doc, ids, e } = setup(4, [text(), text({ startPoint: P(0, 1000) })]);
  doc.modifyIds('ölçek', [ids[0]], (x) => addScaleTo(x, '1:50'));
  const vp = { height: 100, viewHeight: 5000, width: 100, viewportCenter: P(0, 0), displayCenter: P(0, 0) };
  assert.equal(viewportN(vp, unitMmOf(doc)), 50);
  // saf dönüşüm
  const d = displayEntity(doc, e(0), 50);
  near(d.textHeight, 125); assert.deepEqual(d.startPoint, e(0).startPoint); assert.notEqual(d, e(0));
  near(e(0).textHeight, 250, 1e-12);
  const it0 = doc.items.get(ids[0]), it1 = doc.items.get(ids[1]);
  const v = annoViewOf(doc, { vpN: 50 });
  const r = v(it0);
  assert.notEqual(r, it0);
  const h0 = it0.bbox[3] - it0.bbox[1], h1 = r.bbox[3] - r.bbox[1];
  near(h1 / h0, 0.5, 1e-6);
  assert.equal(v(it0), r, 'önbellek');
  assert.equal(v(it1), it1, 'desteklemeyen: ANNOALLVISIBLE=1 iken geçerli boyutta');
  cfgRef(doc).allVis = 0;
  assert.equal(annoViewOf(doc, { vpN: 50 })(it1), null);
  // pencere ölçeği geçerli ölçekle aynıysa dönüşüm yok
  assert.equal(annoViewOf(doc, { vpN: 100 })(it0), it0);
  // m biriminde: viewHeight 5 m, yükseklik 100 mm → 1:50
  assert.equal(viewportN({ height: 100, viewHeight: 5 }, 1000), 50);
});

test('geri al / yinele: ölçek ile nesne boyutu hiç ayrışmaz', () => {
  const { doc, e } = setup(4, [text(), dim()]);
  setCannoscale(doc, '1:50');
  near(e(0).textHeight, 125);
  doc.undo();
  assert.equal(cfgOf(doc).cur, '1:100'); near(e(0).textHeight, 250); near(e(1)._dimTxt, 250);
  assert.deepEqual(e(0)._anno.scales, ['1:100']);
  doc.redo();
  assert.equal(cfgOf(doc).cur, '1:50'); near(e(0).textHeight, 125); near(e(1)._dimTxt, 125);
  // ölçek değişiminden sonra oluşturulan nesnenin geri alınması ölçeği değiştirmez
  const [id] = doc.addEntities('yeni', [text({ textHeight: 125 })]);
  doc.undo();
  assert.equal(doc.items.has(id), false); assert.equal(cfgOf(doc).cur, '1:50');
  doc.undo(); // ölçek değişimi
  assert.equal(cfgOf(doc).cur, '1:100'); near(e(0).textHeight, 250);
});

test('uzlaştırma (saf): kayan nokta gürültüsü ve uygun olmayan tür', () => {
  const doc = new CadDocument();
  assert.ok(sameSizes({ h: 2.5 }, { h: 2.5000000000000004 }));
  assert.ok(!sameSizes({ h: 2.5 }, { h: 2.6 }));
  const ch = [{ id: 1, before: null, after: { type: 'LINE', _anno: { paper: {}, scales: ['1:1'] } } }];
  reconcileChanges(doc, ch);
  assert.equal('_anno' in ch[0].after, false);
  // k farklı → kâğıttan yeniden kurulur; k aynı → kâğıt modelden türetilir
  cfgRef(doc).cur = '1:50';
  const a = text({ textHeight: 50, _anno: { paper: { h: 2.5 }, scales: ['1:20'], k: 20 } });
  const b = text({ textHeight: 500, _anno: { paper: { h: 2.5 }, scales: ['1:50'], k: 50 } });
  reconcileChanges(doc, [{ id: 1, before: null, after: a }, { id: 2, before: null, after: b }]);
  near(a.textHeight, 125); near(a._anno.k, 50); near(b._anno.paper.h, 10);
});

test('kopya _anno taşır; kâğıt alanında _anno uygulanmaz', () => {
  const { doc, ids, e } = setup(4, [text()]);
  const [cid] = doc.transformIds('kopyala', [ids[0]], [1, 0, 0, 1, 100, 0], true);
  const c = doc.items.get(cid).e;
  assert.ok(isAnno(c)); assert.deepEqual(c._anno.scales, e(0)._anno.scales); near(c.textHeight, 250);
  c._anno.scales.push('X');
  assert.equal(e(0)._anno.scales.length, 1, 'derin kopya');
});

test('ANNOUPDATE planı ve ölçek listesi düzenleme', () => {
  const { doc, ids, e } = setup(4, [text()]);
  doc.items.get(ids[0]).e.textHeight = 999; // dışarıdan bozulmuş (commit dışı)
  const ch = planAnnoUpdate(doc);
  assert.equal(ch.length, 1); near(ch[0].after.textHeight, 250);
  doc.commit('güncelle', ch);
  near(e(0).textHeight, 250);
  const x = structuredClone(e(0));
  assert.equal(addScaleTo(x, '1:50'), true); assert.equal(addScaleTo(x, '1:50'), false);
  assert.equal(removeScaleFrom(x, '1:100'), true); assert.equal(removeScaleFrom(x, '1:50'), false, 'en az bir ölçek kalır');
  assert.deepEqual(x._anno.scales, ['1:50']);
});

test('yeni nesne: kâğıt yüksekliği verilen ya da ayardan orantılı', () => {
  const doc = new CadDocument(); doc.units = 6; cfgRef(doc).cur = '1:50'; cfgRef(doc).dimTxt = 3; cfgRef(doc).textH = 2;
  const t = text({ textHeight: 2.5 });
  annotateNew(doc, t, { paperGiven: true });
  near(t.textHeight, 0.125); near(t._anno.paper.h, 2.5); assert.deepEqual(t._anno.scales, ['1:50']);
  const d = dim({ _dimTxt: 0.4, _dimAsz: 0.2 });
  annotateNew(doc, d);
  near(d._anno.paper.txt, 3); near(d._anno.paper.asz, 1.5); near(d._dimTxt, 0.15); near(d._dimAsz, 0.075);
  const m = ml({ style: { h: 0.5 } });
  annotateNew(doc, m);
  near(m._anno.paper.h, 2); near(m.textHeight, 0.1);
  assert.equal(annotateNew(doc, { type: 'LINE' }), false);
});

test('XDATA gidiş-dönüş ve DXF yüklemesinde ölçek çıkarımı / AcadAnnotative', () => {
  const { doc, e } = setup(4, [text(), dim()]);
  setCannoscale(doc, '1:50');
  const s = annoXdataPart(e(0), 0, doc);
  assert.ok(s.length <= 255 && /"c":"1:50"/.test(s));
  assert.equal(annoXdataPart(e(0), 1, doc), undefined);
  // uzun kayıt parçalanır
  const big = structuredClone(e(1)); for (let i = 0; i < 40; i++) big._anno.scales.push(`1:${1000 + i}`);
  const parts = ANNO_XKEYS.map((_, k) => annoXdataPart(big, k, doc)).filter(Boolean);
  assert.ok(parts.length > 1 && parts.every((p) => p.length <= 255));
  const back = { ...dim() };
  parts.forEach((p, k) => annoXdataSet(back, p, k));
  assert.equal(back._anno.scales.length, big._anno.scales.length);
  // yükleme: DXF'te geometri yazım ölçeğinde (1:50); yeni belgede ayar yok → çoğunluktan çıkarılır
  const d2 = new CadDocument();
  const t2 = text({ textHeight: 125 }); annoXdataSet(t2, s);
  const plain = text({ textHeight: 300, xdata: [{ appName: 'AcadAnnotative', value: [] }] });
  const ids = d2.addEntities('dxf', [t2, plain]);
  const r = finishDxfLoad(d2);
  assert.equal(r.cur, '1:50'); assert.equal(r.count, 1);
  const L = d2.items.get(ids[0]).e;
  near(L.textHeight, 125); near(L._anno.k, 50); near(L._anno.paper.h, 2.5);
  const n = markImportedAnnotative(d2, (x) => (x.xdata || []).map((q) => q.appName));
  assert.equal(n, 1);
  const P2 = d2.items.get(ids[1]).e;
  near(P2._anno.paper.h, 6); assert.deepEqual(P2._anno.scales, ['1:50']);
});

test('ölçek adı çözümü listeye göre: liste değişince önbellek yenilenir', () => {
  const doc = new CadDocument();
  assert.equal(nOfName(doc, 'DETAY'), NaN);
  doc._scaleList = [{ name: 'DETAY', paper: 1, drawing: 5 }];
  assert.equal(nOfName(doc, 'DETAY'), 5);
  doc._scaleList = [{ name: 'DETAY', paper: 1, drawing: 10 }];
  assert.equal(nOfName(doc, 'DETAY'), 10);
  assert.equal(nOfName(doc, '1:75'), 75, 'listede olmayan oran ayrıştırılır');
});
