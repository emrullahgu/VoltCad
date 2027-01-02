// PLC kart / kanal sayfaları, tablodan geri okuma (reconcile), alarm listesi ve SCADA mimik SVG'si (Dalga 3C plcpages):
// src/plc/pages.js, src/plc/reconcile.js, src/plc/alarms.js, src/plc/mimic.js, src/ext/plcpages.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { registry, setHost } from '../src/ext-api.js';
import { readWorkbook, writeXlsx, parseCsv } from '../src/xlsx.js';
import { parseVmac, serializeVmac } from '../src/macros.js';
import { sheetMeta } from '../src/projstruct.js';
import { getTag, DT_TAG } from '../src/devtag.js';
import * as P from '../src/plc.js';
import {
  builtinMacros, splitPages, planPages, applyPages, generatePages, scanPages, pageChannels, setPageLock, normalizeSettings, normalizeState,
  parseMarker, channelValues, cardDt, cut,
} from '../src/plc/pages.js';
import { readSheet, diffSheet, diffOps, applyPlcOps, pageTextOps, rowId, channelId, parseChannelId, describeSummary } from '../src/plc/reconcile.js';
import { buildAlarms, normalizeRules, defaultRules, matchRule, alarmXlsx, alarmCsv, prioritySummary, fold, NE43 } from '../src/plc/alarms.js';
import { mimicSvg, svgWellFormed, deviceKind, mimicTags } from '../src/plc/mimic.js';
import { listXlsx } from '../src/ext/plc.js';
import * as X from '../src/ext/plcpages.js';
import '../src/ext/refdes.js';

/** Kabul örneği: A1 istasyonunda 32 kanallı DI kartı + DO16 + AI8; birkaç nokta dolu */
function sample() {
  let m = P.emptyModel();
  m = P.addStation(m, { name: 'A1', dt: '-A1' });
  const s = m.stations[0].uid;
  m = P.addCard(m, s, { kind: 'PS' });
  m = P.addCard(m, s, { kind: 'CPU' });
  m = P.addCard(m, s, { kind: 'DI', channels: 32, dt: '-K10' });
  m = P.addCard(m, s, { kind: 'DO', channels: 16 });
  m = P.addCard(m, s, { kind: 'AI', channels: 8 });
  const [, , di, dout, ai] = m.cards;
  const set = (c, ch, p) => { m = P.setPoint(m, { card: c.uid, ch }, p); };
  set(di, 0, { symbol: 'M1_CALIS', comment: 'Pompa 1 çalışıyor', device: '=AYD+TP1-M1' });
  set(di, 1, { symbol: 'M1_TERMIK', comment: 'Pompa 1 termik arıza', device: '=AYD+TP1-M1' });
  set(di, 2, { symbol: 'LS1_SEVIYE', comment: 'Depo seviye yüksek', device: '=AYD+TP1-B1' });
  set(di, 20, { spare: true });
  set(di, 31, { symbol: 'ACIL_STOP', comment: 'Acil durdurma', device: '=AYD+TP1-S0' });
  set(dout, 0, { symbol: 'M1_KOMUT', comment: 'Pompa 1 çalıştır', device: '=AYD+TP1-M1' });
  set(dout, 1, { symbol: 'M2_KOMUT', comment: 'Pompa 2 çalıştır', device: '=AYD+TP1-M2' });
  set(ai, 0, { symbol: 'PT1_BASINC', comment: 'Hat basıncı', device: '=AYD+TP1-B2', sigType: '4-20mA' });
  set(ai, 1, { symbol: 'TT1_SICAKLIK', comment: 'Yağ sıcaklığı', device: '=AYD+TP1-B3', sigType: 'PT100' });
  return m;
}
const ents = (pd) => [...pd.items.values()].map((it) => it.e);
const host = (md) => { const H = { modelDoc: md, doc: md, renderer: { request() {} }, toast() {}, editor: { run() {} }, app: {}, project: () => ({ list: [] }) }; setHost(H); return H; };
const fixedPid = () => { let i = 0; return () => `ppt${++i}`; };

// ---------------------------------------------------------------- makrolar

test('yerleşik kanal makroları: .vmac geçerli, gidiş-dönüş, yedek koşulu', () => {
  const M = builtinMacros();
  assert.deepEqual(Object.keys(M), ['DI', 'DO', 'AI', 'AO']);
  for (const m of Object.values(M)) {
    const back = parseVmac(serializeVmac(m));
    assert.equal(back.name, m.name);
    assert.equal(back.entities.length, m.entities.length);
    assert.ok(m.params.some((p) => p.key === 'SEMBOL') && m.params.some((p) => p.key === 'ADRES'));
    assert.ok(m.entities.some((it) => it.when), 'yedek koşullu nesneler');
  }
  assert.ok(M.DI.entities.some((it) => it.e.name === 'VC_KONTAK_NO'));
  assert.ok(M.DO.entities.some((it) => it.e.name === 'VC_BOBIN'));
  assert.equal(cut('ABCDEFGHIJ', 5), 'ABCD…');
  assert.deepEqual(normalizeSettings({ perPage: 100, prefix: 'P/L?C-' }), { perPage: 32, prefix: 'PLC-', startPage: 1, desc: 'PLC kart / kanal şeması', macros: {} });
  assert.deepEqual(parseMarker('pp1:12'), { pid: 'pp1', locked: false, ch: 12 });
  assert.deepEqual(parseMarker('pp1!'), { pid: 'pp1', locked: true, ch: null });
  assert.equal(parseMarker('a b'), null);
});

// ---------------------------------------------------------------- kabul: 32 kanallı kart → 2 sayfa

test('kabul: 32 kanallı kart 2 sayfa, sayfadaki kanal adresleri atama listesiyle aynı', () => {
  const m = sample();
  const di = m.cards[2];
  const parts = splitPages(m, { cards: [di.uid] });
  assert.equal(parts.length, 2);
  assert.deepEqual(parts.map((p) => [p.from, p.to]), [[0, 15], [16, 31]]);
  const md = new CadDocument();
  md.vcPlc = m;
  const res = generatePages(md, {}, { pid: fixedPid() });
  // DI32 → 2, DO16 → 1, AI8 → 1
  assert.equal(res.pages.length, 4);
  assert.deepEqual(res.pages.map((p) => p.name), ['PLC-1', 'PLC-2', 'PLC-3', 'PLC-4']);
  assert.equal(md.layouts.length, 4);
  const rows = P.assignmentRows(m).filter((r) => r.card.uid === di.uid);
  const onPages = pageChannels(md).filter((p) => p.card === di.uid);
  assert.equal(onPages.length, 2);
  const addrs = onPages.flatMap((p) => p.channels.map((c) => c.address));
  assert.deepEqual(addrs, rows.map((r) => r.address), 'kanal adresleri atama listesiyle aynı');
  assert.equal(addrs[0], '%I0.0'); assert.equal(addrs[31], '%I3.7');
  assert.equal(onPages[0].channels[0].symbol, 'M1_CALIS');
  assert.equal(onPages[1].channels[15].symbol, 'ACIL_STOP');
  // yedek kanalda saha sembolü yok, YEDEK yazısı var
  const pd2 = md.paperDoc(md.layouts[1]);
  const ch20 = ents(pd2).filter((e) => parseMarker(e._plcpg)?.ch === 20);
  assert.ok(ch20.some((e) => e.type === 'TEXT' && e.text === 'YEDEK'));
  assert.ok(!ch20.some((e) => e.type === 'INSERT' && e.name === 'VC_KONTAK_NO'));
  // kart ucu: kart DT'si ve kanal no
  const term = ents(md.paperDoc(md.layouts[0])).find((e) => e.type === 'INSERT' && e.name === 'VC_KLEMENS' && parseMarker(e._plcpg)?.ch === 3);
  assert.equal(getTag(term, DT_TAG), '-K10');
  assert.equal(cardDt(m, m.cards[3]), '-A1', 'kart DT\'si yoksa istasyon DT\'si');
  assert.equal(channelValues(m, P.assignmentRows(m).find((r) => r.card === m.cards[3] && r.ch === 4)).UC, '3.4', 'istasyon DT\'sinde uç = yuva.kanal');
  // sayfa kaydı: ızgara sütunu = sayfadaki kanal sayısı
  const meta = sheetMeta(md.vcRefdes, 'PLC-1', 0);
  assert.equal(meta.grid.cols, 16);
  assert.equal(md.vcPlcPages.pages.length, 4);
  assert.ok(md.blocks.has('VC_KLEMENS') && md.blocks.has('VC_BOBIN'));
  // tek geri alma adımı
  md.undo();
  assert.equal(md.layouts.length, 0);
  assert.equal(md.vcPlcPages, undefined);
  md.redo();
  assert.equal(md.layouts.length, 4);
});

test('sayfa başına kanal, DIO kartı yönleri, yeniden üretim, elle değişen ve kilitli sayfa', () => {
  let m = sample();
  m = P.addCard(m, m.stations[0].uid, { kind: 'DIO', channels: 8 });
  const dio = m.cards[m.cards.length - 1];
  m = P.setPoint(m, { card: dio.uid, ch: 0 }, { symbol: 'V1_AC', dir: 'Q', device: '=AYD+TP1-Y1' });
  m = P.setPoint(m, { card: dio.uid, ch: 1 }, { symbol: 'V1_ACIK', device: '=AYD+TP1-Y1' });
  const md = new CadDocument();
  md.vcPlc = m;
  const r1 = generatePages(md, { settings: { perPage: 8, prefix: 'IO-', startPage: 10 } });
  assert.equal(r1.pages.length, 4 + 2 + 1 + 1, 'DI32/8 + DO16/8 + AI8 + DIO8');
  assert.equal(r1.pages[0].name, 'IO-10');
  const dioPage = md.layouts.find((L) => md.vcPlcPages.pages.find((p) => p.name === L.name)?.card === dio.uid);
  const dEnts = ents(md.paperDoc(dioPage));
  assert.ok(dEnts.some((e) => parseMarker(e._plcpg)?.ch === 0 && e.name === 'VC_BOBIN'), 'Q yönlü DIO kanalı çıkış makrosu');
  assert.ok(dEnts.some((e) => parseMarker(e._plcpg)?.ch === 1 && e.name === 'VC_KONTAK_NO'), 'I yönlü DIO kanalı giriş makrosu');
  // yeniden üretim: sayfa sayısı aynı, eski sayfalar yenilenir
  const r2 = generatePages(md, {});
  assert.equal(r2.removed.length, 8);
  assert.equal(md.layouts.length, 8);
  assert.equal(normalizeState(md.vcPlcPages).settings.perPage, 8, 'ayarlar kalıcı');
  // elle değiştirilen sayfa korunur; o kartın sayfaları yeniden üretilmez
  const L0 = md.layouts[0];
  md.paperDoc(L0).addEntities('elle', [{ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 5, y: 5, z: 0 } }]);
  assert.equal(scanPages(md).find((p) => p.L === L0).reason, 'elle');
  const r3 = generatePages(md, {});
  assert.ok(r3.kept.includes(L0.name));
  assert.equal(r3.kept.length, 4, 'aynı kartın 4 sayfası korundu');
  assert.ok(r3.warnings.some((w) => /elle değiştirilmiş/.test(w)));
  assert.equal(md.layouts.length, 8);
  // force: elle değişen sayfa da yenilenir
  const r4 = generatePages(md, { force: true });
  assert.equal(r4.kept.length, 0);
  // kilit: kilitli sayfa force ile de korunur
  const L1 = md.layouts[0];
  assert.ok(setPageLock(md, L1, true));
  assert.equal(scanPages(md).find((p) => p.L === L1).reason, 'kilit');
  const r5 = generatePages(md, { force: true });
  assert.ok(r5.kept.includes(L1.name));
  md.undo(); // r5
  md.paperDoc(L1).undo(); // kilit (sayfanın kendi belgesinde)
  assert.equal(scanPages(md).find((p) => p.L === L1).reason, '', 'kilit geri alındı');
  // kapsam: yalnız seçilen kart yenilenir
  const r6 = generatePages(md, { cards: [m.cards[4].uid] });
  assert.equal(r6.pages.length, 1);
  assert.equal(r6.kept.length, 7);
  assert.throws(() => planPages(new CadDocument(), {}), /PLC modeli boş/);
});

// ---------------------------------------------------------------- kabul: reconcile

function editedWorkbook(m, edit) {
  const rows = P.assignmentRows(m);
  const wb = readWorkbook(listXlsx(m, rows, { all: true }));
  const sheet = wb.sheets[0];
  edit(sheet.rows);
  return writeXlsx(wb.sheets.map((s) => ({ name: s.name, rows: s.rows })));
}

test('kabul: tabloda değiştirilen 3 tag reconcile\'da 3 fark; dryRun modeli değiştirmez; uygulama tek adım', () => {
  const m = sample();
  const md = new CadDocument();
  md.vcPlc = m;
  const H = host(md);
  X.runPages({}, H);
  const head = readWorkbook(listXlsx(m, P.assignmentRows(m), { all: true })).sheets[0].rows[0];
  assert.equal(head[head.length - 1], 'Kimlik');
  const iSym = head.indexOf('Sembol');
  const bytes = editedWorkbook(m, (rows) => {
    const find = (s) => rows.find((r) => r[iSym] === s);
    find('M1_CALIS')[iSym] = 'P1_CALISIYOR';
    find('ACIL_STOP')[iSym] = 'ACIL_DURDURMA';
    find('PT1_BASINC')[iSym] = 'PT1_HAT_BASINC';
  });
  const pre = X.previewReconcile(bytes, H);
  assert.equal(pre.diffs.length, 3, '3 fark');
  assert.equal(pre.byAddress, 0, 'hepsi UID ile eşlendi');
  assert.deepEqual(pre.diffs.map((d) => d.fields.symbol[1]).sort(), ['ACIL_DURDURMA', 'P1_CALISIYOR', 'PT1_HAT_BASINC']);
  assert.ok(pre.diffs.every((d) => d.kind === 'mod' && Object.keys(d.fields).length === 1));
  assert.equal(pre.dry.summary.modified, 3);
  assert.equal(pre.dry.model, undefined, 'dryRun model döndürmez');
  assert.equal(md.vcPlc.points.find((p) => p.symbol === 'M1_CALIS') != null, true, 'dryRun belgeyi değiştirmedi');
  // üretilmiş sayfa metinleri: applyOps dryRun ile doğrulanan belge işlemleri
  assert.equal(pre.pages.texts, 3);
  assert.ok(pre.pages.docs.every((d) => d.dry.ok && d.dry.dryRun && d.dry.summary.modified.length === d.ops.length));
  const r = X.applyReconcile(pre, H);
  assert.ok(r.changed);
  assert.equal(r.texts, 3);
  const syms = () => md.vcPlc.points.map((p) => p.symbol);
  assert.ok(syms().includes('P1_CALISIYOR') && !syms().includes('M1_CALIS'));
  assert.ok(pageChannels(md).flatMap((p) => p.channels).some((c) => c.symbol === 'ACIL_DURDURMA'), 'sayfa metni güncellendi');
  assert.ok(scanPages(md).every((p) => !p.locked), 'güncellenen sayfa elle değişmiş sayılmaz');
  md.undo();
  assert.ok(syms().includes('M1_CALIS'), 'geri al: model');
  assert.ok(pageChannels(md).flatMap((p) => p.channels).some((c) => c.symbol === 'ACIL_STOP'), 'geri al: sayfa metni');
  md.redo();
  assert.ok(syms().includes('ACIL_DURDURMA'));
});

test('reconcile: yeni kanal, boşaltma, adres / veri tipi / yedek, adresle eşleme, bilinmeyen kimlik, atomik işlemler', () => {
  const m = sample();
  const di = m.cards[2];
  const rows = P.assignmentRows(m);
  const r5 = rows.find((r) => r.card === di && r.ch === 5);
  assert.equal(rowId(r5), channelId(di.uid, 5));
  assert.deepEqual(parseChannelId(rowId(r5)), { card: di.uid, ch: 5 });
  const head = ['Sembol', 'Adres', 'Veri tipi', 'Açıklama', 'Cihaz (DT)', 'Yedek', 'Kimlik'];
  const pt = (sym) => rows.find((r) => r.symbol === sym);
  const tbl = [head,
    ['NEW_TAG', r5.address, 'BOOL', 'Yeni giriş', '', '', rowId(r5)], // boş kanala yeni nokta
    ['', pt('LS1_SEVIYE').address, 'BOOL', '', '', '', rowId(pt('LS1_SEVIYE'))], // boşaltma → del
    ['M1_TERMIK', '%I9.0', 'BOOL', 'Pompa 1 termik arıza', '=AYD+TP1-M1', 'evet', rowId(pt('M1_TERMIK'))], // elle adres + yedek
    ['PT1_BASINC', pt('PT1_BASINC').address, 'REAL', 'Hat basıncı', '=AYD+TP1-B2', '', rowId(pt('PT1_BASINC'))], // veri tipi
    ['X', '%I0.0', '', '', '', '', 'pzzzzzzzzzzzzzzzzzzzzzzzz'], // bilinmeyen UID
    ['ACIL_STOP', 'bozuk', 'BOOL', 'Acil durdurma', '=AYD+TP1-S0', '', rowId(pt('ACIL_STOP'))], // geçersiz adres → atlanır
  ];
  const t = readSheet(tbl);
  const d = diffSheet(m, t);
  const by = (k) => d.diffs.find((x) => x.kind === k);
  assert.equal(d.diffs.length, 4);
  assert.equal(by('add').fields.symbol[1], 'NEW_TAG');
  assert.equal(by('del').uid, pt('LS1_SEVIYE').point.uid);
  const term = d.diffs.find((x) => x.uid === pt('M1_TERMIK').point.uid);
  assert.deepEqual(term.fields.addr, ['', '%I9.0']);
  assert.deepEqual(term.fields.spare, [false, true]);
  assert.deepEqual(d.diffs.find((x) => x.uid === pt('PT1_BASINC').point.uid).fields.dataType, ['', 'REAL']);
  assert.equal(d.unknown.length, 1);
  assert.ok(d.warnings.some((w) => /geçerli bir doğrudan adres değil/.test(w)));
  const ops = diffOps(d.diffs);
  const res = applyPlcOps(m, ops);
  assert.ok(res.ok);
  assert.deepEqual([res.summary.added, res.summary.modified, res.summary.deleted], [1, 2, 1]);
  assert.match(describeSummary(res.summary), /2 değişen .* 1 yeni · 1 boşaltılan kanal/);
  const nm = res.model;
  assert.ok(nm.points.some((p) => p.symbol === 'NEW_TAG' && p.card === di.uid && p.ch === 5));
  assert.ok(!nm.points.some((p) => p.symbol === 'LS1_SEVIYE'));
  assert.equal(nm.points.find((p) => p.symbol === 'M1_TERMIK').addr, '%I9.0');
  // ters işlemler özgün modeli geri getirir
  const back = applyPlcOps(nm, res.inverse);
  assert.ok(back.ok);
  const key = (mm) => JSON.stringify(mm.points.map(({ uid, ...p }) => p).sort((a, b) => (a.card + a.ch).localeCompare(b.card + b.ch)));
  assert.equal(key(back.model), key(m));
  // atomik: tek hatalı işlem → hiçbir şey
  const bad = applyPlcOps(m, [{ op: 'mod', uid: pt('M1_CALIS').point.uid, patch: { symbol: 'OK' } }, { op: 'add', card: di.uid, ch: 0, patch: { symbol: 'Y' } }]);
  assert.equal(bad.ok, false);
  assert.match(bad.errors[0].message, /Kanal dolu/);
  assert.equal(applyPlcOps(m, [{ op: 'mod', uid: 'yok', patch: {} }]).ok, false);
  assert.equal(applyPlcOps(m, [{ op: 'mod', uid: pt('M1_CALIS').point.uid, patch: { foo: 1 } }]).ok, false);
  // Kimlik sütunu yoksa adresle eşlenir (CSV)
  const csv = 'Sembol;Adres\r\nYENI_AD;%I0.1\r\nZ;%I99.0\r\n';
  const d2 = diffSheet(m, readSheet(csv));
  assert.equal(d2.byAddress, 1);
  assert.equal(d2.diffs[0].fields.symbol[1], 'YENI_AD');
  assert.equal(d2.unknown.length, 1);
  assert.throws(() => readSheet([['Foo', 'Bar'], ['1', '2']]), /Kimlik.*Adres/);
  // değişmeyen tablo → fark yok
  const same = readWorkbook(listXlsx(m, rows, { all: true }));
  assert.equal(diffSheet(m, readSheet(writeXlsx(same.sheets))).diffs.length, 0);
  // sayfa adı çıktı diline çevrilmişse (ör. "Assignment list") Kimlik sütunu başlığıyla yine bulunur
  const renamed = same.sheets.map((s, i) => (i === 0 ? { ...s, name: 'Assignment list' } : s)).reverse();
  const rs = readSheet(writeXlsx(renamed));
  assert.equal(rs.sheet, 'Assignment list');
  assert.equal(diffSheet(m, rs).diffs.length, 0);
  // yedek değişimi sayfada yapısal → yeniden üretim gereken sayfa
  const md = new CadDocument(); md.vcPlc = m;
  generatePages(md, {});
  const pto = pageTextOps(md, nm);
  assert.ok(pto.stale.length >= 1);
  assert.ok(pto.texts >= 1);
});

// ---------------------------------------------------------------- alarm listesi

test('alarm listesi: kural tablosu (sinyal türü → alarm), NAMUR NE 43, geri bildirim eşi, dışa aktarma', () => {
  const m = sample();
  const { alarms, warnings, unmatched } = buildAlarms(m);
  const by = (src) => alarms.filter((a) => a.source === src);
  assert.deepEqual(by('PT1_BASINC').map((a) => a.type), ['HH', 'H', 'L', 'LL', 'FAULT']);
  const hh = by('PT1_BASINC')[0];
  assert.equal(hh.tag, 'PT1_BASINC_HH');
  assert.match(hh.cond, /%95 ölçüm aralığı \(19,2 mA\)/, '4 + 16·0,95 = 19,2 mA');
  assert.equal(hh.priorityLabel, 'Acil');
  assert.match(by('PT1_BASINC')[4].cond, new RegExp(`${String(NE43.low).replace('.', ',')} mA`));
  assert.deepEqual(by('TT1_SICAKLIK').map((a) => a.type), ['H', 'L', 'FAULT']);
  assert.equal(by('M1_TERMIK')[0].type, 'STATE');
  assert.match(by('M1_TERMIK')[0].cond, /Giriş = 0/);
  assert.equal(by('ACIL_STOP')[0].priority, 2);
  assert.equal(by('LS1_SEVIYE')[0].priority, 3);
  // komut/geri bildirim: M1 için CALIS girişi var, M2 için yok
  const disc = by('M1_KOMUT')[0];
  assert.equal(disc.type, 'DISCREPANCY');
  assert.match(disc.cond, /M1_CALIS = 0/);
  assert.equal(by('M2_KOMUT').length, 0);
  assert.ok(warnings.some((w) => /M2_KOMUT: geri bildirim/.test(w)));
  assert.ok(unmatched.some((r) => r.symbol === 'M1_CALIS'), 'kuralsız etiket');
  assert.ok(alarms.every((a) => P.identProblem(a.tag) === null), 'alarm etiketleri geçerli tanımlayıcı');
  assert.equal(new Set(alarms.map((a) => a.id)).size, alarms.length, 'kararlı ve tekil kimlik');
  const ps = prioritySummary(alarms);
  assert.equal(Object.values(ps).reduce((s, v) => s + v, 0), alarms.length);
  const wb = readWorkbook(alarmXlsx(alarms));
  assert.deepEqual(wb.sheets.map((s) => s.name), ['Alarm listesi', 'Kurallar']);
  assert.equal(wb.sheets[0].rows.length, alarms.length + 1);
  assert.equal(parseCsv(alarmCsv(alarms)).length, alarms.length + 1);
  // kullanıcı kuralı: bozuk kurallar atılır, sıra önemlidir
  const rules = normalizeRules([{ id: 'x', when: { kind: ['DI'], match: 'CALIS' }, alarms: [{ suffix: 'RUN', type: 'STATE', active: 1, priority: 9 }] }, { id: 'bozuk', alarms: [{ type: 'YOK' }] }, null]);
  assert.equal(rules.length, 1);
  assert.equal(rules[0].alarms[0].priority, 4);
  assert.equal(matchRule({ kind: 'DI', symbol: 'M1_CALIS', comment: '', sigType: '24VDC' }, rules).id, 'x');
  assert.equal(buildAlarms(m, { rules }).alarms.length, 1);
  assert.equal(normalizeRules([{ when: { match: '(a+)+' }, alarms: [] }])[0].when.match, undefined, 'yavaş desen reddedilir');
  assert.equal(fold('Arıza ŞĞÜÖÇİ'), 'ARIZA SGUOCI');
  assert.equal(defaultRules().length, 7);
});

// ---------------------------------------------------------------- mimik SVG

test('kabul: mimik SVG geçerli ve etiket sayısı eşit; akış ağacı, bağlanmamış etiketler, kaçış', () => {
  const m = sample();
  const tags = mimicTags(m);
  const nSym = P.assignmentRows(m).filter((r) => r.symbol && P.usedRow(r)).length;
  assert.equal(tags.length, nSym);
  const r = mimicSvg(m, { title: 'Deneme <&> "mimik"' });
  assert.equal(svgWellFormed(r.svg), null, 'SVG iyi biçimli');
  assert.ok(r.svg.includes('xmlns="http://www.w3.org/2000/svg"'));
  assert.ok(!/<script|href=/i.test(r.svg), 'betik / dış başvuru yok');
  const tagEls = r.svg.match(/<text class="tag[^"]*"[^>]*data-tag="/g) || [];
  assert.equal(tagEls.length, nSym, 'etiket sayısı eşit');
  assert.equal(r.tags, nSym);
  const ids = [...r.svg.matchAll(/ id="([^"]+)"/g)].map((x) => x[1]);
  assert.equal(new Set(ids).size, ids.length, 'kimlikler tekil');
  assert.ok(r.svg.includes('Deneme &lt;&amp;&gt; &quot;mimik&quot;'));
  assert.ok(r.svg.includes('data-addr="%IW64"') || r.svg.includes('data-addr="%IW'), 'analog adres');
  assert.equal(deviceKind('=AYD+TP1-M1'), 'motor');
  assert.equal(deviceKind('-B2'), 'sensor');
  assert.equal(deviceKind('-QM1'), 'valve');
  assert.equal(deviceKind(''), 'generic');
  // akış: pano → iki pompa; B2 / B3 / S0 / B1 bağlanmamış
  const flow = [{ id: 'TP1', label: 'Tali pano 1', kind: 'panel' }, { id: 'P1', label: 'Pompa 1', parent: 'TP1', devices: ['=AYD+TP1-M1'] }, { id: 'P2', label: 'Pompa 2', parent: 'TP1', devices: ['=AYD+TP1-M2'] }, { id: 'D', label: 'Döngü', parent: 'D' }];
  const f = mimicSvg(m, { flow });
  assert.equal(svgWellFormed(f.svg), null);
  assert.equal((f.svg.match(/data-tag="/g) || []).length, nSym, 'akışta da her etiket bir kez');
  assert.equal(f.unbound, nSym - 4, 'M1 (3) + M2 (1) bağlandı');
  assert.ok(f.svg.includes('Bağlanmamış etiketler'));
  assert.match(svgWellFormed('<svg><g></svg>'), /beklenmedik|Kapanmamış/);
  assert.match(svgWellFormed('<svg>a < b</svg>'), /Kaçışsız/);
});

// ---------------------------------------------------------------- kayıtlar ve kalıcılık

test('komutlar, menü, .vcad kancası, XDATA alanları ve alarm kuralları kalıcılığı', () => {
  for (const c of ['PLCPAGES', 'PLCSAYFA', 'PLCKARTSAYFA', 'PLCPAGELOCK', 'PLCSAYFAKILIT', 'PLCRECONCILE', 'PLCGERIOKU', 'PLCALARM', 'ALARMLISTE', 'PLCMIMIC', 'PLCMIMIK', 'SCADAMIMIK']) assert.ok(registry.commands[c], c);
  for (const a of ['plcPages', 'plcPageLock', 'plcReconcile', 'plcAlarm', 'plcMimic']) assert.ok(registry.actions[a], a);
  assert.ok(registry.menu.some((x) => x.kbd === 'PLCSAYFA') && registry.menu.some((x) => x.kbd === 'PLCMIMIK'));
  const xf = registry.xdataFields.find((x) => x.key === 'plcpages');
  const e = {};
  xf.set(e, 'pp1:3'); assert.equal(xf.get(e), 'pp1:3');
  xf.set(e, 'kötü değer'); assert.equal(e._plcpg, 'pp1:3');
  const ff = registry.xdataFields.find((x) => x.key === 'plcfield');
  ff.set(e, 'SEMBOL'); assert.equal(ff.get(e), 'SEMBOL');
  const md = new CadDocument();
  md.vcPlc = sample();
  const H = host(md);
  const nh = registry.nativeHooks.find((k) => k.key === 'plcpages');
  assert.equal(nh.save(md), undefined);
  X.runPages({ settings: { perPage: 32 } }, H);
  assert.equal(md.layouts.length, 3);
  // alarm kuralları projeye yazılır, tek geri alma adımı
  const rules = [{ id: 'y', when: { kind: ['AI'] }, alarms: [{ suffix: 'H', type: 'H', setpoint: 80, priority: 2 }] }];
  assert.ok(X.saveAlarmRules(md, rules));
  assert.equal(X.runAlarms(H).alarms.length, 2, 'iki AI noktası × 1 alarm');
  const saved = JSON.parse(JSON.stringify(nh.save(md)));
  assert.equal(saved.pages.length, 3);
  assert.equal(saved.alarmRules.length, 1);
  const d2 = new CadDocument();
  nh.load(d2, saved);
  assert.equal(d2.vcPlcPages.settings.perPage, 32);
  assert.equal(X.alarmRulesOf(d2)[0].id, 'y');
  md.undo();
  assert.equal(X.alarmRulesOf(md).length, defaultRules().length);
  // mimik ve kilit komutu
  const mm = X.runMimic({}, H);
  assert.equal(svgWellFormed(mm.svg), null);
  H.app = { inLayout: true, layoutIndex: 0 };
  assert.ok(X.toggleLock(true, H));
  assert.equal(scanPages(md)[0].reason, 'kilit');
  H.app = { inLayout: false };
  assert.throws(() => X.toggleLock(null, H), /PLC kart sayfasına/);
  assert.throws(() => X.runPages({}, host(new CadDocument())), /G\/Ç kartı yok/);
});

test('plan: elle eklenmemiş kart sayfası silinmiş kartla kaldırılır; sayfa adları kullanıcı paftalarıyla çakışmaz', () => {
  const m = sample();
  const md = new CadDocument();
  md.layouts.push({ name: 'PLC-1', tab: 1, min: { x: 0, y: 0 }, max: { x: 420, y: 297 }, entities: [], viewports: [] });
  md.vcPlc = m;
  const r = generatePages(md, {});
  assert.ok(!r.pages.some((p) => p.name === 'PLC-1'), 'kullanıcının PLC-1 paftası korunur');
  assert.equal(md.layouts[0].name, 'PLC-1');
  // AI kartı silinince sayfası da kaldırılır
  md.vcPlc = P.removeCard(m, m.cards[4].uid);
  const plan = planPages(md, {});
  assert.equal(plan.removed.length, 4);
  assert.equal(plan.pages.length, 3);
  applyPages(md, plan);
  assert.equal(md.layouts.length, 1 + 3);
});

test('sayfa kilidini geri almak sonradan girilen alarm kurallarını ve öteki sayfanın kilidini silmez', () => {
  const md = new CadDocument(); md.vcPlc = sample();
  generatePages(md, {});
  const [A, B] = md.layouts, page = (L) => md.vcPlcPages.pages.find((p) => p.name === L.name).locked;
  setPageLock(md, A, true); setPageLock(md, B, true);
  md.vcPlcPages = { ...md.vcPlcPages, alarmRules: [{ code: 'K1' }] };
  md.paperDoc(A).undo();
  assert.deepEqual([page(A), page(B), md.vcPlcPages.alarmRules], [false, true, [{ code: 'K1' }]]);
});
