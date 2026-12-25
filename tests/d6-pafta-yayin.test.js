// PUBLISH: ekran alanı, yeniden adlandırılan pafta, antet tarihi / çizim adı.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { line, model, sheet, layCtx, plotOps, near } from './fixtures/d6-pafta.mjs';
import { drawn, streams, readPdf } from './fixtures/pdfread.mjs';
import { setHost } from '../src/ext-api.js';
import { runPublish } from '../src/ext/publish.js';
import { plotContext } from '../src/ext/plot.js';
import { defaultPageSetup, layoutDefault, setCurrentPageSetup } from '../src/plot/pagesetup.js';
import { sheetsForDoc, restoreForDoc, docIdentity, serializeList } from '../src/plot/publish.js';
import { renameLayout, deleteLayout } from '../src/layout/list.js';

const S0 = defaultPageSetup({ frame: false, titleBlock: false });
function host(d, over = {}) {
  const saved = [], project = {};
  setHost({ app: { message() {}, fileName: 'Kat Planı.dwg', inLayout: false, ...over.app }, modelDoc: d, doc: d, unitMm: () => 1, project: () => project, renderer: { viewRect: () => [0, 0, 100, 60], ...over.renderer },
    toast() {}, saveBlob: async (n, b) => { saved.push(new Uint8Array(await b.arrayBuffer())); return n; } });
  return { saved, project };
}
const page = (layout, setup = {}) => ({ id: 'x', src: 'current', file: null, layout, label: layout || 'Model', include: true, setup });

test('Kayıtlı "Ekran" alanı: PUBLISH etkin alanın görünümünü basar, PLOT ile aynı', async () => {
  const d = model([line(10, 10, 90, 10), line(5000, 5000, 5100, 5000)]), h = host(d);
  setCurrentPageSetup(d, null, { ...S0, area: 'display' });
  const r = await runPublish([page(null)]), S = drawn(streams(h.saved[0])[0]).filter((o) => o.op === 'S');
  const P = await plotOps(d, d._pageSetups.current.Model, plotContext());
  assert.equal(S.length, 1); assert.deepEqual(S[0].pts, P.S[0].pts); assert.deepEqual(r.notes, []);
});
test('Ekranda olmayan paftanın "Ekran" alanı: tümü basılır ve uyarılır', async () => {
  const d = sheet(420, 297, [line(10, 10, 90, 10)]); host(d);
  setCurrentPageSetup(d, 'P', layoutDefault({ area: 'display' }));
  const r = await runPublish([page('P')]);
  assert.equal(r.notes.length, 1); assert.match(r.notes[0], /^P: .*ekranda değil/);
  // pafta ekrandayken görünümü basılır
  const L = layCtx(d).layout, h = host(d, { app: { inLayout: true }, renderer: { layout: L, viewRect: () => [0, 0, 50, 50] } });
  assert.deepEqual((await runPublish([page('P')])).notes, []);
  const o = drawn(streams(h.saved[0])[0]).find((x) => x.op === 'S'), P = await plotOps(d, d._pageSetups.current.P, plotContext());
  assert.deepEqual(o.pts, P.S[0].pts);
});
test('Antet: PUBLISH tarihi ve çizim adını PLOT gibi doldurur', async () => {
  const d = model([line(0, 0, 50, 0)]), h = host(d);
  setCurrentPageSetup(d, null, defaultPageSetup());
  await runPublish([page(null)]);
  const txt = (await readPdf(h.saved[0])).pages[0].text;
  assert.ok(txt.includes(plotContext().title.date), txt); assert.ok(txt.includes('Kat Planı'), txt);
  setCurrentPageSetup(d, null, defaultPageSetup({ title: { drawing: 'E-01' } })); await runPublish([page(null)]);
  assert.ok(!(await readPdf(h.saved[1])).pages[0].text.includes('Kat Planı'), 'yazılmış ad değişmez');
});
test('Pafta yeniden adlandırılınca yayın listesindeki satır (dahil değil, A4, sıra) korunur; geri al da', () => {
  const d = sheet(420, 297); d.uid = 'u1'; d.layouts.push({ name: 'Q', tab: 2, min: { x: 0, y: 0 }, max: { x: 420, y: 297 }, entities: [], viewports: [] });
  const h = host(d), id = docIdentity(d, { name: 'Kat Planı.dwg' }), list = sheetsForDoc(d, { name: 'Kat Planı.dwg' });
  list[0].include = false; list[0].setup.paper = 'A4'; list.reverse();
  h.project.ext = { publish: { doc: id, known: ['P', 'Q'], list: serializeList(list) } };
  const open = () => restoreForDoc(h.project.ext.publish, id, d, { name: 'Kat Planı.dwg' });
  const chk = (n) => { const r = open(); assert.deepEqual(r.list.map((s) => [s.layout, s.include, s.setup.paper, s.label]), [['Q', true, 'auto', 'Kat Planı-Q'], [n, false, 'A4', `Kat Planı-${n}`]]); assert.deepEqual(r.added, []); };
  renameLayout(d, d.layouts[0], 'Zemin'); chk('Zemin');
  d.undo(); chk('P'); d.redo(); chk('Zemin');
  // silinmiş paftanın adını alan pafta kendi satırını korur
  deleteLayout(d, d.layouts[1]); renameLayout(d, d.layouts[0], 'Q');
  assert.deepEqual(open().list.map((s) => [s.layout, s.include]), [['Q', false]]);
  // ikisi de geri alınınca silinmiş paftanın satırı (dahil değil) da döner, yeni pafta sayılmaz
  d.undo(); h.project.ext.publish.list.find((x) => x.layout === 'Q').include = false; d.redo(); d.undo(); d.undo();
  assert.deepEqual(open().list.map((s) => [s.layout, s.include]), [['Q', false], ['Zemin', false]]); assert.deepEqual(open().added, []);
  d.redo(); d.redo();
  // başka çizimin kayıtlı listesine dokunulmaz
  h.project.ext.publish = { doc: { path: 'C:/b.dwg', name: 'b.dwg', uid: 'x' }, known: ['Q'], list: serializeList(sheetsForDoc(d)) };
  renameLayout(d, d.layouts[0], 'R'); assert.equal(h.project.ext.publish.list[0].layout, 'Q');
});
