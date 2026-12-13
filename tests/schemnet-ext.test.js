// Şema ağı eklentisi (src/ext/schemnet.js): kayıtlar, .vcad / DXF kalıcılığı, komut işlemleri (tek geri alma adımı), raporlar
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { LibreDwg, Dwg_File_Type } from '@mlightcad/libredwg-web';
import { normalizeLibredwg } from '../src/normalize.js';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { registry, setHost } from '../src/ext-api.js';
import { listPacks } from '../src/rules.js';
import { getTag } from '../src/devtag.js';
import { buildSchemNet } from '../src/schemnet.js';
import { collectCables, CABLE_BLOCK } from '../src/cables.js';
import { buildReport, parseVform } from '../src/reports.js';
import { SCHEM_SYMBOLS, ensureSymbolBlock } from '../src/symbols.js';
import '../src/ext/dxfcompat.js'; // VOLTCAD XDATA yazıcısı + geri yükleme
import '../src/ext/vcad2.js'; // kalıcı UID
import {
  cleanWire, applySettings, addPotentialDef, assignCable, unassignCable, runWireNumbering, setWireProps, parsePotList, selectedWires,
} from '../src/ext/schemnet.js';
import { allSources } from '../src/ext/reports.js';
import { makeProject, LN, INS } from './schemnet-fixture.js';
import fs from 'node:fs';

const toasts = [];
function host(doc, cur) {
  const H = { modelDoc: doc, doc: cur, renderer: { request() {} }, toast: (t) => toasts.push(t), editor: { sel: new Set(), run() {} }, app: {} };
  setHost(H);
  return H;
}
const wireIdAt = (pd, x, y) => [...pd.items.entries()].find(([, it]) => (it.e.type === 'LINE' && Math.hypot(it.e.startPoint.x - x, it.e.startPoint.y - y) < 1e-6)
  || (it.e.type === 'LWPOLYLINE' && Math.hypot(it.e.vertices[0].x - x, it.e.vertices[0].y - y) < 1e-6))?.[0];

test('kayıtlar: komutlar, kural paketi, rapor kaynakları, XDATA alanları, .vcad kancası', () => {
  for (const c of ['POTENTIAL', 'POTANSIYEL', 'POT', 'TERMINALSTRIP', 'KLEMENS', 'KLEMENSDIZI', 'CABLE', 'KABLO', 'WIRENUM', 'TELNUM', 'TELNO', 'WIREPROP', 'TELOZELLIK', 'SCHEMCHECK', 'SEMADENETIM']) assert.ok(registry.commands[c], c);
  for (const a of ['schemPotential', 'schemTerminals', 'schemCable', 'schemWireNum', 'schemWireProp', 'schemCheck']) assert.ok(registry.actions[a], a);
  assert.ok(listPacks().some((p) => p.id === 'schemnet'));
  for (const k of ['terminals', 'cables', 'cablecores', 'wires']) { assert.ok(registry.reportSources[k], k); assert.ok(!registry.reportSources[k].placeholder); }
  assert.ok(allSources().wires.rows !== undefined);
  const xw = registry.xdataFields.find((f) => f.key === 'wire');
  const xn = registry.xdataFields.find((f) => f.key === 'wno');
  assert.ok(xw && xn);
  const e = { type: 'LINE' };
  assert.equal(xw.get(e), '');
  e._wire = { no: '12', color: 'GNYE', cs: 1.5, cable: 'abc', core: 'GNYE', bozuk: 'x' };
  const s = xw.get(e);
  assert.ok(!s.includes('bozuk'));
  const e2 = {}; xw.set(e2, s);
  assert.deepEqual(e2._wire, { no: '12', color: 'GNYE', cs: 1.5, cable: 'abc', core: 'GNYE' });
  xw.set(e2, '{bozuk'); assert.equal(e2._wire.no, '12', 'bozuk veri yok sayılır');
  assert.equal(cleanWire({ cs: '2,5' }).cs, 2.5);
  assert.equal(cleanWire({}), null);
  const t = { type: 'TEXT', _wno: 'u1' };
  assert.equal(xn.get(t), 'u1');
  const nh = registry.nativeHooks.find((k) => k.key === 'schemnet');
  const doc = new CadDocument();
  assert.equal(nh.save(doc), undefined, 'varsayılan ayar yazılmaz');
  doc.vcSchemnet = { transfer: false, potentials: [{ name: '24V', type: 'DCP' }] };
  const saved = nh.save(doc);
  const d2 = new CadDocument();
  nh.load(d2, JSON.parse(JSON.stringify(saved)));
  assert.equal(d2.vcSchemnet.transfer, false); assert.equal(d2.vcSchemnet.potentials[0].name, '24V');
  nh.load(d2, undefined); assert.equal(d2.vcSchemnet, undefined);
  assert.deepEqual(parsePotList('L1=L\nN=N=mavi\n'), [{ name: 'L1', type: 'L', color: undefined }, { name: 'N', type: 'N', color: 'mavi' }]);
});

test('POTANSIYEL: ayarlar ve tanım noktası (geri alınabilir)', () => {
  const { doc, pd1 } = makeProject();
  const H = host(doc, pd1);
  assert.ok(applySettings({ transfer: false }));
  assert.equal(doc.vcSchemnet.transfer, false);
  assert.equal(applySettings({ transfer: false }), false, 'değişiklik yoksa adım yok');
  pd1.undo();
  assert.equal(doc.vcSchemnet, undefined);
  pd1.redo();
  assert.equal(doc.vcSchemnet.transfer, false);
  pd1.undo();
  // boşta tel P2'de: seç ve 24V tanımı ekle
  const pd2 = doc.layouts[1]._doc;
  H.doc = pd2;
  assert.throws(() => addPotentialDef('24V'), /tel seçin/);
  H.editor.sel = new Set([wireIdAt(pd2, 200, 100)]);
  addPotentialDef('24V', 'DCP');
  const sn = buildSchemNet(doc);
  const p = sn.potentials.find((x) => x.name === '24V');
  assert.ok(p); assert.equal(p.type, 'DCP');
  pd2.undo();
  assert.ok(!buildSchemNet(doc).potentials.some((x) => x.name === '24V'));
});

test('KABLO: yeni kablo + otomatik damar tek adımda; mevcut kabloya ekleme; kaldırma', () => {
  const { doc, pd1 } = makeProject();
  const H = host(doc, pd1);
  H.editor.sel = new Set([wireIdAt(pd1, 40, 230), wireIdAt(pd1, 150, 205)]);
  assert.equal(selectedWires(buildSchemNet(doc), H).length, 2);
  const n0 = pd1.undoStack.length;
  const r = assignCable({ spec: { dt: '-W3', type: 'H05VV-F 3G1,5', length: '7' } });
  assert.equal(r.assigned, 2); assert.equal(r.overflow, 0);
  assert.equal(pd1.undoStack.length, n0 + 1, 'tek geri alma adımı');
  const cables = collectCables(doc);
  assert.equal(cables.length, 1);
  assert.equal(cables[0].e.name, CABLE_BLOCK); assert.equal(cables[0].length, 7);
  let sn = buildSchemNet(doc);
  const pe = sn.wires.find((w) => w.potential?.type === 'PE');
  assert.equal(pe.data.cable, cables[0].uid, 'kablo UID ile bağlanır');
  assert.equal(pe.data.core, 'GNYE');
  // mevcut kabloya üçüncü tel (N): dolu damarlar korunur
  H.editor.sel = new Set([wireIdAt(pd1, 40, 180)]);
  const r2 = assignCable({ cable: collectCables(doc)[0] });
  assert.equal(r2.assigned, 1);
  sn = buildSchemNet(doc);
  assert.equal(sn.wires.find((w) => w.pts[0][1] === 180 && w.sheet === 'P1').data.core, 'BU', 'N → mavi');
  assert.equal(sn.wires.find((w) => w.potential?.type === 'PE').data.core, 'GNYE');
  assert.equal(unassignCable(), 1);
  pd1.undo(); pd1.undo();
  assert.equal(collectCables(doc).length, 1);
  pd1.undo();
  assert.equal(collectCables(doc).length, 0, 'geri al: kablo tanımı ve atamalar birlikte');
  assert.ok(!buildSchemNet(doc).wires.some((w) => w.data?.cable));
  H.editor.sel = new Set([wireIdAt(pd1, 40, 230)]);
  assert.throws(() => assignCable({ spec: { dt: '' } }), /DT/);
  assert.throws(() => assignCable({ spec: { dt: '-W9', type: 'bilinmiyor' } }), /damarlar belirlenemedi/);
});

test('TELNUM: tüm proje tek adımda (paftalar bağlı adım), ayarlar saklanır, yalnız seçili; TELOZELLIK', () => {
  const { doc, pd1 } = makeProject();
  const pd2 = doc.layouts[1]._doc;
  const H = host(doc, pd1);
  const r = runWireNumbering({ scheme: 'potential' });
  assert.equal(r.signals, 7); assert.equal(r.labelsAdded, 10);
  assert.equal(doc.vcSchemnet.wn.scheme, 'potential');
  assert.ok(doc.layers.has('VC-TELNO'));
  let sn = buildSchemNet(doc);
  assert.deepEqual([...new Set(sn.wires.map((w) => w.data?.no))].sort(), ['1', 'L1', 'N', 'PE']);
  assert.ok([...pd2.items.values()].some((it) => it.e._wno != null && it.e.text === 'N'));
  pd1.undo();
  sn = buildSchemNet(doc);
  assert.ok(sn.wires.every((w) => !w.data?.no), 'geri al: iki paftada da');
  assert.equal(doc.vcSchemnet, undefined);
  pd1.redo();
  assert.equal(buildSchemNet(doc).wires.filter((w) => w.data?.no).length, 10);
  // yalnız seçili sinyal yeniden numaralanır (sıralı şema)
  H.editor.sel = new Set([wireIdAt(pd1, 40, 230)]);
  runWireNumbering({ scheme: 'sequential', selection: true, start: 100 });
  sn = buildSchemNet(doc);
  assert.equal(sn.wires.find((w) => w.pts[0][1] === 230 && w.sheet === 'P1').data.no, '100');
  assert.equal(sn.wires.find((w) => w.potential?.type === 'PE').data.no, 'PE', 'seçili olmayan korunur');
  // TELOZELLIK
  H.editor.sel = new Set([wireIdAt(pd1, 150, 205)]);
  assert.equal(setWireProps({ color: 'yeşil-sarı', cs: '1,5' }), 1);
  sn = buildSchemNet(doc);
  const pe = sn.wires.find((w) => w.potential?.type === 'PE');
  assert.equal(pe.data.color, 'GNYE'); assert.equal(pe.data.cs, 1.5); assert.equal(pe.data.no, 'PE', 'numara korunur');
  assert.equal(setWireProps({ color: 'yeşil-sarı' }), 0, 'değişiklik yok');
  setWireProps({ color: '', cs: undefined });
  assert.equal(buildSchemNet(doc).wires.find((w) => w.potential?.type === 'PE').data.color, undefined);
});

test('raporlar: klemens planı, kablo listesi, tel listesi şablonları dolu', () => {
  const { doc, pd1 } = makeProject();
  const H = host(doc, pd1);
  runWireNumbering({ scheme: 'sequential' });
  H.editor.sel = new Set([wireIdAt(pd1, 40, 230), wireIdAt(pd1, 150, 205)]);
  assignCable({ spec: { dt: '-W1', type: '3G1,5', length: '4' } });
  const ctx = { doc, data: doc.vcRefdes, project: { list: [] }, catalog: () => null, revisions: [], now: new Date() };
  const vf = (id) => parseVform(fs.readFileSync(new URL(`../forms/${id}.vform`, import.meta.url), 'utf8'), { sources: allSources() });
  for (const [id, n] of [['klemens-plani', 2], ['kablo-listesi', 1], ['tel-listesi', 10], ['kablo-damar-plani', 3]]) {
    const { form, errors, warnings } = vf(id);
    assert.deepEqual(errors, [], id); assert.deepEqual(warnings, [], id);
    const rep = buildReport(form, ctx, { sources: registry.reportSources });
    assert.equal(rep.rows.length, n, id);
    assert.ok(!rep.notes.some((x) => /yer tutucu|henüz yok/i.test(x)), id);
  }
  const rep = buildReport(vf('kablo-listesi').form, ctx, { sources: registry.reportSources });
  assert.equal(rep.rows[0].dt, '=KUM-W1'); assert.equal(rep.rows[0].length, 4);
});

// ---------------------------------------------------------------- DXF

const lib = await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
function reload(txt) {
  const buf = Buffer.from(txt, 'latin1');
  const ptr = lib.dwg_read_data(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length), Dwg_File_Type.DXF);
  assert.ok(ptr, 'LibreDWG okuyamadı');
  const raw = normalizeLibredwg(lib.convert(ptr)); lib.dwg_free(ptr);
  const doc = new CadDocument();
  doc.load({ header: raw.header, layers: raw.tables.LAYER.entries, ltypes: raw.tables.LTYPE.entries,
    blocks: raw.tables.BLOCK_RECORD.entries.map((b) => ({ name: b.name, basePoint: b.basePoint, entities: b.entities || [], handle: b.handle })), entities: raw.entities,
    layouts: [] }, 'geri.dxf');
  return doc;
}

test('DXF 2004: tel verisi, tel no etiketi, kablo tanımı ve potansiyel tanımı geri okunur; ağ aynı kalır', () => {
  const doc = new CadDocument();
  for (const s of SCHEM_SYMBOLS) ensureSymbolBlock(doc, s.name);
  const H = host(doc, doc);
  doc.addEntities('ekle', [
    INS('VC_BOBIN', 50, 100, { DT: '-K1' }), LN(50, 105, 50, 140), LN(50, 95, 50, 60),
    INS('VC_KLEMENS', 50, 55, { DT: '-X1', BN: '1' }), LN(50, 50, 50, 20),
  ]);
  H.editor.sel = new Set([[...doc.items.entries()].find(([, it]) => it.e.type === 'LINE' && it.e.startPoint.y === 105)[0]]);
  addPotentialDef('L1', 'L');
  // teli tanım noktasının ucuna götür (tanım telin başında: 50,105)
  H.editor.sel = new Set([[...doc.items.entries()].find(([, it]) => it.e.type === 'LINE' && it.e.startPoint.y === 50)[0]]);
  assignCable({ spec: { dt: '-W1', type: 'NYY-J 3x1,5' } });
  setWireProps({ color: 'BN', cs: '1,5' });
  runWireNumbering({ scheme: 'sequential' });
  const before = buildSchemNet(doc);
  const back = reload(writeDxf2004(doc));
  const after = buildSchemNet(back);
  assert.equal(after.wires.length, before.wires.length);
  assert.deepEqual(after.wires.map((w) => w.data?.no).sort(), before.wires.map((w) => w.data?.no).sort());
  const w = after.wires.find((x) => x.data?.cable);
  assert.equal(w.data.color, 'BN'); assert.equal(w.data.cs, 1.5); assert.equal(w.data.core, 'BN');
  const cab = collectCables(back);
  assert.equal(cab.length, 1); assert.equal(cab[0].type, 'NYY-J 3x1,5');
  assert.equal(cab[0].uid, w.data.cable, 'kablo UID\'si DXF\'te korunur');
  assert.equal(after.potentials.find((p) => p.named)?.name, 'L1');
  const labels = [...back.items.values()].filter((it) => it.e._wno != null);
  assert.equal(labels.length, 3);
  assert.equal(getTag(cab[0].e, 'DT'), '-W1');
});
