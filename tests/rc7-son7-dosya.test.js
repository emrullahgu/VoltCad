// Son pencere denemesinin dosya ve kayıt bulguları
import test from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { registry as EXT, setHost, extData, extOpen } from '../src/ext-api.js';
import { createSaver } from '../src/savedrawing.js';
import { encodeVcad } from '../src/vcadfile.js';
import '../src/sidestate.js';
import { world, line, sleep } from './_sekme-world.js';

test('rapordan sonra Ctrl+S: kaydı gelmemiş rapor tarihi "kayıt sürerken değişti" sayılmaz; gerçekten sonradan yapılan iş sayılır', async () => {
  const doc = new CadDocument(), project = { list: [{ name: 'P' }], cur: 0 }, toasts = [], app = { fileName: 'a.vcad', filePath: 'C:/a.vcad', savePath: 'C:/a.vcad' };
  setHost({ app, doc, modelDoc: doc, project: () => project, toast() {}, editor: { doc, app } });
  let sirada = null;
  const S = createSaver({ doc, app, EXT, h: () => ({}), openDlg: async () => null, toast: (m) => toasts.push(m), desktop: { async saveFile(o) { sirada?.(); return o.path; } },
    vcadPack: () => encodeVcad(doc.toNative({ panels: project })), getSysvar: () => 1, setSysvar() {}, runSaveHandlers: async () => false, updateTitle() {},
    savePathNeedsRewrite: () => EXT.sideState.quietly(doc, () => false) }); // masaüstünde dış referans yolları kayıttan sonra böyle yenilenir (src/ext/xref.js)
  doc.addEntities('x', [line(5)]); EXT.sideState.settle(doc);
  assert.equal(await S.save(), true);
  project.meta = { date: '28.12.2026' }; // main.js reportDialog
  assert.equal(await S.save(), true); assert.equal(doc.dirty, false); assert.ok(!toasts.some((m) => /Kayıt sürerken/.test(m)), toasts.join('\n'));
  sirada = () => doc.addEntities('y', [line(7)]);
  assert.equal(await S.save(), false); assert.equal(doc.dirty, true); assert.match(toasts.at(-1), /Kayıt sürerken/);
});

test('STRING: açılırken kataloğa örnek kayıt yazılması çizimi değiştirmiş saymaz; kullanıcının değeri sayılır', async () => {
  const W = world(); setHost(W.H); EXT.fileTabs = W.tabs; W.H.saveProject = () => W.tabs.projectChanged();
  try {
    await W.open('a.vcad', 'C:/a.vcad'); await sleep(5); W.doc.dirty = false;
    extOpen(['pvstrings', 'catalog'], () => { extData('pvstrings', { designs: [] }).designs.push({ id: 'fv-1' }); extData('catalog', { items: [] }).items.push({ id: 'm' }); W.H.saveProject(); });
    W.H.saveProject(); assert.equal(W.doc.dirty, false);
    W.project.ext.pvstrings.designs[0].name = 'Çatı'; W.H.saveProject(); assert.equal(W.doc.dirty, true);
  } finally { EXT.fileTabs = null; }
});

test('paftada AUDIT ve temizlik, açık dosyanın adını söyler', async () => {
  const { drawingName } = await import('../src/ext-api.js'), m = new CadDocument();
  setHost(null); m.name = 'tek.dxf'; assert.equal(drawingName(m), 'tek.dxf'); // uygulama kurulmadan (araçlar)
  m.layouts = [{ name: 'A3-1', entities: [], viewports: [], min: { x: 0, y: 0 }, max: { x: 420, y: 297 } }];
  setHost({ app: { fileName: 'g3t.vcad' }, modelDoc: m, doc: m, toast() {} });
  const p = m.paperDoc(m.layouts[0]); p.name = 'Yeni çizim.dxf';
  assert.equal(drawingName(p), 'g3t.vcad'); assert.equal(drawingName(m), 'g3t.vcad');
  const baska = new CadDocument(); baska.name = 'b.dxf'; assert.equal(drawingName(baska), 'b.dxf');
});
