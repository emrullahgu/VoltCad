// PLC kart sayfaları (Dalga 3C plcpages) inceleme düzeltmeleri:
//   1. kilit açma (setPageLock false) sayfayı "elle" bırakmaz — özet çerçeve işareti değiştikten sonra alınır
//   2. DXF gidiş-dönüşünde sayfa ↔ kart eşlemesi donatıdaki _plccard (XDATA "plccard") ile korunur: kapsamlı yeniden
//      üretim sayfaları yinelemez, PLCGERIOKU sayfa metinlerini günceller
//   3. atama listesindeki "Sinyal" sütunu PLCGERIOKU'da okunur (fark / uyarı)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { LibreDwg, Dwg_File_Type } from '@mlightcad/libredwg-web';
import { normalizeLibredwg } from '../src/normalize.js';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { refdesFromLibredwg } from '../src/refdesdxf.js';
import { setHost } from '../src/ext-api.js';
import { readWorkbook, writeXlsx } from '../src/xlsx.js';
import * as P from '../src/plc.js';
import { generatePages, scanPages, setPageLock } from '../src/plc/pages.js';
import { readSheet, diffSheet, diffOps, applyPlcOps } from '../src/plc/reconcile.js';
import { listXlsx } from '../src/ext/plc.js';
import * as X from '../src/ext/plcpages.js';
import '../src/ext/dxfcompat.js';
import '../src/ext/refdes.js';
import '../src/ext/vcad2.js';

const lib = await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
function reload(txt) {
  const buf = Buffer.from(txt, 'latin1');
  const ptr = lib.dwg_read_data(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length), Dwg_File_Type.DXF);
  assert.ok(ptr, 'LibreDWG okuyamadı');
  const raw = normalizeLibredwg(lib.convert(ptr)); lib.dwg_free(ptr);
  const doc = new CadDocument();
  doc.load({ header: raw.header, layers: raw.tables.LAYER.entries, ltypes: raw.tables.LTYPE.entries,
    blocks: raw.tables.BLOCK_RECORD.entries.map((b) => ({ name: b.name, basePoint: b.basePoint, entities: b.entities || [], handle: b.handle })), entities: raw.entities,
    layouts: (raw.objects?.LAYOUT || []).map((l) => ({ name: l.layoutName, br: l.paperSpaceTableId, tab: l.tabOrder, min: l.minLimit, max: l.maxLimit })),
    refdes: refdesFromLibredwg(raw.objects) }, 'geri.dxf');
  return doc;
}
/** DI32 + AI8 (A1 istasyonu); birkaç nokta dolu */
function sample() {
  let m = P.emptyModel();
  m = P.addStation(m, { name: 'A1', dt: '-A1' });
  const s = m.stations[0].uid;
  m = P.addCard(m, s, { kind: 'DI', channels: 32, dt: '-K10' });
  m = P.addCard(m, s, { kind: 'AI', channels: 8 });
  const [di, ai] = m.cards;
  m = P.setPoint(m, { card: di.uid, ch: 0 }, { symbol: 'M1_CALIS', comment: 'Pompa 1 çalışıyor' });
  m = P.setPoint(m, { card: di.uid, ch: 5 }, { symbol: 'M1_TERMIK' });
  m = P.setPoint(m, { card: ai.uid, ch: 0 }, { symbol: 'PT1_BASINC', sigType: '4-20mA' });
  return m;
}
const host = (md) => { const H = { modelDoc: md, doc: md, renderer: { request() {} }, toast() {}, editor: { run() {} }, app: {}, project: () => ({ list: [] }) }; setHost(H); return H; };
const fixedPid = () => { let i = 0; return () => `ppf${++i}`; };

test('kilit açma: sayfa "elle" kalmaz; sonraki PLCSAYFA kartı yeniden üretir', () => {
  const md = new CadDocument();
  md.vcPlc = sample();
  generatePages(md, {}, { pid: fixedPid() });
  const L0 = md.layouts[0];
  assert.equal(scanPages(md)[0].reason, '');
  assert.equal(setPageLock(md, L0, true), true);
  assert.equal(scanPages(md)[0].reason, 'kilit');
  assert.equal(setPageLock(md, L0, false), true);
  const g = scanPages(md).find((p) => p.L === L0);
  assert.equal(g.reason, '', 'kilidi açılan sayfa elle değiştirilmiş sayılmaz');
  assert.equal(g.rec.hash, g.hash);
  const r = generatePages(md, {}, { pid: fixedPid() });
  assert.equal(r.kept.length, 0, 'hiçbir sayfa korunmadı');
  assert.ok(!r.warnings.some((w) => /korundu/.test(w)), r.warnings.join('; '));
  assert.equal(r.pages.length, 3);
});

test('DXF gidiş-dönüşü: kart eşlemesi korunur; kapsamlı yeniden üretim yinelemez; PLCGERIOKU sayfa metnini günceller', () => {
  const m = sample();
  const md = new CadDocument();
  md.vcPlc = m;
  generatePages(md, {}, { pid: fixedPid() });
  assert.deepEqual(md.layouts.map((L) => L.name), ['PLC-1', 'PLC-2', 'PLC-3']);
  const back = reload(writeDxf2004(md));
  back.vcPlc = m;
  assert.equal(back.vcPlcPages, undefined, 'DXF yüklemesi kayıt taşımaz');
  const [di, ai] = m.cards;
  const sc = scanPages(back);
  assert.equal(sc.length, 3);
  assert.deepEqual(sc.map((p) => p.card), [di.uid, di.uid, ai.uid], 'kart donatı işaretinden türetildi');
  assert.deepEqual(sc.map((p) => [p.from, p.to]), [[0, 15], [16, 31], [0, 7]]);
  // (b) reconcile: sayfa metni güncellenir
  const H = host(back);
  const pre = X.previewReconcile('Sembol;Adres\r\nYENI;%I0.0\r\n', H);
  assert.equal(pre.diffs.length, 1);
  assert.equal(pre.pages.texts, 1, 'kartı türetilen sayfanın metni güncellenir');
  // (a) yalnız DI kartı yenilenir: eski DI sayfaları kalkar, AI sayfası kalır, kopya yok
  const r = generatePages(back, { cards: [di.uid] }, { pid: fixedPid() });
  assert.equal(r.pages.length, 2);
  assert.equal(r.removed.length, 2);
  assert.equal(r.kept.length, 1);
  assert.equal(back.layouts.length, 3, 'sayfalar yinelenmedi');
  const after = scanPages(back);
  assert.equal(after.filter((p) => p.card === di.uid).length, 2);
  assert.equal(after.filter((p) => p.card === ai.uid).length, 1);
});

test('PLCGERIOKU: "Sinyal" sütunu okunur (fark; geçersiz değer uyarı; karta eşit değer kartı izler)', () => {
  const m = sample();
  const ai = m.cards[1];
  const wb = readWorkbook(listXlsx(m, P.assignmentRows(m), { all: true }));
  const rows = wb.sheets[0].rows;
  const head = rows[0];
  const iSym = head.indexOf('Sembol'), iSig = head.indexOf('Sinyal');
  assert.ok(iSig >= 0, 'listede Sinyal sütunu var');
  const pt = rows.find((r) => r[iSym] === 'PT1_BASINC');
  assert.equal(String(pt[iSig]), '4-20mA');
  pt[iSig] = '0-10V';
  const d = diffSheet(m, readSheet(writeXlsx(wb.sheets.map((s) => ({ name: s.name, rows: s.rows })))));
  assert.equal(d.diffs.length, 1);
  assert.deepEqual(d.diffs[0].fields, { sigType: ['4-20mA', '0-10V'] });
  const res = applyPlcOps(m, diffOps(d.diffs));
  assert.ok(res.ok);
  assert.equal(res.model.points.find((p) => p.symbol === 'PT1_BASINC').sigType, '0-10V');
  // geçersiz değer: fark yok, uyarı var
  pt[iSig] = '5-25mA';
  const d2 = diffSheet(m, readSheet(writeXlsx(wb.sheets.map((s) => ({ name: s.name, rows: s.rows })))));
  assert.equal(d2.diffs.length, 0);
  assert.ok(d2.warnings.some((w) => /sinyal türü/.test(w)), d2.warnings.join('; '));
  // kartın türüne eşit değer → nokta kartı izler (boş); büyük/küçük harf duyarsız
  const csv = `Kimlik;Sinyal\r\n${m.points.find((p) => p.symbol === 'PT1_BASINC').uid};${ai.sigType.toUpperCase()}\r\n`;
  const d3 = diffSheet(m, readSheet(csv));
  assert.equal(ai.sigType, '4-20mA');
  assert.equal(d3.diffs.length, 0, 'etkin değer aynı');
  const m2 = applyPlcOps(m, [{ op: 'mod', uid: m.points.find((p) => p.symbol === 'PT1_BASINC').uid, patch: { sigType: 'PT100' } }]).model;
  const d4 = diffSheet(m2, readSheet(csv));
  assert.deepEqual(d4.diffs[0].fields, { sigType: ['PT100', ''] });
  // değiştirilmemiş tablo: fark yok
  const same = readWorkbook(listXlsx(m, P.assignmentRows(m), { all: true }));
  assert.equal(diffSheet(m, readSheet(writeXlsx(same.sheets.map((s) => ({ name: s.name, rows: s.rows }))))).diffs.length, 0);
});
