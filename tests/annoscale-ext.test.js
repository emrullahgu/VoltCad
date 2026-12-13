// Ek açıklama ölçeği arayüz modülü (src/ext/annoscale.js): commit kancası, .vcad, DXF XDATA, yeni nesneler, PDF
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { cfgOf, cfgRef, setCannoscale, makeAnno, isAnno, curK, setPaperHeight, paperHeight } from '../src/annoscale.js';
import { annoBeforeCommit, setAnnotative, editObjectScales, afterDxfLoad, CREATE_TOOLS } from '../src/ext/annoscale.js';
import { entityXdataItems } from '../src/dxfcompat.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import '../src/ext/dxfcompat.js'; // VOLTCAD XDATA yazıcısı
import { plotPdf } from '../src/pdf.js';
import { scale } from '../src/geometry.js';

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(a), Math.abs(b)), `${a} ≉ ${b}`);
const P = (x, y) => ({ x, y, z: 0 });
const text = (o = {}) => ({ type: 'TEXT', layer: '0', text: 'PANO', startPoint: P(10, 20), endPoint: P(0, 0), textHeight: 250, rotation: 0, halign: 0, valign: 0, ...o });
const dim = (o = {}) => ({ type: 'DIMENSION', _native: true, layer: '0', dimensionType: 1, subDefinitionPoint1: P(0, 0), subDefinitionPoint2: P(5000, 0), definitionPoint: P(5000, 800), text: '', _dimTxt: 250, _dimAsz: 250, _prec: 0, ...o });

function setup(ents = [text()]) {
  const doc = new CadDocument();
  cfgRef(doc).cur = '1:100';
  const ids = doc.addEntities('ekle', ents);
  return { doc, ids, e: (i) => doc.items.get(ids[i]).e };
}

test('ANNOTATIVE: geçerli boyut kâğıt boyutu olur; kaldırınca model boyutu korunur; yalnız uygun türler', () => {
  const { doc, ids, e } = setup([text(), { type: 'LINE', layer: '0', startPoint: P(0, 0), endPoint: P(1, 0) }]);
  assert.equal(setAnnotative(doc, ids, true), 1);
  assert.ok(isAnno(e(0))); near(e(0)._anno.paper.h, 2.5); assert.deepEqual(e(0)._anno.scales, ['1:100']);
  assert.equal('_anno' in e(1), false);
  setCannoscale(doc, '1:50');
  near(e(0).textHeight, 125);
  assert.equal(setAnnotative(doc, ids, false), 1);
  assert.equal('_anno' in e(0), false); near(e(0).textHeight, 125);
  setCannoscale(doc, '1:200');
  near(e(0).textHeight, 125, 1e-12);
});

test('commit kancası: SCALE kâğıt boyutunu değiştirir, başka ölçekten yapıştırma geçerli ölçekte kurulur, özellik düzenleme', () => {
  const { doc, ids, e } = setup();
  setAnnotative(doc, ids, true);
  doc.transformIds('ölçekle', [ids[0]], scale(2, 2));
  near(e(0).textHeight, 500); near(e(0)._anno.paper.h, 5);
  setCannoscale(doc, '1:50');
  near(e(0).textHeight, 250);
  const [fid] = doc.addEntities('yapıştır', [text({ textHeight: 50, _anno: { paper: { h: 2.5 }, scales: ['1:20'], k: 20 } })]);
  const f = () => doc.items.get(fid).e;
  near(f().textHeight, 125); near(f()._anno.k, 50); near(f()._anno.paper.h, 2.5);
  doc.modifyIds('yükseklik', [fid], (x) => { x.textHeight = 250; });
  near(f()._anno.paper.h, 5);
  doc.modifyIds('kâğıt', [fid], (x) => setPaperHeight(x, 3.5, curK(doc), doc.blocks));
  near(f().textHeight, 175); near(paperHeight(f()), 3.5);
  // geri al: kâğıt yüksekliği de geri gelir (nesnenin içinde)
  doc.undo();
  near(f().textHeight, 250); near(f()._anno.paper.h, 5);
});

test('kâğıt alanı: commit _anno kaldırır', () => {
  const doc = new CadDocument();
  const L = { name: 'P1', entities: [], viewports: [] };
  doc.layouts.push(L);
  const pd = doc.paperDoc(L);
  assert.equal(pd.isPaper, true);
  const [id] = pd.addEntities('x', [text({ _anno: { paper: { h: 2.5 }, scales: ['1:100'], k: 100 } })]);
  assert.equal('_anno' in pd.items.get(id).e, false);
  near(pd.items.get(id).e.textHeight, 250);
});

test('yeni nesneler (VCANNONEW): yalnız oluşturma araçlarında, kopyalarda değil', () => {
  const doc = new CadDocument(); doc.units = 4;
  const R = cfgRef(doc); R.cur = '1:50'; R.newAnno = 1; R.dimTxt = 2.5;
  const mk = (after) => [{ id: 1, before: null, after }];
  const d = dim({ _dimTxt: 7, _dimAsz: 7 });
  annoBeforeCommit(doc, mk(d), { tool: 'dimlin' });
  assert.ok(isAnno(d)); near(d._dimTxt, 125); near(d._anno.paper.txt, 2.5);
  const t = text({ textHeight: 9 });
  annoBeforeCommit(doc, mk(t), { tool: 'line' });
  assert.equal('_anno' in t, false, 'listede olmayan araç');
  const c = text({ textHeight: 9, _srcUid: 'x' });
  annoBeforeCommit(doc, mk(c), { tool: 'text' });
  assert.equal('_anno' in c, false, 'kopya');
  R.newAnno = 0;
  const t2 = text({ textHeight: 9 });
  annoBeforeCommit(doc, mk(t2), { tool: 'text' });
  assert.equal('_anno' in t2, false, 'ayar kapalı');
  assert.ok(CREATE_TOOLS.has('smartdim') && CREATE_TOOLS.has('mleader'));
});

test('OBJECTSCALE: ekle / çıkar, en az bir ölçek kalır; geri alınabilir', () => {
  const { doc, ids, e } = setup([text(), text()]);
  setAnnotative(doc, ids, true);
  assert.equal(editObjectScales(doc, ids, { add: ['1:50', '1:20'] }), 2);
  assert.deepEqual(e(0)._anno.scales, ['1:100', '1:50', '1:20']);
  assert.equal(editObjectScales(doc, ids, { remove: ['1:100', '1:50', '1:20'] }), 2);
  assert.equal(e(0)._anno.scales.length, 1);
  doc.undo();
  assert.deepEqual(e(1)._anno.scales, ['1:100', '1:50', '1:20']);
  assert.equal(editObjectScales(doc, ids, {}), 0);
});

test('.vcad gidiş-dönüş: _anno ve CANNOSCALE ayarı korunur', () => {
  const { doc, ids } = setup([text(), dim()]);
  setAnnotative(doc, ids, true);
  cfgRef(doc).allVis = 0; cfgRef(doc).newAnno = 1;
  setCannoscale(doc, '1:50');
  const o = JSON.parse(JSON.stringify(doc.toNative()));
  assert.equal(o.docExt.annoscale.cur, '1:50');
  const d2 = new CadDocument();
  d2.loadNative(o, 'a.vcad');
  const c = cfgOf(d2);
  assert.equal(c.cur, '1:50'); assert.equal(c.allVis, 0); assert.equal(c.newAnno, 1); assert.equal(c.auto, 1);
  const ents = [...d2.items.values()].map((it) => it.e);
  assert.ok(ents.every(isAnno));
  near(ents[0].textHeight, 125); assert.deepEqual(ents[0]._anno.scales, ['1:100', '1:50']); near(ents[1]._anno.paper.txt, 2.5);
  // ayarsız dosya: önceki çizimin ayarı kalmaz
  d2.loadNative(JSON.parse(JSON.stringify(new CadDocument().toNative())), 'b.vcad');
  assert.equal(d2.annoscale, undefined);
});

test('DXF: XDATA yazılır, ek açıklamasız nesneye yazılmaz; yükleme sonrası ayar çıkarılır', () => {
  const { doc, ids, e } = setup([text(), text({ startPoint: P(0, 500) })]);
  setAnnotative(doc, [ids[0]], true);
  setCannoscale(doc, '1:50');
  const items = entityXdataItems(doc, e(0));
  const i = items.findIndex(([, v]) => v === '_anno');
  assert.ok(i >= 0 && /"c":"1:50"/.test(items[i + 1][1]));
  assert.equal(entityXdataItems(doc, e(1)).some(([, v]) => v === '_anno'), false);
  const dxf = writeDxf2004(doc);
  assert.ok(typeof dxf === 'string' && dxf.includes('_anno'));
  // yüklemeyi taklit: XDATA'dan _anno gelmiş, ayar yok
  const d2 = new CadDocument();
  const t = text({ textHeight: 125, _anno: { paper: { h: 2.5 }, scales: ['1:100', '1:50'], k: 0, _c: '1:50' } });
  d2.addEntities('dxf', [t]);
  d2.annoscale = { cur: '1:5' }; // önceki çizimden kalan
  const r = afterDxfLoad(d2);
  assert.equal(r.count, 1);
  assert.equal(cfgOf(d2).cur, '1:50');
  const L = [...d2.items.values()][0].e;
  near(L._anno.k, 50); assert.equal('_c' in L._anno, false);
  const d3 = new CadDocument(); d3.annoscale = { cur: '1:5' };
  afterDxfLoad(d3);
  assert.equal(d3.annoscale, undefined);
});

test('PDF: pafta penceresi ek açıklamalıyı pencere ölçeğinde çizer (belge değişmez)', async () => {
  const { doc, ids, e } = setup([text({ text: 'ABC' })]);
  setAnnotative(doc, ids, true);
  editObjectScales(doc, ids, { add: ['1:50'] });
  const L = { name: 'P1', entities: [], viewports: [{ viewportCenter: P(100, 100), displayCenter: P(10, 20), width: 100, height: 100, viewHeight: 5000 }] };
  doc.layouts.push(L);
  const pd = doc.paperDoc(L);
  const run = () => plotPdf(pd, { layout: { viewports: L.viewports, modelDoc: doc }, window: [0, 0, 297, 210], paper: 'A4', landscape: true, scaleN: 1, margin: 0, noFrame: true, mono: true, lineMm: 0.18, useLw: false, title: null });
  const a = await run();
  assert.ok(a.bytes.length > 100);
  near(e(0).textHeight, 250, 1e-12);
  cfgRef(doc).allVis = 0;
  editObjectScales(doc, ids, { remove: ['1:50'] });
  const b = await run();
  assert.ok(b.bytes.length > 100);
});
