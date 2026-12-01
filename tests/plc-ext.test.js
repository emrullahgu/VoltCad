// PLC eklentisi (src/ext/plc.js): kayıtlar, .vcad / DXF kalıcılığı (VOLTCAD_PLC XRECORD), genel bakış yerleştirme,
// atama adayları, I/O sayımından kart, dışa aktarma biçimleri ve rapor bölümü
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { LibreDwg, Dwg_File_Type } from '@mlightcad/libredwg-web';
import { normalizeLibredwg } from '../src/normalize.js';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { registry, setHost } from '../src/ext-api.js';
import { SCHEM_SYMBOLS, ensureSymbolBlock } from '../src/symbols.js';
import { setAttr } from '../src/devices.js';
import { listPacks } from '../src/rules.js';
import { readWorkbook, parseCsv } from '../src/xlsx.js';
import { plcFromLibredwg, plcRecordPairs, PLC_XRECORD } from '../src/plcdxf.js';
import { estimateIO } from '../src/plcsize.js';
import * as P from '../src/plc.js';
import '../src/ext/dxfcompat.js';
import { save, current, placeOverview, assignCandidates, requestOf, cardsFromEstimate, EXPORTS, reportSection } from '../src/ext/plc.js';

const lib = await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
function reload(txt) {
  const buf = Buffer.from(txt, 'latin1');
  const ptr = lib.dwg_read_data(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length), Dwg_File_Type.DXF);
  assert.ok(ptr, 'LibreDWG okuyamadı');
  const raw = normalizeLibredwg(lib.convert(ptr)); lib.dwg_free(ptr);
  const doc = new CadDocument();
  doc.load({ header: raw.header, layers: raw.tables.LAYER.entries, ltypes: raw.tables.LTYPE.entries,
    blocks: raw.tables.BLOCK_RECORD.entries.map((b) => ({ name: b.name, basePoint: b.basePoint, entities: b.entities || [], handle: b.handle })), entities: raw.entities,
    layouts: [], plc: plcFromLibredwg(raw.objects) }, 'geri.dxf');
  return doc;
}
const INS = (name, x, y, attrs = {}) => {
  const e = { type: 'INSERT', layer: 'E', colorIndex: 256, name, insertionPoint: { x, y, z: 0 }, xScale: 10, yScale: 10, zScale: 1, rotation: 0 };
  for (const [k, v] of Object.entries(attrs)) setAttr(e, k, v);
  return e;
};
function sample() {
  let m = P.emptyModel();
  m = P.addStation(m, { name: 'A1', loc: '+Ş1' });
  const s = m.stations[0].uid;
  m = P.addCard(m, s, { kind: 'CPU' });
  m = P.addCard(m, s, { kind: 'DI', channels: 16 });
  m = P.addCard(m, s, { kind: 'DO', channels: 8 });
  m = P.setPoint(m, { card: m.cards[1].uid, ch: 0 }, { symbol: 'M1_RUN', comment: 'Çalışıyor — ğüşiöç', device: '-M1' });
  return m;
}
const toasts = [];
function host(doc) {
  const H = { modelDoc: doc, doc, renderer: { request() {} }, toast: (t, e) => toasts.push([t, !!e]), editor: { sel: new Set(), run() {} }, app: {}, unitMm: () => 1 };
  setHost(H);
  return H;
}

test('komut, araç, menü, kural paketi ve kalıcılık kayıtları', () => {
  for (const c of ['PLC', 'PLCKART', 'PLCCARDS', 'PLCLISTE', 'PLCLIST', 'PLCATA', 'PLCASSIGN', 'PLCADRES', 'PLCADDR', 'PLCCIZ', 'PLCGENEL', 'PLCDRAW', 'PLCDISA', 'PLCEXPORT', 'IOSAYIM', 'IOCOUNT']) assert.ok(registry.commands[c], c);
  for (const a of ['plcMain', 'plcList', 'plcAssign', 'plcAddr', 'plcExport', 'ioCount']) assert.ok(registry.actions[a], a);
  assert.ok(registry.tools.plcdraw);
  assert.ok(listPacks().some((p) => p.id === 'plc'));
  assert.ok(registry.menu.some((x) => x.kbd === 'PLCLISTE'));
  const nh = registry.nativeHooks.find((k) => k.key === 'plc');
  const doc = new CadDocument();
  assert.equal(nh.save(doc), undefined, 'model yoksa yazılmaz');
  doc.vcPlc = sample();
  const saved = JSON.parse(JSON.stringify(nh.save(doc)));
  const d2 = new CadDocument();
  nh.load(d2, saved);
  assert.equal(d2.vcPlc.points[0].symbol, 'M1_RUN');
  nh.load(d2, undefined);
  assert.equal(d2.vcPlc, undefined);
  // .vcad gidiş-dönüşü (toNative / loadNative)
  const nat = JSON.parse(JSON.stringify(doc.toNative()));
  const back = new CadDocument();
  back.loadNative(nat, 'x.vcad');
  assert.deepEqual(back.vcPlc, P.normalizeModel(doc.vcPlc));
});

test('DXF 2004: VOLTCAD_PLC XRECORD yazılır ve geri okunur (Türkçe karakterler ASCII kaçışla)', () => {
  const doc = new CadDocument();
  doc.addEntities('ekle', [{ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 10, y: 0, z: 0 } }]);
  doc.vcPlc = sample();
  for (let i = 0; i < 40; i++) doc.vcPlc = P.setPoint(doc.vcPlc, { card: doc.vcPlc.cards[1].uid, ch: i % 16 }, { symbol: `S${i}`, comment: 'uzun açıklama '.repeat(3) });
  const txt = writeDxf2004(doc);
  assert.ok(txt.includes(PLC_XRECORD));
  assert.ok(!/[^\x00-\x7f]/.test(txt.slice(txt.indexOf('AcDbXrecord'))), 'XRECORD ASCII');
  const back = reload(txt);
  assert.deepEqual(back.vcPlc, P.normalizeModel(doc.vcPlc));
  // model yoksa kayıt yazılmaz; önceki çizimin modeli yüklemede silinir
  assert.equal(plcRecordPairs(P.emptyModel()), null);
  const empty = new CadDocument();
  const t2 = writeDxf2004(empty);
  assert.ok(!t2.includes(PLC_XRECORD));
  const re = reload(t2);
  assert.equal(re.vcPlc, undefined);
});

test('kaydet: tek geri alma adımı; genel bakış tek adımda yerleşir', () => {
  const doc = new CadDocument();
  host(doc);
  assert.equal(save(sample(), 'PLC: deneme', 'PLCKART'), true);
  assert.equal(current().cards.length, 3);
  const n0 = doc.items.size;
  const r = placeOverview(doc, current(), [0, 0]);
  assert.ok(r.ids.length > 20);
  assert.equal(doc.items.size, n0 + r.ids.length);
  assert.ok(doc.layers.has(P.OVERVIEW_LAYER));
  assert.equal(doc.undoStack[doc.undoStack.length - 1].hooks.journal.cmd, 'PLCCIZ');
  doc.undo();
  assert.equal(doc.items.size, n0);
  doc.undo();
  assert.equal(doc.vcPlc, undefined);
});

test('atama adayları: seçim, tipik eşleme, işlev UID yönü', () => {
  const doc = new CadDocument();
  for (const s of SCHEM_SYMBOLS) ensureSymbolBlock(doc, s.name);
  const ids = doc.addEntities('ekle', [INS('VC_BOBIN', 10, 10, { DT: '-K1' }), INS('VC_MOTOR_SEMA', 100, 10, { DT: '-M1' }), INS('VC_PRIZ_TOPRAKLI', 200, 10, { DT: '-X1' })]);
  const all = assignCandidates(doc);
  assert.deepEqual(all.map((c) => c.device).sort(), ['-K1', '-M1'], 'seçimsizken yalnız tipiği olanlar');
  const sel = assignCandidates(doc, { doc, ids: new Set([ids[0], ids[2]]) });
  assert.deepEqual(sel.map((c) => c.device).sort(), ['-K1', '-X1']);
  const k1 = sel.find((c) => c.device === '-K1');
  assert.equal(k1.typical.id, 'contactor');
  const rq = requestOf(k1, k1.typical);
  assert.equal(rq.signals.find((s) => s.kind === 'DO').fnUid, k1.fnUid, 'bobin çıkış sinyaline bağlanır');
  assert.ok(k1.fnUid);
  assert.equal(rq.signals.find((s) => s.kind === 'DI').fnUid, '');
  let m = sample();
  const r = P.autoAssign(m, [rq]);
  assert.equal(r.added.length, 2);
  const kmt = r.model.points.find((p) => p.symbol === 'K1_KMT');
  assert.equal(kmt.fnUid, k1.fnUid);
});

test('I/O sayımından kartlar, dışa aktarma biçimleri ve rapor bölümü', () => {
  const est = estimateIO([{ id: 'motor-dol', qty: 10 }, { id: 'vfd', qty: 1 }], { spare: 20 });
  const m = cardsFromEstimate(sample(), est, 'A9');
  const s9 = m.stations.find((s) => s.name === 'A9');
  const cards = m.cards.filter((c) => c.station === s9.uid);
  assert.deepEqual(cards.map((c) => c.kind), ['PS', 'CPU', 'DI', 'DI', 'DO', 'AI', 'AO'], 'DI 23·1,2 → 28 → 2 kart; DO 12·1,2 → 15 → 1 kart');
  assert.equal(P.allocate(m).conflicts.length, 0);
  const rows = P.assignmentRows(m);
  for (const [k, X] of Object.entries(EXPORTS)) {
    const out = X.make(m, rows, { project: 'Deneme' });
    assert.ok(out && out.length > 50, k);
  }
  const wb = readWorkbook(EXPORTS.xlsx.make(m, rows, {}));
  assert.deepEqual(wb.sheets.map((s) => s.name), ['Atama listesi', 'Kartlar']);
  assert.equal(wb.sheets[0].rows[1][0], 'M1_RUN');
  assert.equal(wb.sheets[1].rows.length, 1 + m.cards.length);
  assert.equal(parseCsv(EXPORTS.csv.make(m, rows, { all: true })).length, 1 + 16 + 8 + 2 * 16 + 16 + 8 + 4);
  // rapor bölümü (sahte PdfDoc)
  const calls = [];
  const D = { heading: (t) => calls.push(['h', t]), para: (t) => calls.push(['p', t]), table: (c, r) => calls.push(['t', r.length]), kv: () => {} };
  reportSection(D, { model: m, issues: [] });
  assert.equal(calls[0][1], 'PLC G/Ç özeti');
  assert.ok(calls.some((c) => c[0] === 't' && c[1] === 7));
  assert.ok(calls.some((c) => c[0] === 'p' && /DI: 0\/32 kullanılıyor/.test(c[1])));
  const none = [];
  reportSection({ heading: () => none.push(1) }, { model: P.emptyModel() });
  assert.equal(none.length, 0);
});
