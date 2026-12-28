// Revizyon alışverişi bulguları (inceleme/revizyon.md): sürüm geri yükleme, revizyon indeksi, karşılaştırma özeti, müşterinin DXF'i.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cizim } from './_senaryo.js';
import { setHost, getHost } from '../src/ext-api.js';
import { frameEntities, titleBlocksOf } from '../src/titleblock.js';
import { newPanel } from '../src/panel.js';
import { completeRevision } from '../src/ext/eplanrules.js';
import { compareDocs, comparePanels, summaryText, docFromNative } from '../src/compare.js';
import { changeRows } from '../src/revisions.js';
import { revisionImpact } from '../src/revimpact.js';
import { _compareState as S, _startWith, _acceptItems, _closeCompare, _versionStore } from '../src/ext/compare.js';
import { _run, RI } from '../src/ext/revimpact.js';
import { saveVersion } from '../src/versions.js';
import { ensureUid } from '../src/uid.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { createEnv, openDocument } from './roundtrip/harness.js';
import { writeDwgFromDxf, DWG_DXF_OPTS } from '../src/dwg/pipeline.js';

const row = (no, o = {}) => ({ no, desc: 'Priz', P: 2, phase: 'L1', cable: 'NYM 3x2,5', S: 2.5, L: 20, In: 16, curve: 'B', cos: 1, kind: 'priz', ...o });
const panel = (name, o = {}) => ({ ...newPanel(name), name, circuits: [row('1'), row('2', { desc: 'Işık', P: 1, phase: 'L2' })], ...o });
function ortam(sheets = []) {
  const R = cizim(), project = { list: [panel('P1'), panel('P2')], cur: 0, ext: {}, meta: {} };
  Object.assign(getHost(), { project: () => project, saveProject() {}, confirm: async () => true });
  setHost(getHost());
  for (const n of sheets) R.doc.layouts.push({ name: n, tab: R.doc.layouts.length + 1, min: { x: 0, y: 0 }, max: { x: 420, y: 297 }, viewports: [], entities: frameEntities(R.doc, 420, 297, { PROJE: 'X', REV: '0' }) });
  return { ...R, R, project, doc: R.doc, snap: () => JSON.parse(JSON.stringify(R.doc.toNative({ panels: project }))) };
}
const bekle = async (f) => { for (let i = 0; i < 400; i++) { if (f()) return; await new Promise((r) => setTimeout(r, 5)); } };
const rev = (doc, i) => { const a = titleBlocksOf(doc.paperDoc(doc.layouts[i])).antets[0].e.attribs.find((x) => x.tag === 'REV'); return typeof a.text === 'object' ? a.text.text : a.text; };

test('-SURUM geri yükleme: pano projesi de sürümdeki hâline döner ve sonuç iletisinde söylenir; aynıysa söylenmez', async () => {
  const { R, project } = ortam();
  R.go('L', '0,0', '100,0', '');
  R.go('-SURUM', 'S', 'Onay A'); await bekle(() => /kaydedildi/.test(R.msg));
  R.go('L', '0,50', '100,50', '');
  R.go('-SURUM', 'R', 'Onay A'); await bekle(() => /geri yüklendi/.test(R.msg));
  assert.doesNotMatch(R.msg, /pano projesi|yüklenmeyen/, 'pano değişmedi: gereksiz bildirim yok');
  project.list[0].circuits[0].S = 4;
  R.go('L', '0,60', '100,60', '');
  const n = R.msgs.length;
  R.go('-SURUM', 'R', 'Onay A'); await bekle(() => R.msgs.slice(n).some((m) => /geri yüklendi/.test(m[0])));
  assert.equal(R.all('LINE').length, 1);
  assert.match(R.msg, /pano projesi.*geri almak için U/); assert.doesNotMatch(R.msg, /yüklenmeyen/); assert.equal(project.list[0].circuits[0].S, 2.5);
  R.doc.undo(); assert.equal(project.list[0].circuits[0].S, 4); assert.equal(R.all('LINE').length, 2); R.doc.redo(); assert.equal(project.list[0].circuits[0].S, 2.5);
  assert.doesNotMatch(R.msg, /paftalar/, 'değişmeyen bölüm sayılmaz');
});

test('REVIZYON geri alınınca RAPORLAR listesine elle girilmiş aynı indeksli satır kalır; kendi satırı gider ve yinelemede gelir', () => {
  const { doc, project } = ortam(['S1']);
  const rows = () => project.ext.reports.revisions.map((r) => r.desc);
  project.ext.reports = { revisions: [{ rev: 'C', date: '2026-12-01', desc: 'elle', by: 'EG' }] };
  completeRevision({ rev: 'C', desc: 'program' });
  doc.undo(); assert.deepEqual(rows(), ['elle']);
  completeRevision({ rev: 'D', desc: 'program' });
  assert.deepEqual(rows(), ['elle', 'program']);
  doc.undo(); assert.deepEqual(rows(), ['elle']);
  doc.redo(); assert.deepEqual(rows(), ['elle', 'program']);
});

test('yalnız seçili paftaya giren revizyon öteki paftanın antetindeki indeksi değiştirmez', () => {
  const { doc } = ortam(['S1', 'S2']);
  completeRevision({ rev: 'A' });
  assert.deepEqual([rev(doc, 0), rev(doc, 1)], ['A', 'A']);
  completeRevision({ rev: 'B', sheets: ['S1'] });
  assert.deepEqual([rev(doc, 0), rev(doc, 1)], ['B', 'A']);
  assert.equal(doc.vcRefdes.sheets.S2.rev, 'A', 'sayfa indeksi antetle aynı');
  completeRevision({ rev: 'C', sheets: ['S1'] });
  assert.deepEqual([rev(doc, 0), rev(doc, 1)], ['C', 'A']);
  completeRevision({ rev: 'D' });
  assert.deepEqual([rev(doc, 0), rev(doc, 1)], ['D', 'D'], 'yeniden giren pafta güncel indekse döner');
  doc.undo(); doc.undo(); doc.undo();
  assert.deepEqual([rev(doc, 0), rev(doc, 1)], ['A', 'A']);
});

test('özet: yalnız pano özelliği değiştiyse ya da boş pano eklendiyse "Fark yok" denmez', () => {
  const { doc } = ortam();
  const P = { list: [panel('P1')] }, sum = (a) => summaryText(compareDocs(doc, doc, { panelsA: a, panelsB: P }));
  assert.match(sum(P), /Fark yok/);
  assert.equal(sum({ list: [panel('P1', { mainIn: 100 })] }), '1 pano özelliği');
  assert.equal(sum({ list: [panel('P1'), panel('P2', { circuits: [] })] }), '1 pano');
});

test('aynı adlı iki pano: ilkindeki fark da bulunur', () => {
  const B = { list: [panel('P'), panel('P')] };
  for (const i of [0, 1]) {
    const A = structuredClone(B); A.list[i].mainIn = 99;
    assert.deepEqual(comparePanels(A, B).map((d) => [d.name, d.props[0].to]), [[i ? 'P (2)' : 'P', 99]]);
  }
});

test('revizyon değişiklik listesi pano alanının eski ve yeni değerini yazar', () => {
  const { doc } = ortam();
  const A = { list: [panel('P1')] }, B = structuredClone(A);
  A.list[0].circuits[0].S = 4; A.list[0].circuits.push(row('3'));
  const [r] = changeRows(compareDocs(doc, doc, { panelsA: A, panelsB: B }));
  assert.match(r.detail, /1 alan değişti.*\+3.*2,5 → 4/);
});

test('revizyon etkisi: yinelenen devre numarasında değişen satırın kendi kablosu yazılır', () => {
  const B = { list: [panel('P', { circuits: [row('1'), row('1', { desc: 'Fırın' })] })] }, A = structuredClone(B);
  Object.assign(A.list[0].circuits[1], { cable: 'NYM 3x6', S: 6 });
  const im = revisionImpact({ old: { project: B }, new: { project: A } });
  assert.deepEqual(im.cables.map((c) => [c.desc, c.Sfrom, c.Sto]), [['Fırın', 2.5, 6]]);
  assert.equal(im.panels[0].circuits[0].desc, 'Fırın');
});

test('revizyon etkisi: revizyon bulutu çizim değişikliği sayılmaz', () => {
  const { R, doc, snap } = ortam();
  R.go('L', '0,0', '100,0', '');
  const old = docFromNative(snap());
  doc.addLayer('REVİZYON', '#ff0000');
  doc.addEntities('b', [{ type: 'LWPOLYLINE', layer: 'REVİZYON', _revId: 'r1', flag: 1, vertices: [{ x: 0, y: 0 }, { x: 9, y: 0 }, { x: 9, y: 9 }] }]);
  const im = revisionImpact({ old: { doc: old }, new: { doc } });
  assert.deepEqual([im.drawing.total, im.redo.length], [0, 0]);
});

test('REVETKI: pano listesi boş sürümde panolar gerçekten eklenmiştir', async () => {
  const { doc, project } = ortam();
  const H = getHost(), el = (tag, a, ...k) => ({ tag, attrs: a || {}, kids: k.flat(9), value: a?.value, checked: a?.checked, append(...x) { this.kids.push(...x.flat(9)); }, replaceChildren(...x) { this.kids = x; } });
  const btn = (n, re) => { if (!n || typeof n !== 'object') return null; if (n.tag === 'button' && re.test(n.kids.join(''))) return n; for (const k of n.kids || []) { const b = btn(k, re); if (b) return b; } return null; };
  let k = 0;
  Object.assign(H, { h: el, openDlg: (build) => new Promise((res) => { const f = el('form'); build(f, res, () => {}); if (k++) { res(null); return; } const s = []; (function w(n) { if (n && typeof n === 'object') { if (n.tag === 'select') s.push(n); (n.kids || []).forEach(w); } })(f); for (const x of s) x.value = x.kids[0]?.attrs.value; btn(f, /^Karşılaştır$/).attrs.onclick(); }) });
  H.app.fileName = 'bos.vcad';
  await saveVersion(await _versionStore(), doc.toNative({ panels: { ...project, list: [] } }), { name: 'Boş', docKey: ensureUid(doc), fileName: 'bos.vcad' });
  await _run();
  assert.equal(RI.last.panelsSkipped, false);
  assert.deepEqual(RI.last.panels.map((p) => p.kind), ['added', 'added']);
});

test('müşterinin DXF\'i: dokunulmamış ölçü, tarama, eğri ve öznitelikli blok "değişti" sayılmaz; panolar "eklendi" sayılmaz', async () => {
  const { R, doc } = ortam();
  R.go('L', '0,0', '100,0', '100,100', ''); R.go('C', '50,50', '20');
  R.go('DIMLINEAR', '0,0', '100,0', '50,-20'); R.go('DIMALIGNED', '0,0', '100,100', '20,80'); R.go('DIMRADIUS', '70,50', '90,50');
  R.go('SPLINE', '0,400', '30,420', '60,400', '', '', '');
  doc.blocks.set('PRZ', { name: 'PRZ', basePoint: { x: 0, y: 0, z: 0 }, entities: [{ type: 'CIRCLE', layer: '0', center: { x: 0, y: 0, z: 0 }, radius: 3 }] });
  doc.addEntities('i', [{ type: 'INSERT', layer: '0', name: 'PRZ', insertionPoint: { x: 150, y: 150, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0, attribs: [{ type: 'ATTRIB', layer: '0', tag: 'NO', text: 'P1/1', startPoint: { x: 154, y: 150 }, textHeight: 2 }] },
    { type: 'HATCH', layer: '0', patternName: 'SOLID', solidFill: 1, patternType: 1, boundaryPaths: [{ boundaryPathTypeFlag: 3, hasBulge: false, isClosed: true, vertices: [{ x: 0, y: -200, bulge: 0 }, { x: 50, y: -200, bulge: 0 }, { x: 50, y: -150, bulge: 0 }] }] }]);
  assert.equal(R.all('DIMENSION').length, 3);
  const env = await createEnv(), oku = (d) => openDocument(env, 'musteri.dxf', new TextEncoder().encode(writeDxf2004(d))).doc;
  const musteri = oku(doc);
  assert.match(summaryText(compareDocs(doc, musteri)), /Fark yok/);
  musteri.addEntities('işaret', [{ type: 'TEXT', layer: 'MUSTERI', text: 'KAYDIR', startPoint: { x: 10, y: 20 }, textHeight: 5 }]);
  const geri = oku(musteri);
  _closeCompare(true); S.opts = { reverse: false, ignore: [], proximity: true, handles: true };
  await _startWith({ kind: 'file', name: 'musteri.dxf' }, geri, null);
  assert.deepEqual([S.res.stats.deleted, S.res.items.length, S.res.panels.length], [1, 1, 0]);
  assert.match(R.msg, /Pano cetvelleri karşılaştırılmadı/);
  // gerçek ölçü değişikliği yine görünür
  const d = geri.order.find((id) => geri.items.get(id).e.type === 'DIMENSION');
  geri.modifyIds('m', [d], (e) => { e.text = '120'; });
  assert.equal(compareDocs(doc, geri).items.filter((i) => i.type === 'DIMENSION').length, 1);
});

test('"Al" yalnız nesneleri alır: alınmayan katman, blok tanımı ve pano farkları iletide', async () => {
  const { R, doc, project, snap } = ortam();
  R.go('L', '0,0', '100,0', '');
  const n = snap(), other = docFromNative(n), P = structuredClone(project);
  P.list[1].circuits[0].S = 6; other.layers.get('0').color = '#00ff00';
  other.modifyIds('m', [other.order[0]], (e) => { e.endPoint.x = 120; });
  _closeCompare(true);
  await _startWith({ kind: 'file', name: 'b.vcad' }, other, P);
  _acceptItems(S.res.items);
  assert.equal(doc.items.get(doc.order[0]).e.endPoint.x, 120);
  assert.match(R.msg, /Alınmayan farklar: 1 katman, 1 pano/);
  _closeCompare(true);
});

test('DXF / DWG\'den açılan çizime yeni revizyon: dosyadaki revizyon satırı değişmez; geri alınca antetteki indeks de döner', async () => {
  const env = await createEnv();
  for (const b of ['dxf', 'js']) {
    const { R, doc, project } = ortam(['S1']);
    completeRevision({ rev: 'A', desc: 'ilk yayın', by: 'EG', date: '2026-12-01' }); completeRevision({ rev: 'B', desc: 'ikinci', by: 'EG', date: '2026-12-02' });
    const dxf = writeDxf2004(doc, b === 'dxf' ? {} : DWG_DXF_OPTS), bytes = b === 'dxf' ? new TextEncoder().encode(dxf) : (await writeDwgFromDxf(dxf, { lib: env.lib, backend: 'js', dwgType: 0 })).bytes;
    Object.assign(project, { ext: {}, meta: {} }); // başka bilgisayar: proje verisi yok
    const g = openDocument(env, b === 'dxf' ? 'gelen.dxf' : 'gelen.dwg', bytes).doc, H = getHost(), eski = H.modelDoc;
    const tanim = Object.getOwnPropertyDescriptor(H, 'modelDoc'), td = Object.getOwnPropertyDescriptor(H, 'doc');
    Object.defineProperty(H, 'modelDoc', { configurable: true, value: g }); Object.defineProperty(H, 'doc', { configurable: true, value: g });
    try {
      const satir = () => titleBlocksOf(g.paperDoc(g.layouts[0])).rows.map(({ e }) => e.attribs.map((a) => (typeof a.text === 'object' ? a.text.text : a.text)).join('|'));
      const ilk = satir(); assert.equal(ilk.length, 2); assert.match(ilk[0], /^A\|.*ilk yayın/);
      completeRevision({ rev: 'C', desc: 'üçüncü', by: 'EG', date: '2026-12-03' });
      assert.deepEqual(satir().slice(0, 2), ilk, b); assert.match(satir()[2], /^C\|.*üçüncü/); assert.equal(rev(g, 0), 'C');
      g.undo(); assert.deepEqual(satir(), ilk); assert.equal(rev(g, 0), 'B', b + ' geri al');
      g.redo(); assert.deepEqual(satir().slice(0, 2), ilk); assert.equal(rev(g, 0), 'C');
    } finally { if (tanim) Object.defineProperty(H, 'modelDoc', tanim); else delete H.modelDoc; if (td) Object.defineProperty(H, 'doc', td); else delete H.doc; assert.equal(H.modelDoc, eski); void R; }
  }
});
