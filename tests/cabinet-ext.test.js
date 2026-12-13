// Pano yerleşimi eklentisi (src/ext/cabinet.js): sahte ana makineyle kayıtlar, durum (.vcad proje verisi), ön görünüş
// bloğu (geri al / yinele, yerinde güncelleme), DXF 2004 gidiş-dönüşü (blok + XDATA "cabpano"), kural paketi, rapor, pencere.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { LibreDwg, Dwg_File_Type } from '@mlightcad/libredwg-web';
import { registry, setHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { newPanel } from '../src/panel.js';
import { normalizeLibredwg } from '../src/normalize.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { listPacks, evaluate } from '../src/rules.js';
import { XKEY, LAYERS, blockName, normalizeCabinet } from '../src/cabinet.js';
import '../src/ext/dxfcompat.js'; // VOLTCAD XDATA yazıcısı + geri yükleme

const ext = await import('../src/ext/cabinet.js');

function fakeH() {
  return (tag, attrs, ...kids) => ({ tag, attrs: attrs || {}, kids: kids.flat().filter((k) => k != null), replaceChildren(...k) { this.kids = k.flat().filter((x) => x != null); }, append(...k) { this.kids.push(...k.flat().filter((x) => x != null)); } });
}
function find(n, pred) {
  if (!n || typeof n !== 'object') return null;
  if (pred(n)) return n;
  for (const k of n.kids || n.items || []) { const r = find(k, pred); if (r) return r; }
  return null;
}
const textOf = (n) => (n == null ? '' : typeof n === 'string' ? n : (n.kids || []).map(textOf).join(''));

function setup({ unitMm = 1 } = {}) {
  const doc = new CadDocument();
  const project = { list: [newPanel()], cur: 0, source: null };
  const msgs = [], toasts = [], saved = [];
  const ed = {
    doc, tool: null, app: { message: (m, bad) => msgs.push([m, !!bad]) },
    finishTool(m) { msgs.push([m, false]); this.tool = null; },
    run(name) { const n = registry.commands[String(name).toUpperCase()] || name; if (registry.tools[n]) this.tool = registry.tools[n](this); else registry.actions[n]?.(this, {}); },
  };
  const H = {
    app: ed.app, editor: ed, doc, modelDoc: doc, h: fakeH(), fmt: String, toast: (m, bad) => toasts.push([m, !!bad]), saveBlob: (...a) => saved.push(a),
    project: () => project, saveProject() {}, unitMm: () => unitMm, renderLayers() {},
    openDlg: (build) => new Promise((resolve) => { const f = { items: [], append(...x) { this.items.push(...x.flat().filter((k) => k != null)); } }; build(f, resolve, () => {}); H.lastDlg = f; resolve(null); }),
  };
  setHost(H);
  ext._test.setCur(null);
  return { doc, project, ed, H, msgs, toasts, saved };
}

test('kayıtlar: komutlar, yerleştirme aracı, Hesap türü, rapor, XDATA alanı ve kural paketi', () => {
  const c = registry.commands;
  for (const k of ['PANOYERLESIM', 'PANOYERLEŞİM', 'CABINETLAYOUT', 'PYER']) assert.equal(c[k], 'cabinet', k);
  for (const k of ['PANOGORUNUS', 'PANOGÖRÜNÜŞ', 'CABINETVIEW']) assert.equal(c[k], 'cabinetview', k);
  assert.equal(typeof registry.tools.cabinetplace, 'function');
  assert.ok(registry.calcs.some((x) => x.key === 'cabinet'));
  assert.ok(registry.reportSections.includes(ext.reportSection));
  assert.ok(registry.xdataFields.some((f) => f.key === XKEY));
  assert.ok(listPacks().some((p) => p.id === 'cabinet'));
  assert.ok(registry.menu.some((m) => m.kbd === 'PANOYERLESIM'));
});

test('durum: proje eklenti verisinde; yeniden adlandırılan pano uid ile bulunur; kural paketi yalnız durumu olan panoyu denetler', () => {
  const { project } = setup();
  const pn = project.list[0];
  pn.uid = 'u-pano-1';
  assert.equal(ext.cabinetOf(pn, false), null);
  let out = evaluate({ project }, { packs: ['cabinet'] });
  assert.equal(out.findings.length, 0);
  const cab = ext.cabinetOf(pn);
  assert.equal(project.ext.cabinet.panels['TP-1'], cab);
  assert.equal(cab.uid, 'u-pano-1');
  cab.mode = 'manual'; cab.enclosure = { W: 300, H: 300, D: 100 };
  out = evaluate({ project }, { packs: ['cabinet'] });
  assert.ok(out.findings.some((f) => f.code === 'PANO.DERINLIK' && f.refs.panel === 'TP-1'));
  pn.name = 'ANA';
  assert.equal(ext.cabinetOf(pn), cab);
  assert.deepEqual(Object.keys(project.ext.cabinet.panels), ['ANA']);
  // .vcad: proje verisi JSON olarak saklanır
  assert.deepEqual(normalizeCabinet(JSON.parse(JSON.stringify(project.ext.cabinet.panels.ANA))), JSON.parse(JSON.stringify(cab)));
});

test('ön görünüş: blok + INSERT tek geri alma adımı; yeniden yerleştirmede blok yerinde güncellenir; birim ölçeği', () => {
  const { doc, project } = setup();
  const pn = project.list[0];
  const n0 = doc.undoStack.length;
  const r = ext.placeFrontView(doc, pn, [1000, 500]);
  const name = blockName('TP-1');
  assert.equal(r.name, name); assert.equal(r.updated, false);
  assert.equal(doc.undoStack.length, n0 + 1);
  const blk = doc.blocks.get(name);
  assert.ok(blk.entities.length > 50);
  for (const L of Object.values(LAYERS)) assert.ok(doc.layers.has(L), L);
  const e = doc.items.get(r.ids[0]).e;
  assert.deepEqual([e.type, e.name, e.insertionPoint.x, e.insertionPoint.y, e.cabinetPanel], ['INSERT', name, 1000, 500, 'TP-1']);
  doc.undo();
  assert.equal(doc.items.has(r.ids[0]), false); assert.equal(doc.blocks.has(name), false);
  doc.redo();
  assert.equal(doc.blocks.get(name), blk); assert.equal(doc.items.get(r.ids[0]).e.name, name);
  // ikinci yerleştirme: aynı blok yeni tanımla (devre eklendi), eski tanım geri almada döner
  pn.circuits.push({ ...pn.circuits[0], no: '5', desc: 'Ek priz' });
  const r2 = ext.placeFrontView(doc, pn, [3000, 500]);
  assert.equal(r2.updated, true);
  const blk2 = doc.blocks.get(name);
  assert.notEqual(blk2, blk);
  assert.ok(blk2.entities.some((x) => x.type === 'TEXT' && x.text === '-F5'));
  doc.undo();
  assert.equal(doc.blocks.get(name), blk);
  doc.redo();
  // yalnız güncelleme (INSERT eklemeden)
  const n1 = doc.undoStack.length;
  const r3 = ext.placeFrontView(doc, pn, [0, 0], { insert: false });
  assert.deepEqual(r3.ids, []); assert.equal(doc.undoStack.length, n1 + 1);
  // metre birimli çizim: 1 birim = 1000 mm → gövde 0,6 × 0,8 (elle katalog muhafazası)
  const m = setup({ unitMm: 1000 });
  Object.assign(ext.cabinetOf(m.project.list[0]), { mode: 'catalog', enclosureId: 'gen-pano-duvar-600x800x250' });
  ext.placeFrontView(m.doc, m.project.list[0], [0, 0]);
  const pl = m.doc.blocks.get(name).entities.find((x) => x.type === 'LWPOLYLINE');
  assert.deepEqual(pl.vertices[2], { x: 0.6, y: 0.8, bulge: 0 });
});

test('PANOGÖRÜNÜŞ aracı: nokta → yerleştirme ve ileti; pano yoksa uyarı', () => {
  const { doc, ed, msgs, project, toasts } = setup();
  ed.run('PANOGORUNUS');
  assert.ok(ed.tool?.onPoint);
  ed.tool.onPoint([10, 20]);
  assert.match(msgs.at(-1)[0], /TP-1 ön görünüşü VC_PANO_TP_1 bloğu olarak yerleştirildi/);
  const ins = [...doc.items.values()].map((it) => it.e).find((e) => e.type === 'INSERT');
  assert.equal(ins.insertionPoint.x, 10);
  project.list.length = 0;
  ed.run('PANOGORUNUS');
  assert.match(toasts.at(-1)[0], /Önce bir pano/);
});

test('DXF 2004: ön görünüş bloğu ve INSERT XDATA "cabpano" gidiş-dönüşü', async () => {
  const { doc, project } = setup();
  Object.assign(ext.cabinetOf(project.list[0]), { mode: 'catalog', enclosureId: 'gen-pano-duvar-600x800x250' });
  ext.placeFrontView(doc, project.list[0], [0, 0]);
  const txt = writeDxf2004(doc);
  assert.ok(txt.includes(XKEY) && txt.includes('VC_PANO_TP_1'));
  const lib = await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
  const buf = Buffer.from(txt, 'latin1');
  const ptr = lib.dwg_read_data(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length), Dwg_File_Type.DXF);
  const raw = normalizeLibredwg(lib.convert(ptr)); lib.dwg_free(ptr);
  const d3 = new CadDocument();
  d3.load({ header: raw.header, layers: raw.tables.LAYER.entries, ltypes: raw.tables.LTYPE.entries, blocks: raw.tables.BLOCK_RECORD.entries, entities: raw.entities }, 'geri.dxf');
  const back = [...d3.items.values()].map((it) => it.e).filter((e) => e.type === 'INSERT');
  assert.equal(back.length, 1);
  assert.equal(back[0].cabinetPanel, 'TP-1');
  const b = d3.blocks.get('VC_PANO_TP_1');
  assert.ok(b && b.entities.length > 50);
  assert.ok(b.entities.some((e) => e.type === 'TEXT' && e.text === 'LEJANT'));
});

test('pencere: form, sonuçlar, muhafazayı sabitle, yerleşimi kilitle, malzeme CSV', async () => {
  const { H, project, saved } = setup();
  ext._test.setCur('TP-1');
  await H.editor.run('PANOYERLESIM');
  const f = { kids: H.lastDlg.items };
  assert.match(textOf(f), /Pano yerleşimi — muhafaza/);
  assert.ok(find(f, (n) => n.attrs?.['data-cab'] === 'svg'));
  assert.match(textOf(find(f, (n) => n.attrs?.['data-cab'] === 'result')), /Denetim \(\d+\)/);
  const cab = ext.cabinetOf(project.list[0]);
  find(f, (n) => n.attrs?.['data-cab'] === 'fix').attrs.onclick();
  assert.equal(cab.mode, 'catalog'); assert.match(cab.enclosureId, /^gen-pano-/);
  // kilitle: sabitleme tablosu tüm yerleşen cihazları kapsar
  await H.editor.run('PANOYERLESIM');
  find({ kids: H.lastDlg.items }, (n) => n.attrs?.['data-cab'] === 'pin').attrs.onclick();
  const A = ext.analyzeFor(project.list[0]);
  assert.equal(Object.keys(cab.pins).length, A.pack.placed.length);
  assert.deepEqual(ext.pinsOf(A), cab.pins);
  await H.editor.run('PANOYERLESIM');
  find({ kids: H.lastDlg.items }, (n) => n.tag === 'button' && textOf(n) === 'Malzeme CSV').attrs.onclick();
  assert.equal(saved.at(-1)[0], 'TP-1-malzeme.csv');
  assert.match(saved.at(-1)[1], /^﻿"Kalem";"Miktar";"Birim"/);
  // IEC 61439 alanı: IP girişi pn.iec61439'a yazılır
  await H.editor.run('PANOYERLESIM');
  const ip = find({ kids: H.lastDlg.items }, (n) => n.tag === 'input' && n.attrs['data-k'] === 'IP');
  ip.attrs.onchange({ target: { value: ' IP54 ' } });
  assert.equal(project.list[0].iec61439.IP, 'IP54');
});

test('rapor bölümü: yalnız işaretli panolar; anma tablosu, lejant ve bulgular', () => {
  const { project } = setup();
  const section = ext.reportSection;
  const rec = () => { const log = []; return { log, heading: (t) => log.push(['h', t]), para: (t, pt, o) => log.push(['p', t, o?.color]), kv: (p) => log.push(['kv', p]), table: (c, rows) => log.push(['t', rows]), space() {} }; };
  let D = rec(); section(D, { issues: [] });
  assert.equal(D.log.length, 0);
  const cab = ext.cabinetOf(project.list[0]);
  D = rec(); section(D, { issues: [] });
  assert.equal(D.log.length, 0); // durum var ama rapor işaretli değil
  cab.report = true; cab.mode = 'manual'; cab.enclosure = { W: 300, H: 300, D: 100 };
  const issues = [];
  D = rec(); section(D, { issues });
  assert.match(D.log[0][1], /Pano yerleşimi ve IEC 61439 kontrolleri — TP-1/);
  const kv = D.log.find((x) => x[0] === 'kv')[1];
  assert.deepEqual(kv.map((x) => x[0]), ['Muhafaza', 'Montaj plakası', 'İç ayırma biçimi', 'IP / IK', 'InA', 'RDF', 'Kısa devre']);
  assert.ok(D.log.some((x) => x[0] === 't'));
  assert.ok(D.log.some((x) => x[0] === 'p' && /PANO\.DERINLIK/.test(x[1])));
  assert.ok(issues.some((t) => /Pano yerleşimi \(TP-1\)/.test(t)));
});
