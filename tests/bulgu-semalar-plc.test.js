// PLC bulguları (gpt-semalar): geri okuma, CSV gidiş-dönüşü, raflar arası uç adı, UCNUM, boş kanal ataması
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { setHost } from '../src/ext-api.js';
import { parseCsv } from '../src/xlsx.js';
import { getTag } from '../src/devtag.js';
import { projectModel, pinClashes, planPinNumbers } from '../src/devices.js';
import { generatePages, scanPages } from '../src/plc/pages.js';
import { diffSheet, readSheet, pageTextOps } from '../src/plc/reconcile.js';
import { plcRules } from './bulgu-semalar-yardimci.js';
import * as P from '../src/plc.js';
import { previewReconcile, applyReconcile } from '../src/ext/plcpages.js';

const kur = (kartlar = [{ kind: 'DI', channels: 4 }], istasyon = 1) => {
  let m = P.emptyModel();
  for (let i = 1; i <= istasyon; i++) { m = P.addStation(m, { name: `A${i}`, dt: `-A${i}` }); for (const k of kartlar) m = P.addCard(m, m.stations[i - 1].uid, k); }
  return m;
};
const host = (md) => setHost({ modelDoc: md, doc: md, renderer: { request() {} }, toast() {}, editor: { run() {} }, app: {}, project: () => ({ list: [] }) });
const ents = (md) => md.layouts.flatMap((L) => [...md.paperDoc(L).items.values()].map((i) => i.e));
const uclar = (md) => ents(md).filter((e) => e.name === 'VC_KLEMENS').map((e) => getTag(e, 'BN'));
const sutun = ['Adres', 'Sembol', 'Klemens', 'Kimlik'];

test('elle değiştirilmiş PLC sayfası geri okumadan sonra da korunur', () => {
  const md = new CadDocument(); md.vcPlc = kur(); generatePages(md); host(md);
  const pd = md.paperDoc(md.layouts[0]);
  pd.addEntities('elle', [{ type: 'LINE', layer: '0', colorIndex: 256, startPoint: { x: 50, y: 50, z: 0 }, endPoint: { x: 90, y: 50, z: 0 }, benim: 1 }]);
  assert.equal(scanPages(md)[0].reason, 'elle');
  const c = md.vcPlc.cards[0].uid;
  previewReconcile([sutun, ['%I0.0', 'POMPA', '', `${c}/0`]]); assert.equal(applyReconcile().texts, 1);
  assert.equal(scanPages(md)[0].reason, 'elle');
  const r = generatePages(md);
  assert.equal(r.removed.length, 0); assert.ok(ents(md).some((e) => e.benim), 'elle çizilen çizgi duruyor');
});

test('değiştirilmemiş sayfa geri okumadan sonra elle değişmiş sayılmaz', () => {
  const md = new CadDocument(); md.vcPlc = kur(); generatePages(md); host(md);
  previewReconcile([sutun, ['%I0.0', 'POMPA', '', `${md.vcPlc.cards[0].uid}/0`]]); applyReconcile();
  assert.equal(scanPages(md)[0].reason, '');
});

test('geri okuma kart ucunun numarasını ve başlıktaki adres aralığını da günceller; geri alınır', () => {
  const md = new CadDocument(); md.vcPlc = kur(); generatePages(md); host(md);
  const baslik = () => ents(md).filter((e) => e.type === 'TEXT' && /…%/.test(e.text)).map((e) => e.text);
  assert.deepEqual(uclar(md), ['0.0', '0.1', '0.2', '0.3']); assert.match(baslik()[0], /%I0\.0…%I0\.3/);
  previewReconcile([sutun, ['%I5.0', '', '77', `${md.vcPlc.cards[0].uid}/0`]]);
  const r = applyReconcile();
  assert.deepEqual(uclar(md), ['77', '0.1', '0.2', '0.3']); assert.match(baslik()[0], /%I5\.0…%I0\.3/);
  assert.deepEqual(r.stale, []); assert.equal(scanPages(md)[0].reason, '');
  assert.equal(pageTextOps(md, md.vcPlc).texts, 0);
  md.undo();
  assert.deepEqual(uclar(md), ['0.0', '0.1', '0.2', '0.3']); assert.match(baslik()[0], /%I0\.0…/);
});

test('PLC.SAYFAESKI: eski kart ucu adıyla bildirilir', () => {
  const md = new CadDocument(); md.vcPlc = kur(); generatePages(md);
  assert.deepEqual(plcRules(md), []);
  md.vcPlc = P.setPoint(md.vcPlc, { card: md.vcPlc.cards[0].uid, ch: 1 }, { terminal: '55' });
  assert.match(plcRules(md).join(), /"0\.1" → "55"/);
});

test('aynı istasyonun iki rafında kart uçları ayrı adlıdır; tek rafta ad değişmez', () => {
  const md = new CadDocument(); md.vcPlc = kur([{ kind: 'DI', channels: 4, rack: 0, slot: 0 }, { kind: 'DI', channels: 4, rack: 1, slot: 0 }]); generatePages(md);
  assert.deepEqual(uclar(md), ['0.0', '0.1', '0.2', '0.3', '1.0.0', '1.0.1', '1.0.2', '1.0.3']);
  assert.deepEqual(projectModel(md).devices.flatMap(pinClashes), []);
  const tek = new CadDocument(); tek.vcPlc = kur([{ kind: 'CPU', rack: 0, slot: 0 }, { kind: 'DI', channels: 2, rack: 1, slot: 0 }]); generatePages(tek);
  assert.deepEqual(uclar(tek), ['0.0', '0.1']);
});

test('UCNUM kart uçlarını numaralamaz', () => {
  const md = new CadDocument(); md.vcPlc = kur(); generatePages(md);
  assert.deepEqual(planPinNumbers(projectModel(md).devices, { mode: 'all' }), []);
});

test('kendi CSV çıktısı: aynı adresli iki istasyon karışmaz; istasyonsuz belirsiz adres yazılmaz, bildirilir', () => {
  let m = kur(undefined, 2);
  m = P.setPoint(m, { card: m.cards[0].uid, ch: 0 }, { symbol: 'PumpA' }); m = P.setPoint(m, { card: m.cards[1].uid, ch: 0 }, { symbol: 'PumpB' });
  const ad = (x) => P.assignmentRows(x).filter((r) => r.symbol).map((r) => `${r.station.name} ${r.address} ${r.symbol}`);
  assert.deepEqual(ad(m), ['A1 %I0.0 PumpA', 'A2 %I0.0 PumpB']);
  const csv = parseCsv(P.tagCsv(m, P.assignmentRows(m)));
  const r = P.importCsvRows(m, csv);
  assert.equal(r.updated, 2); assert.deepEqual(ad(r.model), ad(m));
  const d = diffSheet(m, readSheet(csv.map((x, i) => (i === 2 ? x.map((c) => (c === 'PumpB' ? 'PumpC' : c)) : x))));
  assert.deepEqual([d.matched, d.warnings], [2, []]); assert.equal(d.diffs.length, 1); assert.equal(d.diffs[0].card, m.cards[1].uid);
  const dar = [['Adres', 'Sembol'], ['%I0.0', 'X']], b = P.importCsvRows(m, dar);
  assert.equal(b.updated, 0); assert.deepEqual(b.ambiguous, ['%I0.0']); assert.deepEqual(ad(b.model), ad(m));
  const bd = diffSheet(m, readSheet(dar)); assert.equal(bd.diffs.length, 0); assert.equal(bd.warnings.length, 1);
  // silinmiş istasyonun satırı ötekine yazılmaz
  const tek = P.importCsvRows({ ...m, stations: [m.stations[0]], cards: [m.cards[0]], points: m.points.filter((p) => p.card === m.cards[0].uid) }, csv);
  assert.equal(tek.updated, 1); assert.deepEqual(tek.unknown, ['%I0.0']); assert.deepEqual(ad(tek.model), ['A1 %I0.0 PumpA']);
});

test('boş kanalların CSV gidiş-dönüşü nokta üretmez; yalnız varsayılan veri tipi taşıyan kanal atanabilir', () => {
  const m = kur(), r = P.importCsvRows(m, parseCsv(P.tagCsv(m, P.assignmentRows(m), { all: true })));
  assert.equal(r.model.points.length, 0);
  // eski sürümde böyle okunmuş model: kapasite ile atama aynı ölçüyü kullanır
  let eski = m; for (let ch = 0; ch < 4; ch++) eski = P.setPoint(eski, { card: m.cards[0].uid, ch }, { dataType: 'BOOL' });
  eski = P.setPoint(eski, { card: m.cards[0].uid, ch: 0 }, { terminal: '77' });
  assert.equal(P.capacity(eski)[m.stations[0].uid].DI.free, 4);
  const istek = [1, 2, 3, 4, 5].map((n) => ({ device: `-S${n}`, signals: [{ kind: 'DI', suffix: 'ON' }] })), a = P.autoAssign(eski, istek);
  assert.deepEqual([a.added.length, a.missing.length, a.model.points.length], [4, 1, 4]);
  assert.equal(a.model.points.find((p) => p.device === '-S1').terminal, '77', 'girilmiş klemens kaybolmaz');
  // yedek kanal ve ters yöne ayrılmış DIO kanalı atlanır
  let d = kur([{ kind: 'DIO', channels: 3 }]); const c = d.cards[0].uid;
  d = P.setPoint(d, { card: c, ch: 0 }, { spare: true }); d = P.setPoint(d, { card: c, ch: 1 }, { dir: 'Q' });
  const b = P.autoAssign(d, [{ device: '-S1', signals: [{ kind: 'DI', suffix: 'A' }, { kind: 'DO', suffix: 'B' }, { kind: 'DI', suffix: 'C' }] }]);
  assert.deepEqual(b.added.map((x) => x.ch), [2, 1]); assert.equal(b.missing.length, 1);
});
