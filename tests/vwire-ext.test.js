// Sanal kablolama eklentisi (src/ext/vwire.js): sahte ana makineyle kayıtlar, şema + pano yerleşimi → güzergâh, rapor kaynağı
// "wirelist", kural paketi, kaplama (geri al / yinele, yenileme), DXF 2004 XDATA "vwire" gidiş-dönüşü, pencere ve tel listesi çıktıları.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { LibreDwg, Dwg_File_Type } from '@mlightcad/libredwg-web';
import { registry, setHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { examplePanel } from '../src/panel.js';
import { normalizeLibredwg } from '../src/normalize.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { listPacks, evaluate } from '../src/rules.js';
import { LAYER } from '../src/cabinet/vwire.js';
import { makeProject } from './schemnet-fixture.js';
import '../src/ext/dxfcompat.js';

const cabExt = await import('../src/ext/cabinet.js');
const ext = await import('../src/ext/vwire.js');

function fakeH() {
  return (tag, attrs, ...kids) => ({ tag, attrs: attrs || {}, kids: kids.flat().filter((k) => k != null), replaceChildren(...k) { this.kids = k.flat().filter((x) => x != null); }, append(...k) { this.kids.push(...k.flat().filter((x) => x != null)); } });
}
const textOf = (n) => (n == null ? '' : typeof n === 'string' ? n : (n.kids || n.items || []).map(textOf).join(''));
function find(n, pred) {
  if (!n || typeof n !== 'object') return null;
  if (pred(n)) return n;
  for (const k of n.kids || n.items || []) { const r = find(k, pred); if (r) return r; }
  return null;
}

function setup() {
  const { doc } = makeProject();
  const project = { list: [examplePanel()], cur: 0, source: null };
  const msgs = [], toasts = [], saved = [];
  const ed = {
    doc, tool: null, app: { message: (m, bad) => msgs.push([m, !!bad]) },
    finishTool(m) { msgs.push([m, false]); this.tool = null; },
    run(name) { const n = registry.commands[String(name).toUpperCase()] || name; if (registry.tools[n]) this.tool = registry.tools[n](this); else return registry.actions[n]?.(this, {}); return null; },
  };
  const H = {
    app: ed.app, editor: ed, doc, modelDoc: doc, h: fakeH(), fmt: String, toast: (m, bad) => toasts.push([m, !!bad]), saveBlob: async (...a) => { saved.push(a); },
    project: () => project, saveProject() {}, unitMm: () => 1, renderLayers() {},
    openDlg: (build) => new Promise((resolve) => { const f = { items: [], append(...x) { this.items.push(...x.flat().filter((k) => k != null)); } }; H.lastDlg = f; build(f, resolve, () => {}); resolve(null); }),
  };
  setHost(H);
  cabExt._test.setCur(null);
  ext._test.setCur(null);
  // şemadaki cihazlar panoya ek cihaz olarak (kurgusal örnek)
  const cab = cabExt.cabinetOf(project.list[0]);
  Object.assign(cab, { mode: 'manual', enclosure: { W: 600, H: 800, D: 250 } });
  cab.extra = [{ tag: '-K1', name: 'Kontaktör', modules: 3 }, { tag: '-S1', name: 'Buton', modules: 1 }, { tag: '-H1', name: 'Lamba', modules: 1 }, { tag: '-X1:1', name: 'Klemens', W: 5.2, H: 50, D: 45 }];
  return { doc, project, ed, H, msgs, toasts, saved, pn: project.list[0] };
}

test('kayıtlar: komutlar, kaplama aracı, rapor kaynağı, kural paketi, XDATA alanı', () => {
  setup();
  const c = registry.commands;
  for (const k of ['VIRTUALWIRE', 'SANALKABLO', 'SKABLO']) assert.equal(c[k], 'vwire', k);
  for (const k of ['WIRELIST', 'TELLISTESI', 'TELLİSTESİ', 'TLISTE']) assert.equal(c[k], 'vwireList', k);
  assert.ok(registry.actions.vwire && registry.actions.vwireList && registry.tools.vwireplace);
  assert.ok(registry.reportSources.wirelist?.rows);
  assert.ok(listPacks().some((p) => p.id === 'vwire'));
  assert.ok(registry.xdataFields.some((f) => f.key === 'vwire'));
  assert.ok(registry.menu.some((m) => m.kbd === 'SANALKABLO') && registry.menu.some((m) => m.kbd === 'TELLISTESI'));
});

test('computeFor: şema bağlantıları pano yerleşiminde yönlendirilir; durum .vcad proje verisinde', () => {
  const { pn, project, doc } = setup();
  const st = ext.stateOf(pn);
  assert.equal(st.enabled, true);
  assert.equal(project.ext.vwire.panels['TP-1'], st, 'extData → .vcad');
  const C = ext.computeFor(pn, doc);
  assert.equal(C.conns.length, 5);
  assert.equal(C.R.wires.length, 5, JSON.stringify(C.R.findings));
  assert.ok(C.R.wires.every((w) => w.length > 40 && w.path.length >= 2));
  const x = C.R.wires.find((w) => w.from.ref.startsWith('-X1:1') || w.to.ref.startsWith('-X1:1'));
  assert.ok(x, 'klemens ucu "-X1:1" etiketli cihaza eşlendi');
  // ayar değişikliği sonuca yansır
  st.settings.endReserve = 50;
  const C2 = ext.computeFor(pn, doc);
  assert.ok(Math.abs(C2.R.wires[0].length - C.R.wires[0].length - 60) < 0.2);
  // rapor kaynağı
  const rows = registry.reportSources.wirelist.rows({ doc, project });
  assert.equal(rows.length, 5);
  assert.ok(rows.every((r) => r.panel === 'TP-1' && r.length > 0 && r.cs > 0));
});

test('kural paketi: TEL.YOL (erişim sınırı) MESAJLAR değerlendirmesinde; SANALKABLO çalışmamışsa sessiz', () => {
  const { pn, doc, project } = setup();
  delete project.ext?.vwire;
  const r0 = evaluate({ doc, project: project.list }, { packs: ['vwire'] });
  assert.equal((r0.findings || r0).filter?.((f) => f.code?.startsWith('TEL.')).length ?? 0, 0);
  ext.stateOf(pn).settings.maxReach = 1;
  const res = evaluate({ doc, project: project.list }, { packs: ['vwire'] });
  const list = (res.findings || res).filter((f) => f.code === 'TEL.YOL');
  assert.ok(list.length >= 1, JSON.stringify(res).slice(0, 400));
  assert.match(list[0].message, /^TP-1: /);
});

test('kaplama: ön görünüş üstüne çizim, yenileme tek adım, geri al, sil; DXF XDATA "vwire" gidiş-dönüşü', async () => {
  const { pn, doc } = setup();
  assert.equal(ext.drawOverlay(doc, pn, ext.computeFor(pn, doc).R, ext.computeFor(pn, doc).A), null, 'ön görünüş yoksa nokta gerekir');
  cabExt.placeFrontView(doc, pn, [1000, 0]);
  const C = ext.computeFor(pn, doc);
  const r = ext.drawOverlay(doc, pn, C.R, C.A);
  assert.deepEqual([r.added, r.removed, r.origin], [5, 0, [1000, 0]]);
  assert.ok(doc.layers.has(LAYER));
  const ids = ext.overlayIds(doc, 'TP-1');
  assert.equal(ids.length, 5);
  const e = doc.items.get(ids[0]).e;
  assert.equal(e.layer, LAYER);
  const P = C.A.layout.plate;
  assert.ok(e.vertices.every((v) => v.x >= 1000 + P.x0 - 1e-6 && v.x <= 1000 + P.x0 + P.W + 1e-6), 'plaka içinde');
  // yenileme: eski 5 silinir, yeni 5 eklenir (tek geri alma adımı)
  const n0 = doc.undoStack.length;
  const r2 = ext.drawOverlay(doc, pn, C.R, C.A);
  assert.deepEqual([r2.added, r2.removed, doc.undoStack.length - n0], [5, 5, 1]);
  doc.undo();
  assert.deepEqual(ext.overlayIds(doc, 'TP-1'), ids, 'geri al → önceki kaplama');
  // DXF 2004: XDATA "vwire"
  const txt = writeDxf2004(doc);
  assert.ok(txt.includes('vwire'));
  const lib = await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
  const buf = Buffer.from(txt, 'latin1');
  const ptr = lib.dwg_read_data(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length), Dwg_File_Type.DXF);
  const raw = normalizeLibredwg(lib.convert(ptr)); lib.dwg_free(ptr);
  const d3 = new CadDocument();
  d3.load({ header: raw.header, layers: raw.tables.LAYER.entries, ltypes: raw.tables.LTYPE.entries, blocks: raw.tables.BLOCK_RECORD.entries, entities: raw.entities }, 'geri.dxf');
  const back = [...d3.items.values()].map((it) => it.e).filter((x) => x._vwire);
  assert.equal(back.length, 5);
  assert.equal(back[0]._vwire.panel, 'TP-1');
  assert.ok(back.every((x) => x.type === 'LWPOLYLINE' && x.layer === LAYER && x._vwire.len > 0));
  // sil
  assert.equal(ext.clearOverlay(doc, pn), 5);
  assert.equal(ext.overlayIds(doc, 'TP-1').length, 0);
});

test('pencere ve tel listesi: SANALKABLO özeti, nokta göstererek kaplama, TELLISTESI XLSX / PDF', async () => {
  const { H, ed, saved, doc, msgs } = setup();
  await ed.run('SANALKABLO');
  const f = { kids: H.lastDlg.items };
  assert.match(textOf(f), /Sanal kablolama — pano tel güzergâhı/);
  assert.match(textOf(f), /5 tel, toplam/);
  assert.ok(find(f, (n) => n.attrs?.['data-k'] === 'entry'));
  // dışa aktarma
  const rx = await ext.exportWireList('xlsx', 'TP-1', H);
  assert.equal(rx.rows.length, 5);
  assert.match(saved.at(-1)[0], /_tel-listesi_TP-1\.xlsx$/);
  const rp = await ext.exportWireList('pdf', null, H);
  assert.equal(rp.rows.length, 5);
  const blob = saved.at(-1)[1];
  assert.equal(Buffer.from(await blob.arrayBuffer()).slice(0, 5).toString('latin1'), '%PDF-');
  // ön görünüş yokken kaplama aracı: nokta göster
  ed.run('vwireplace');
  assert.ok(ed.tool?.onPoint);
  ed.tool.onPoint([0, 0]);
  assert.match(msgs.at(-1)[0], /Sanal tel kaplaması: 5 tel çizildi/);
  assert.equal(ext.overlayIds(doc, 'TP-1').length, 5);
  // TELLISTESI penceresi
  await ed.run('TELLISTESI');
  assert.match(textOf({ kids: H.lastDlg.items }), /İmalat tel listesi/);
});

test('düzeltme: kaplama döndürülmüş / aynalanmış ön görünüş INSERT\'ine oturur (insertMatrix)', async () => {
  const { insertMatrix, applyM } = await import('../src/devices.js');
  const { pn, doc } = setup();
  cabExt.placeFrontView(doc, pn, [1000, 0]);
  const ins = ext.frontInsertOf(doc, pn.name);
  const C = ext.computeFor(pn, doc);
  ext.drawOverlay(doc, pn, C.R, C.A);
  const v0 = ext.overlayIds(doc, 'TP-1').map((id) => doc.items.get(id).e.vertices.map((v) => [v.x, v.y]));
  // INSERT'i 90° döndür, y ölçeğini −2 yap (aynala + ölçekle); kaplama aynı yerel noktaları dünya dönüşümüyle taşımalı
  const m0 = insertMatrix(ins);
  ins.rotation = Math.PI / 2; ins.yScale = -2; ins.xScale = 2;
  const m1 = insertMatrix(ins);
  const inv = (m, x, y) => { const det = m[0] * m[3] - m[1] * m[2]; const dx = x - m[4], dy = y - m[5]; return [(m[3] * dx - m[2] * dy) / det, (-m[1] * dx + m[0] * dy) / det]; };
  ext.drawOverlay(doc, pn, C.R, C.A);
  const v1 = ext.overlayIds(doc, 'TP-1').map((id) => doc.items.get(id).e.vertices.map((v) => [v.x, v.y]));
  assert.equal(v1.length, v0.length);
  for (let i = 0; i < v0.length; i++) {
    for (let j = 0; j < v0[i].length; j++) {
      const [lx, ly] = inv(m0, ...v0[i][j]);
      const [ex, ey] = applyM(m1, lx, ly);
      assert.ok(Math.abs(v1[i][j][0] - ex) < 1e-6 && Math.abs(v1[i][j][1] - ey) < 1e-6, `${i}/${j}`);
    }
  }
});
