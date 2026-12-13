// eplanrules eklentisi (src/ext/eplanrules.js): sahte ana makineyle komut kayıtları, CIHAZSEC atama, ERC matrisi (geri alma,
// .vcad), REVIZYON tamamlama (antet satırı, özel özellikler, RAPORLAR listesi, PDF) ve kalıcılık.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import zlib from 'node:zlib';
import { registry, setHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { frameEntities, titleBlocksOf } from '../src/titleblock.js';
import { memoryStore } from '../src/histstore.js';
import { saveVersion } from '../src/versions.js';
import { getPack } from '../src/rules.js';
import {
  requirementFromSelection, selectFor, assignToTarget, setErcCell, setErcBlock, resetErc, completeRevision, exportRevisionPdf, currentAntetRev, antetSheets,
  _setVersionStore, devSelectText,
} from '../src/ext/eplanrules.js';
import { S as CAT, loadGeneric } from '../src/ext/catalog.js';
import { makeProject, INS } from './schemnet-fixture.js';

function setup(doc) {
  const msgs = [], saved = [];
  const ext = {};
  const project = { list: [{ name: 'TP-1', circuits: [{ no: '1', desc: 'Motor', phase: '3F', In: 16, curve: 'C' }] }], ext, meta: { project: 'Deneme' } };
  const h = (tag, attrs, ...kids) => ({ tag, attrs: attrs || {}, kids: kids.flat(), append(...x) { this.kids.push(...x); }, replaceChildren(...x) { this.kids = x; }, addEventListener() {} });
  const ed = { doc, sel: new Set(), tool: null, currentLayer: '0', setPrompt() {}, finishTool() { this.tool = null; }, selectionChanged() {},
    run(name) { const n = registry.commands[String(name).toUpperCase()] || name; if (registry.tools[n]) this.tool = registry.tools[n](this); else registry.actions[n]?.(this, {}); } };
  const H = {
    app: { inLayout: false, message: (m, err) => msgs.push([m, !!err]), fileName: 'deneme.vcad' }, editor: ed, h,
    renderer: { request() {} }, get doc() { return doc; }, get modelDoc() { return doc; }, toast: (m) => msgs.push([m, false]),
    openDlg: () => Promise.resolve(null), confirm: async () => true, project: () => project, saveProject() {},
    saveBlob: async (...a) => { saved.push(a); return a[0]; }, renderLayers() {},
  };
  ed.app = H.app;
  setHost(H);
  return { H, ed, msgs, saved, project };
}
const GEN = Object.fromEntries(fs.readdirSync('data/catalog/generic').map((f) => [f, JSON.parse(fs.readFileSync(`data/catalog/generic/${f}`, 'utf8'))]));

test('kayıtlar: komutlar, ERC paketi, kalıcılık kancaları, rapor kaynağı', () => {
  for (const c of ['DEVSELECT', 'CIHAZSEC', 'CİHAZSEÇ', 'PARTSELECT', '-CIHAZSEC', 'ERCMATRIS', 'ERCMATRIX', 'REVISION', 'REVIZYON', 'REVİZYON', 'REVREPORT', 'REVRAPOR']) assert.ok(registry.commands[c], c);
  assert.ok(registry.tools.eplanDevSelectCl);
  for (const a of ['eplanDevSelect', 'eplanErcMatrix', 'eplanSchemRules', 'eplanRevision', 'eplanRevReport']) assert.ok(registry.actions[a], a);
  assert.ok(getPack('erc'));
  assert.ok(registry.nativeHooks.some((x) => x.key === 'erc') && registry.nativeHooks.some((x) => x.key === 'revisions'));
  assert.ok(registry.xdataFields.some((x) => x.key === 'revid'));
  assert.ok(registry.reportSources.revizyon_degisiklik);
  assert.ok(registry.menu.some((m) => /CIHAZSEC/.test(m.label)) && registry.menu.some((m) => /REVIZYON/.test(m.label)));
  // başlatmada SEMADENETIM geniş pencereye bağlanır
  setup(new CadDocument());
  assert.equal(registry.commands.SEMADENETIM, 'eplanSchemRules');
});

test('CIHAZSEC: seçili bobinden gereksinim, sonuç ve ana işleve atama (tek geri alma)', async () => {
  await loadGeneric(GEN);
  const p1 = [INS('VC_BOBIN', 40, 185, { DT: '-K1', KONTAKLAR: '3P+1NO+1NC', UC: '24 V DC', IB: '11' })];
  const { doc, pd1 } = makeProject(p1, []);
  const { ed, msgs } = setup(doc);
  ed.doc = pd1;
  const coilId = [...pd1.items.entries()].find(([, it]) => it.e.name === 'VC_BOBIN')[0];
  ed.sel.add(coilId);
  const r = requirementFromSelection(ed);
  assert.deepEqual(r.req.kind, ['CONTACTOR']);
  assert.equal(r.req.poles, 3);
  assert.equal(r.target.id, coilId);
  const res = selectFor(r.req);
  assert.ok(res.results.length > 0);
  assert.equal(res.results[0].rec.id, 'gen-kontaktor-3p-18a-24vdc');
  const n = assignToTarget(res.results[0].rec, { doc: pd1, id: r.target.id }, ed);
  assert.equal(n, 1);
  assert.equal(pd1.items.get(coilId).e.catalogId, 'gen-kontaktor-3p-18a-24vdc');
  assert.ok(CAT.store.layers.project.has('gen-kontaktor-3p-18a-24vdc'));
  pd1.undo();
  assert.equal(pd1.items.get(coilId).e.catalogId, undefined);
  ed.sel.clear();
  assert.equal(requirementFromSelection(ed).req, null);
  const t = await devSelectText('3p 16a 6ka');
  assert.ok(t.results.length >= 3);
  assert.match(msgs.at(-1)[0], /uygun kayıt/);
});

test('ERC matrisi: hücre değişikliği geri alınır, .vcad ile saklanır', () => {
  const { doc } = makeProject();
  setup(doc);
  assert.equal(setErcCell('OUT', 'OUT', 'warning'), true);
  assert.deepEqual(doc.vcErc.matrix, { 'OUT|OUT': 'warning' });
  assert.equal(setErcCell('OUT', 'OUT', 'warning'), false); // değişiklik yok
  assert.equal(setErcBlock('PLC_DO', 'CIKIS'), true);
  assert.equal(doc.vcErc.blocks.PLC_DO, 'OUT');
  const hook = registry.nativeHooks.find((x) => x.key === 'erc');
  const saved = JSON.parse(JSON.stringify(hook.save(doc)));
  doc.undo();
  assert.equal(doc.vcErc.blocks.PLC_DO, undefined);
  doc.undo();
  assert.equal(doc.vcErc, undefined);
  assert.equal(hook.save(doc), undefined);
  const d2 = new CadDocument();
  hook.load(d2, saved);
  assert.deepEqual(d2.vcErc, { matrix: { 'OUT|OUT': 'warning' }, blocks: { PLC_DO: 'OUT' } });
  setup(d2);
  assert.equal(setErcCell('OUT', 'OUT', 'default'), true);
  assert.equal(resetErc(d2), true);
  assert.equal(d2.vcErc, undefined);
});

function revProject() {
  const doc = new CadDocument();
  doc.addEntities('ilk', [{ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 10, y: 0, z: 0 } }]);
  doc.layouts.push({ name: 'P1', tab: 1, min: { x: 0, y: 0 }, max: { x: 420, y: 297 }, viewports: [], entities: frameEntities(doc, 420, 297, { PROJE: 'Deneme', REV: '0' }) });
  doc.undoStack.length = 0;
  return doc;
}

test('REVIZYON: tamamlama — antet satırı, özel özellikler, RAPORLAR listesi, pafta indeksi, PDF; geri alma ve .vcad', async () => {
  const doc = revProject();
  const { saved, project } = setup(doc);
  const store = memoryStore();
  _setVersionStore(store);
  const m = await saveVersion(store, doc.toNative({ panels: { list: project.list } }), { name: 'Rev 0', docKey: doc.uid || 'x' });
  doc.addEntities('ekle', [{ type: 'CIRCLE', layer: 'E-YENI', center: { x: 30, y: 30, z: 0 }, radius: 2 }]);
  assert.equal(currentAntetRev(doc), '0');
  assert.deepEqual(antetSheets(doc), ['P1']);
  const { loadVersion } = await import('../src/versions.js');
  const out = completeRevision({ rev: '', desc: 'Pano eklendi', by: 'EK', checked: 'AB', date: '12.12.2026', base: { id: m.id, name: m.name, t: m.t } }, await loadVersion(store, m.id));
  assert.equal(out.rev.rev, '1'); // antetteki 0'dan sonra
  assert.equal(out.rev.changes.length, 2); // daire + katman
  assert.deepEqual(out.rev.sheets, ['P1']);
  assert.equal(out.plan.clouds, 1);
  const pd = doc.paperDoc(doc.layouts[0]);
  assert.equal(titleBlocksOf(pd).rows.length, 1);
  assert.equal(project.ext.fields.custom.Revizyon, '1');
  assert.equal(project.ext.fields.custom['Rev1.Aciklama'], 'Pano eklendi');
  assert.deepEqual(project.ext.reports.revisions.map((x) => x.rev), ['1']);
  assert.equal(doc.vcRefdes.sheets.P1.rev, '1');
  assert.equal(doc.vcRevisions.list.length, 1);
  // aynı indeks ikinci kez tamamlanamaz
  assert.throws(() => completeRevision({ rev: '1' }), /zaten/);
  // PDF: değişiklik listesi
  const bytes = await exportRevisionPdf(out.rev, doc);
  assert.equal(saved.length, 1);
  assert.match(saved[0][0], /revizyon_1\.pdf$/);
  const s = Buffer.from(bytes).toString('latin1');
  let txt = '';
  for (const mm of s.matchAll(/stream\r?\n([\s\S]*?)endstream/g)) { try { txt += zlib.inflateSync(Buffer.from(mm[1], 'latin1')).toString('latin1'); } catch { /* yok */ } }
  assert.ok(txt.includes('(CIRCLE)') && txt.includes('(E-YENI)') && txt.includes('(Pano eklendi)'));
  // rapor kaynağı
  const rows = registry.reportSources.revizyon_degisiklik.rows({ doc });
  assert.equal(rows.length, 2);
  // .vcad kalıcılığı
  const hook = registry.nativeHooks.find((x) => x.key === 'revisions');
  const data = JSON.parse(JSON.stringify(hook.save(doc)));
  const d2 = new CadDocument();
  hook.load(d2, data);
  assert.equal(d2.vcRevisions.list[0].changes.length, 2);
  // geri alma: satır, bulut, kayıt, özel özellikler ve rapor listesi geri döner
  doc.undo();
  assert.equal(titleBlocksOf(pd).rows.length, 0);
  assert.equal(doc.vcRevisions.list.length, 0);
  assert.equal(project.ext.fields.custom.Revizyon, undefined);
  assert.deepEqual(project.ext.reports.revisions, []);
  assert.equal(doc.vcRefdes.sheets.P1.rev, '');
  doc.redo();
  assert.equal(titleBlocksOf(pd).rows.length, 1);
  assert.equal(doc.vcRevisions.list.length, 1);
  // taban sürümsüz ikinci revizyon: yalnız antet satırı
  const o2 = completeRevision({ rev: '', desc: 'Not' });
  assert.equal(o2.rev.rev, '2');
  assert.equal(o2.plan.clouds, 0);
  assert.equal(titleBlocksOf(pd).rows.length, 2);
});

test('diyaloglar sahte arayüzle kurulur (duman testi)', async () => {
  const { doc } = makeProject();
  const { H, msgs } = setup(doc);
  const built = [];
  H.openDlg = (build) => new Promise((resolve) => { const f = H.h('form'); build(f, resolve, () => {}); built.push(f); setTimeout(() => resolve(null), 30); });
  const { _devSelectDialog, _schemRulesDialog, _revisionDialog } = await import('../src/ext/eplanrules.js');
  _setVersionStore(memoryStore());
  await _devSelectDialog();
  await _schemRulesDialog('matrix');
  await _schemRulesDialog('pins');
  await _schemRulesDialog('findings');
  await _revisionDialog();
  assert.equal(built.length, 5);
  const text = (n) => (n == null ? '' : typeof n === 'string' ? n : (n.kids || []).map(text).join(' '));
  assert.match(text(built[0]), /Cihaz seçimi/);
  assert.match(text(built[1]), /ERC matrisi/);
  assert.match(text(built[4]), /Revizyon tamamla/);
  assert.ok(!msgs.some(([, err]) => err), JSON.stringify(msgs));
});
