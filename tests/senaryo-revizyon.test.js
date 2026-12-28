// Senaryo: üç ay süren bir proje. Mühendis, çizimci ve müşteri arasında çizim ve .vcad gidip gelir; mimar yeni plan gönderir; A, B, C
// revizyonları çıkar; onaylı hâl sonradan aynen gösterilir. Her adımda: bir şey yitti mi, eski sayı kaldı mı, program ne değiştiğini söylüyor mu?
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cizim } from './_senaryo.js';
import { getHost, setHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { frameEntities, titleBlocksOf } from '../src/titleblock.js';
import { newPanel } from '../src/panel.js';
import { completeRevision } from '../src/ext/eplanrules.js';
import { revStateOf } from '../src/revisions.js';
import { compareDocs, docFromNative, panelsOfNative, summaryText } from '../src/compare.js';
import { _compareState as S, _startWith, _acceptItems, _closeCompare } from '../src/ext/compare.js';
import { memoryStore } from '../src/histstore.js';
import { saveVersion, loadVersion, diffToOps } from '../src/versions.js';
import { applyOps } from '../src/ops.js';
import { encodeVcad, decodeVcad } from '../src/vcadfile.js';
import { revisionImpact } from '../src/revimpact.js';
import { buildXrefContent, loadXref } from '../src/xref.js';
import { captureState, saveState, listStates, getState, computeRestore, applyEdits } from '../src/layerstates.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { createEnv, openDocument } from './roundtrip/harness.js';

const env = await createEnv();
const dxf = (d) => new TextEncoder().encode(writeDxf2004(d));
const row = (no, o = {}) => ({ no, desc: 'Priz', P: 2, phase: 'L1', cable: 'NYM 3x2,5', S: 2.5, L: 20, In: 16, curve: 'B', cos: 1, kind: 'priz', ...o });
const panel = (name) => ({ ...newPanel(name), name, circuits: [row('1'), row('2', { desc: 'Fırın', phase: 'L2' })] });
const attr = (e, tag) => { const a = e.attribs.find((x) => x.tag === tag); return typeof a.text === 'object' ? a.text.text : a.text; };
const antet = (doc, i) => { const t = titleBlocksOf(doc.paperDoc(doc.layouts[i])); return [attr(t.antets[0].e, 'REV'), t.rows.map((r) => attr(r.e, 'REV_NO')).join()]; };
const mimar = (duvar) => {
  const d = new CadDocument(); d.addLayer('DUVAR', '#808080');
  d.addEntities('m', [[0, 0, 900, 0], [duvar, 0, duvar, 800]].map(([a, b, x, y]) => ({ type: 'LINE', layer: 'DUVAR', startPoint: { x: a, y: b, z: 0 }, endPoint: { x, y, z: 0 } })));
  return buildXrefContent(openDocument(env, 'zemin.dxf', dxf(d)).db, 'ZEMIN');
};
const duvar = (doc) => Math.max(...doc.blocks.get('ZEMIN').entities.map((e) => e.startPoint.x));

test('üç aylık proje: A, B, C revizyonları, müşteri DXF\'i, iki kişinin .vcad kopyası, yeni mimari plan ve onaylı hâle dönüş', async () => {
  const R = cizim(), { doc } = R, store = memoryStore();
  const project = { list: [panel('P1'), panel('P2')], cur: 0, ext: {}, meta: { project: 'Okul' } };
  Object.assign(getHost(), { project: () => project, saveProject() {}, confirm: async () => true }); setHost(getHost());
  const snap = () => doc.toNative({ panels: project });
  const dosya = () => decodeVcad(encodeVcad(snap()).data).obj; // .vcad olarak gönderilip açılan kopya
  const surum = async (name) => (await saveVersion(store, snap(), { name })).id;

  // 1. ay: ilk çizim, mimari altlık, iki pafta, katman durumu, A revizyonu onaylanır
  loadXref(doc, 'ZEMIN', mimar(500), { path: 'zemin.dwg' });
  doc.addEntities('x', [{ type: 'INSERT', layer: '0', name: 'ZEMIN', insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 }]);
  R.go('L', '0,0', '100,0', '100,100', ''); R.go('C', '50,50', '20'); R.go('DIMLINEAR', '0,0', '100,0', '50,-20');
  for (const n of ['E-01', 'E-02']) doc.layouts.push({ name: n, tab: doc.layouts.length + 1, min: { x: 0, y: 0 }, max: { x: 420, y: 297 }, viewports: [], entities: frameEntities(doc, 420, 297, { PROJE: 'Okul', REV: '0' }) });
  saveState(doc, captureState(doc, 'ONAY'));
  completeRevision({ rev: 'A', desc: 'Onaya sunuldu', by: 'EG', approved: 'Müşteri' });
  const idA = await surum('Rev A'), onay = JSON.stringify(await loadVersion(store, idA));
  const A = () => JSON.parse(onay);
  assert.deepEqual([antet(doc, 0), antet(doc, 1)], [['A', 'A'], ['A', 'A']]);

  // Müşteri çizimi DXF olarak işaretleyip yollar: yalnız işaretler görünür, alınır, pano "eklendi" sanılmaz
  const musteri = openDocument(env, 'm.dxf', dxf(doc)).doc;
  musteri.addEntities('i', [{ type: 'TEXT', layer: 'MUSTERI', text: 'PRİZİ KAYDIR', startPoint: { x: 10, y: 20 }, textHeight: 5 }]);
  _closeCompare(true); S.opts = { reverse: false, ignore: [], proximity: true, handles: true };
  await _startWith({ kind: 'file', name: 'm.dxf' }, openDocument(env, 'm.dxf', dxf(musteri)).doc, null);
  assert.deepEqual(S.res.items.map((i) => [i.kind, i.type, i.layer]), [['deleted', 'TEXT', 'MUSTERI']], summaryText(S.res));
  _acceptItems(S.res.items); assert.equal(R.last('TEXT').text, 'PRİZİ KAYDIR');

  // 2. ay: çizimci kopyada P2'yi ve bir çizgiyi, mühendis asılda P1'i değiştirir
  const kopya = dosya(), cizimci = docFromNative(kopya), pc = panelsOfNative(kopya);
  pc.list[1].circuits[0].S = 6;
  cizimci.modifyIds('m', [cizimci.order.find((id) => cizimci.items.get(id).e.type === 'CIRCLE')], (e) => { e.radius = 30; });
  Object.assign(project.list[0].circuits[1], { S: 4, cable: 'NYM 3x4' });
  await _startWith({ kind: 'file', name: 'cizimci.vcad' }, cizimci, pc);
  assert.deepEqual(S.res.panels.map((p) => p.name), ['P1', 'P2'], 'iki kişinin pano değişikliği de görünür');
  _acceptItems(S.res.items);
  assert.equal(R.last('CIRCLE').radius, 30); assert.match(R.msg, /Alınmayan farklar: 2 pano/);
  project.list[1] = structuredClone(pc.list[1]); // P2 elle aktarılır
  await _startWith({ kind: 'file', name: 'cizimci.vcad' }, cizimci, pc);
  assert.deepEqual(S.res.panels.map((p) => p.name), ['P1']); _closeCompare(true);

  // Mimar yeni planı yollar; B yalnız E-01'i, C ikisini de değiştirir
  loadXref(doc, 'ZEMIN', mimar(600), { path: 'zemin.dwg' }); assert.equal(duvar(doc), 600);
  const { rev: B, res } = completeRevision({ rev: 'B', desc: 'Kesitler', sheets: ['E-01'], base: { id: idA, name: 'Rev A' } }, A());
  assert.deepEqual([antet(doc, 0), antet(doc, 1)], [['B', 'A,B'], ['A', 'A']]);
  assert.ok(res.blocks.some((b) => b.name === 'ZEMIN'), 'mimari altlığın değiştiği listede');
  assert.match(B.changes.find((c) => /P1/.test(c.object)).detail, /NYM 3x2,5 → NYM 3x4/);
  assert.match(B.changes.find((c) => /P2/.test(c.object)).detail, /2,5 → 6/);
  const etki = revisionImpact({ old: { doc: docFromNative(A()), project: panelsOfNative(A()) }, new: { doc, project } });
  assert.deepEqual(etki.cables.map((c) => [c.panel, c.circuit, c.Sfrom, c.Sto]), [['P1', '2', 2.5, 4], ['P2', '1', 2.5, 6]]);
  assert.ok(!etki.drawing.layers.some((l) => l.layer === 'REVİZYON'));
  completeRevision({ rev: 'C', desc: 'Uygulama' }); const idC = await surum('Rev C');
  assert.deepEqual([antet(doc, 0), antet(doc, 1)], [['C', 'A,B,C'], ['C', 'A,C']]);
  assert.deepEqual(revStateOf(doc).list.map((r) => r.rev), ['A', 'B', 'C']);
  assert.deepEqual(project.ext.reports.revisions.map((r) => r.rev), ['A', 'B', 'C']);

  // Katman durumu: C'de kapatılan katman ONAY durumuyla eski hâline döner
  doc.layers.get('0').off = true;
  applyEdits(doc, computeRestore(doc, getState(doc, 'ONAY')).edits); assert.equal(!!doc.layers.get('0').off, false);

  // 3. ay: onaylı A hâli. Kayıt bozulmamıştır; çizim aynen döner, tek adımda geri alınır; .vcad'i panolar ve paftalarla birebirdir
  assert.equal(JSON.stringify(await loadVersion(store, idA)), onay);
  const C = JSON.stringify(snap().entities), adim = doc.undoStack.length;
  const r = applyOps(doc, diffToOps(doc, A()).ops, { label: 'A' }); assert.ok(r.ok, JSON.stringify(r.errors));
  assert.equal(JSON.stringify(snap().entities), JSON.stringify(A().entities)); assert.equal(duvar(doc), 500);
  assert.match(summaryText(compareDocs(doc, docFromNative(A()))), /Fark yok/);
  assert.equal(doc.undoStack.length, adim + 1); doc.undo();
  assert.equal(JSON.stringify(snap().entities), C); assert.equal(duvar(doc), 600);
  const a = decodeVcad(encodeVcad(await loadVersion(store, idA)).data).obj, da = docFromNative(a);
  assert.deepEqual(panelsOfNative(a).list.map((p) => p.circuits.map((c) => c.S)), [[2.5, 2.5], [2.5, 2.5]]);
  assert.deepEqual([a.layouts.length, a.docExt.revisions.list.map((x) => x.rev)], [2, ['A']]);
  assert.ok(da.items.size); assert.ok(listStates(doc).length);
  assert.deepEqual(panelsOfNative(await loadVersion(store, idC)).list.map((p) => p.circuits.map((c) => c.S)), [[2.5, 4], [6, 2.5]]);
});
