// PLC modeli (src/plc.js): şablonlar, adres dağıtımı, ayrıştırma, tanımlayıcı kuralı, atama listesi, otomatik atama,
// dışa aktarma (CSV, PLCopen XML, SCADA CSV), CSV geri okuma, genel bakış çizimi ve belgeye tek adımla yazım
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { parseCsv } from '../src/xlsx.js';
import * as P from '../src/plc.js';

/** İstasyon A1: PS, CPU, DI16, DO8, AI4, DI12, DIO8 */
function sample(template = 'byte-bit') {
  let m = P.emptyModel();
  m.template = template;
  m = P.addStation(m, { name: 'A1', loc: '+S1' });
  const s = m.stations[0].uid;
  m = P.addCard(m, s, { kind: 'PS' });
  m = P.addCard(m, s, { kind: 'CPU' });
  m = P.addCard(m, s, { kind: 'DI', channels: 16 });
  m = P.addCard(m, s, { kind: 'DO', channels: 8 });
  m = P.addCard(m, s, { kind: 'AI', channels: 4 });
  m = P.addCard(m, s, { kind: 'DI', channels: 12 });
  m = P.addCard(m, s, { kind: 'DIO', channels: 8 });
  return m;
}
/** Basit XML iyi biçimlilik denetimi: etiket yığını (CDATA / PI ayıklanır) */
function wellFormed(x) {
  const t = x.replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '').replace(/<\?[\s\S]*?\?>/g, '');
  assert.ok(!/<!\[CDATA/.test(t), 'kapanmamış CDATA');
  const st = [];
  for (const m of t.matchAll(/<(\/?)([A-Za-z_][\w:.-]*)[^>]*?(\/?)>/g)) {
    if (m[1]) assert.equal(st.pop(), m[2], `kapanış </${m[2]}>`);
    else if (!m[3]) st.push(m[2]);
  }
  assert.deepEqual(st, [], 'kapanmamış etiket');
  assert.ok(!/&(?!amp;|lt;|gt;|quot;|apos;)/.test(t), 'kaçışsız &');
}
const card = (m, kind, i = 0) => m.cards.filter((c) => c.kind === kind)[i];
const ranges = (m) => { const a = P.allocate(m); return m.cards.filter((c) => P.CARD_KINDS[c.kind].io).map((c) => P.cardRange(c, a)); };

test('şablonlar: yerleşik dört şablon geçerli, kullanıcı şablonu doğrulanır', () => {
  assert.deepEqual(P.BUILTIN_TEMPLATES.map((t) => t.id), ['byte-bit', 'iec-x', 'word-ch', 'rack-slot']);
  for (const t of P.BUILTIN_TEMPLATES) assert.deepEqual(P.validateTemplate(t), [], t.id);
  assert.ok(P.validateTemplate({ id: 'x', digital: { format: 'I0' }, analog: { format: '%W' } }).length >= 2);
  const m = P.normalizeModel({ templates: [{ id: 'benim', digital: { unitBits: 16, format: '%{A}{U}.{B2}' }, analog: { unitBits: 16, chBits: 16, format: '%{A}W{U}' } }, { id: 'kötü!' }] });
  assert.equal(m.templates.length, 1);
  assert.ok(P.templateById(m, 'benim').user);
  assert.equal(P.templateOf(m, null).id, 'byte-bit', 'bilinmeyen proje şablonu → varsayılan');
});

test('adres dağıtımı: bayt-bit, IEC X, sözcük-kanal ve raf-yuva şablonları', () => {
  assert.deepEqual(ranges(sample('byte-bit')), ['%I0.0…%I1.7', '%Q0.0…%Q0.7', '%IW64…%IW70', '%I2.0…%I3.3', '%I4.0…%I4.7 · %Q1.0…%Q1.7']);
  // IEC X: analog sözcükleri sayısal baytlarla aynı alanda: %IW1…%IW4 = bayt 2…9 → sonraki DI bayt 10'dan
  assert.deepEqual(ranges(sample('iec-x')), ['%IX0.0…%IX1.7', '%QX0.0…%QX0.7', '%IW1…%IW4', '%IX10.0…%IX11.3', '%IX12.0…%IX12.7 · %QX1.0…%QX1.7']);
  assert.deepEqual(ranges(sample('word-ch')), ['%I0.00…%I0.15', '%Q0.00…%Q0.07', '%IW1…%IW4', '%I5.00…%I5.11', '%I6.00…%I6.07 · %Q1.00…%Q1.07']);
  assert.deepEqual(ranges(sample('rack-slot')), ['%IX0.2.0…%IX0.2.15', '%QX0.3.0…%QX0.3.7', '%IW0.4.0…%IW0.4.3', '%IX0.5.0…%IX0.5.11', '%IX0.6.0…%IX0.6.7 · %QX0.6.0…%QX0.6.7']);
  const m = sample();
  const a = P.allocate(m);
  assert.equal(P.channelAddress(card(m, 'DI'), 9, 'I', a), '%I1.1');
  assert.equal(P.channelAddress(card(m, 'AI'), 3, 'I', a), '%IW70');
  assert.equal(P.channelAddress(card(m, 'CPU'), 0, null, a), null);
});

test('sabit başlangıç: otomatik kartlar etrafından dolanır, çakışma bildirilir', () => {
  let m = sample();
  const di2 = card(m, 'DI', 1);
  m = P.updateCard(m, card(m, 'DI', 0).uid, { start: 4 }); // ilk DI 4. bayta sabit
  let a = P.allocate(m);
  assert.equal(P.cardRange(card(m, 'DI', 0), a), '%I4.0…%I5.7');
  assert.equal(P.cardRange(card(m, 'DI', 1), a), '%I0.0…%I1.3', 'otomatik kart boş aralığı kullanır');
  assert.equal(P.cardRange(card(m, 'DIO'), a).split(' · ')[0], '%I2.0…%I2.7');
  assert.equal(a.conflicts.length, 0);
  m = P.updateCard(m, di2.uid, { start: 5 }); // 5. bayt ilk DI ile çakışır
  a = P.allocate(m);
  assert.equal(a.conflicts.length, 1);
  assert.equal(a.conflicts[0].kind, 'overlap');
  // dondur: hesaplanan başlangıçlar sabitlenir, yeni kart mevcutları kaydırmaz
  let f = P.assignAddresses(sample(), { mode: 'freeze' }).model;
  assert.ok(f.cards.filter((c) => P.CARD_KINDS[c.kind].io).every((c) => c.start != null));
  const before = ranges(f);
  f = P.addCard(f, f.stations[0].uid, { kind: 'DI', channels: 8, slot: 1, rack: 0 }); // en öne eklenen kart
  const after = ranges(f);
  assert.deepEqual(after.slice(0, -1), before, 'sabitlenen adresler değişmez (DIO çıkış alanı dahil)');
  assert.equal(after[after.length - 1], '%I5.0…%I5.7', 'yeni kart sonraki boş bayta');
  const back = P.assignAddresses(f, { mode: 'auto' });
  assert.ok(back.model.cards.every((c) => c.start == null) && back.changed > 0);
});

test('uzak G/Ç istasyonu üst istasyonun adres alanını paylaşır; raf-yuva çakışması', () => {
  let m = sample();
  m = P.addStation(m, { name: 'A2', parent: m.stations[0].uid });
  const s2 = m.stations[1].uid;
  m = P.addCard(m, s2, { kind: 'DI', channels: 16 });
  const a = P.allocate(m);
  assert.equal(P.cardRange(m.cards.find((c) => c.station === s2), a), '%I5.0…%I6.7');
  // döngü kırılır
  const cyc = P.normalizeModel({ ...m, stations: m.stations.map((s, i) => ({ ...s, parent: m.stations[1 - i].uid })) });
  assert.ok(cyc.stations.some((s) => !s.parent));
  let r = sample('rack-slot');
  r = P.addCard(r, r.stations[0].uid, { kind: 'DO', channels: 8, rack: 0, slot: 2 });
  assert.equal(P.allocate(r).conflicts.filter((k) => k.kind === 'slot').length, 1);
});

test('adres ayrıştırma, bit yeri ve başlangıç girdisi', () => {
  assert.deepEqual(P.parseAddress('%ix0.3'), { area: 'I', size: 'X', fields: [0, 3], text: '%IX0.3' });
  assert.equal(P.parseAddress('%QW64').size, 'W');
  assert.deepEqual(P.parseAddress('%IX1.3.0').fields, [1, 3, 0]);
  for (const bad of ['I0.0', '%Z1', '%I', '%IW', '%I0..1', '']) assert.equal(P.parseAddress(bad), null, bad);
  const bb = P.templateById(null, 'byte-bit'), wc = P.templateById(null, 'word-ch');
  assert.deepEqual(P.addressSpan('%IW64', bb), { area: 'I', from: 512, len: 16 });
  assert.deepEqual(P.addressSpan('%I64.3', bb), { area: 'I', from: 515, len: 1 });
  assert.equal(P.addressSpan('%I0.9', bb), null, 'bayt içinde 8. bit yok');
  assert.deepEqual(P.addressSpan('%I1.15', wc), { area: 'I', from: 31, len: 1 });
  assert.deepEqual(P.addressSpan('%QD2', bb), { area: 'Q', from: 16, len: 32 });
  const m = sample();
  assert.equal(P.parseStart('%I8.0', card(m, 'DI'), bb), 8);
  assert.equal(P.parseStart('12', card(m, 'DI'), bb), 12);
  assert.equal(P.parseStart('', card(m, 'DI'), bb), null);
  assert.ok(Number.isNaN(P.parseStart('%I8.3', card(m, 'DI'), bb)));
  assert.equal(P.parseStart('%IW96', card(m, 'AI'), bb), 96);
});

test('IEC 61131-3 tanımlayıcı kuralı ve dönüştürme', () => {
  for (const ok of ['M1_CALIS', '_X1', 'a', 'Pump2_Run']) assert.equal(P.identProblem(ok), null, ok);
  assert.match(P.identProblem('1MOTOR'), /rakam/);
  assert.match(P.identProblem('A__B'), /ardışık/);
  assert.match(P.identProblem('A_'), /biter/);
  assert.match(P.identProblem('IF'), /anahtar/);
  assert.match(P.identProblem('Şalter'), /ASCII/);
  assert.equal(P.sanitizeIdent('=AYD+TP1-K1 çalış'), 'AYD_TP1_K1_calis');
  assert.equal(P.sanitizeIdent('1. kat ışık'), '_1_kat_isik');
  assert.equal(P.sanitizeIdent('DO'), 'DO_1');
  assert.equal(P.makeSymbol('{DT}_{S}', '=AYD+TP1-M1', 'CALIS'), 'AYD_TP1_M1_CALIS');
  assert.equal(P.makeSymbol('{P}_{S}', '=AYD+TP1-M1', ''), 'M1');
});

test('normalleştirme: geçersiz başvurular atılır, sınırlar uygulanır, nokta kanal başına tek', () => {
  const m = P.normalizeModel({
    stations: [{ uid: 'S1', name: 'A1' }, { uid: 'S1', name: 'kopya kimlik' }],
    cards: [{ uid: 'C1', station: 'S1', kind: 'di', channels: 999 }, { uid: 'C2', station: 'YOK', kind: 'DO' }, { uid: 'C3', station: 'S1', kind: 'XYZ', start: 'abc' }],
    points: [{ card: 'C1', ch: 0, symbol: 'A' }, { card: 'C1', ch: 0, symbol: 'B' }, { card: 'C2', ch: 0 }, { card: 'C1', ch: 1, dataType: 'real', sigType: 'yok' }],
  });
  assert.equal(m.stations.length, 2);
  assert.notEqual(m.stations[0].uid, m.stations[1].uid, 'yinelenen UID yenilenir');
  assert.equal(m.cards.length, 2);
  assert.equal(m.cards[0].kind, 'DI'); assert.equal(m.cards[0].channels, P.LIMITS.channels);
  assert.equal(m.cards[1].kind, 'DI'); assert.equal(m.cards[1].start, null);
  assert.equal(m.points.length, 2);
  assert.equal(m.points[0].symbol, 'A');
  assert.equal(m.points[1].dataType, 'REAL'); assert.equal(m.points[1].sigType, '');
  assert.ok(P.isEmptyModel(P.normalizeModel(null)));
});

test('atama listesi: her kanal bir satır; elle adres; DIO yönü; kart dışı kanal', () => {
  let m = sample();
  const di = card(m, 'DI'), dio = card(m, 'DIO');
  m = P.setPoint(m, { card: di.uid, ch: 2 }, { symbol: 'M1_RUN', device: '-M1', comment: 'Motor çalışıyor' });
  m = P.setPoint(m, { card: di.uid, ch: 3 }, { addr: '%I9.0', symbol: 'X' });
  m = P.setPoint(m, { card: dio.uid, ch: 1 }, { dir: 'Q' });
  assert.equal(m.points.length, 3, 'yalnız yönü Q olan DIO kanalı da saklanır');
  m = P.setPoint(m, { card: dio.uid, ch: 1 }, { dir: 'I' });
  assert.equal(m.points.length, 2, 'boşalan nokta silinir');
  m = P.setPoint(m, { card: dio.uid, ch: 1 }, { dir: 'Q', symbol: 'Y1' });
  m = P.setPoint(m, { card: card(m, 'DO').uid, ch: 7 }, { symbol: 'Z' });
  m = P.updateCard(m, card(m, 'DO').uid, { channels: 4 });
  const rows = P.assignmentRows(m);
  assert.equal(rows.length, 16 + 4 + 4 + 12 + 8 + 1);
  const r2 = rows.find((r) => r.symbol === 'M1_RUN');
  assert.equal(r2.address, '%I0.2'); assert.equal(r2.dataType, 'BOOL'); assert.equal(r2.kind, 'DI');
  const r3 = rows.find((r) => r.symbol === 'X');
  assert.equal(r3.address, '%I9.0'); assert.equal(r3.auto, false); assert.equal(r3.autoAddress, '%I0.3');
  const y = rows.find((r) => r.symbol === 'Y1');
  assert.equal(y.address, '%Q1.1'); assert.equal(y.kind, 'DO');
  assert.equal(rows.find((r) => r.symbol === 'Z').out, true);
  assert.equal(rows.find((r) => r.card.kind === 'AI').dataType, 'INT');
  const cap = P.capacity(m)[m.stations[0].uid];
  assert.equal(cap.DI.total, 16 + 12 + 7); assert.equal(cap.DI.used, 2); assert.equal(cap.DO.used, 1);
});

test('otomatik atama: tür ve sinyal uyumu, yedek kanal atlanır, aynı sembol yinelenmez, boş kanal yoksa eksik', () => {
  let m = sample();
  const di = card(m, 'DI');
  m = P.setPoint(m, { card: di.uid, ch: 0 }, { spare: true });
  const req = [
    { device: '=AYD+TP1-M1', signals: [{ kind: 'DI', suffix: 'CALISIYOR', comment: 'Çalışıyor' }, { kind: 'DO', suffix: 'CALIS' }, { kind: 'AI', suffix: 'HIZ', sigType: '4-20mA' }, { kind: 'AO', suffix: 'REF' }] },
  ];
  const r = P.autoAssign(m, req);
  assert.equal(r.added.length, 3);
  assert.equal(r.missing.length, 1, 'AO kartı yok');
  assert.equal(r.missing[0].signal.kind, 'AO');
  const rows = P.assignmentRows(r.model);
  assert.equal(rows.find((x) => x.symbol === 'AYD_TP1_M1_CALISIYOR').address, '%I0.1', 'yedek kanal atlandı');
  assert.equal(rows.find((x) => x.symbol === 'AYD_TP1_M1_CALIS').address, '%Q0.0');
  assert.equal(rows.find((x) => x.symbol === 'AYD_TP1_M1_HIZ').address, '%IW64');
  const again = P.autoAssign(r.model, req);
  assert.equal(again.added.length, 0); assert.equal(again.existing.length, 3);
  // sinyal türü uyuşmazsa kart seçilmez
  const pt = P.autoAssign(m, [{ device: '-B1', signals: [{ kind: 'AI', suffix: 'T', sigType: 'PT100' }] }]);
  assert.equal(pt.added.length, 0);
  // DIO kartı DO isteğini alır (DO kartı doluysa)
  let full = m;
  for (let ch = 0; ch < 8; ch++) full = P.setPoint(full, { card: card(full, 'DO').uid, ch }, { symbol: `Q${ch}` });
  const d = P.autoAssign(full, [{ device: '-K9', signals: [{ kind: 'DO', suffix: 'KMT' }] }]);
  assert.equal(d.added[0].card, card(full, 'DIO').uid);
  assert.equal(P.assignmentRows(d.model).find((x) => x.symbol === 'K9_KMT').address, '%Q1.0');
});

test('dışa aktarma: etiket CSV, SCADA CSV, PLCopen XML (iki profil)', () => {
  let m = sample();
  const di = card(m, 'DI'), ai = card(m, 'AI');
  m = P.setPoint(m, { card: di.uid, ch: 0 }, { symbol: 'M1_RUN', device: '-M1', comment: 'Çalışıyor <&> "test"' });
  m = P.setPoint(m, { card: ai.uid, ch: 1 }, { symbol: 'PT1', comment: 'Basınç ]]> x', dataType: 'UINT' });
  m = P.setPoint(m, { card: di.uid, ch: 5 }, { spare: true });
  const rows = P.assignmentRows(m);
  const csv = P.tagCsv(m, rows);
  assert.ok(csv.startsWith('﻿'), 'UTF-8 BOM');
  const t = parseCsv(csv);
  assert.equal(t[0][0], 'Sembol'); assert.equal(t.length, 4, 'başlık + 2 sembol + 1 yedek');
  assert.deepEqual(t[1].slice(0, 3), ['M1_RUN', '%I0.0', 'BOOL']);
  assert.equal(parseCsv(P.tagCsv(m, rows, { all: true })).length, 1 + 16 + 8 + 4 + 12 + 8);
  const sc = P.scadaCsv(m, rows);
  assert.ok(!sc.startsWith('﻿'));
  const st = parseCsv(sc, ',');
  assert.deepEqual(st[0], ['Tag', 'Address', 'DataType', 'Description', 'Device', 'Station', 'Access', 'Group']);
  assert.deepEqual(st[1].slice(0, 3), ['M1_RUN', '%I0.0', 'BOOL']);
  assert.equal(st[1][6], 'R');
  const x = P.plcopenXml(m, rows, { project: 'Deneme Proje', date: new Date('2026-12-01T10:00:00Z') });
  assert.match(x, /<project xmlns="http:\/\/www\.plcopen\.org\/xml\/tc6_0201"/);
  assert.match(x, /<configuration name="Deneme_Proje">/);
  assert.match(x, /<resource name="A1">/);
  assert.match(x, /<variable name="M1_RUN" address="%I0\.0">\s*<type><BOOL\/><\/type>/);
  assert.match(x, /<variable name="PT1" address="%IW66">\s*<type><UINT\/><\/type>/);
  assert.match(x, /creationDateTime="2026-12-01T10:00:00"/);
  assert.ok(x.includes('<![CDATA[Basınç ]]]]><![CDATA[> x]]>'), 'CDATA kaçışı');
  assert.equal((x.match(/<variable /g) || []).length, 2, 'yedek (sembolsüz) yazılmaz');
  wellFormed(x);
  const y = P.plcopenXml(m, rows, { profile: '61131-10' });
  wellFormed(y);
  assert.match(y, /<Project xmlns="www\.iec\.ch\/public\/TC65SC65BWG7TF10"/);
  assert.match(y, /<Variable name="M1_RUN" address="%I0\.0">\s*<Type><TypeName>BOOL<\/TypeName><\/Type>\s*<Documentation>Çalışıyor &lt;&amp;&gt; &quot;test&quot;<\/Documentation>/);
});

test('CSV geri okuma: adresle eşleşen kanallar güncellenir', () => {
  let m = sample();
  const table = [['Adres', 'Sembol', 'Açıklama', 'Veri tipi'], ['%I0.4', 'S1_ON', 'Anahtar', 'BOOL'], ['%IW64', 'LT1', 'Seviye', 'int'], ['%I99.0', 'YOK', '', '']];
  const r = P.importCsvRows(m, table);
  assert.equal(r.updated, 2); assert.deepEqual(r.unknown, ['%I99.0']);
  const rows = P.assignmentRows(r.model);
  assert.equal(rows.find((x) => x.address === '%I0.4').symbol, 'S1_ON');
  assert.equal(rows.find((x) => x.address === '%IW64').dataType, 'INT');
  assert.equal(P.importCsvRows(m, [['Sembol'], ['x']]).unknown[0], 'Adres sütunu bulunamadı');
  m = r.model;
  // kendi CSV çıktımızın gidiş-dönüşü
  const back = P.importCsvRows(sample(), parseCsv(P.tagCsv(m, P.assignmentRows(m))));
  assert.equal(back.updated, 2);
});

test('CSV geri okuma: başka çıktı dilinde yazılan kendi listemiz de tanınır', async () => {
  const { withOutLang, addCatalog } = await import('../src/i18n.js'), fs = await import('node:fs'), { readSheet } = await import('../src/plc/reconcile.js');
  for (const g of ['core', 'ext-d', 'root-a', 'root-b', 'root-c', 'misc']) if (fs.existsSync(`src/locales/de/${g}.json`)) addCatalog('de', JSON.parse(fs.readFileSync(`src/locales/de/${g}.json`, 'utf8')));
  let m = sample(); m = P.importCsvRows(m, [['Adres', 'Sembol'], ['%I0.4', 'S1_ON']]).model;
  withOutLang('de', () => {
    const csv = parseCsv(P.tagCsv(m, P.assignmentRows(m))); assert.ok(!csv[0].includes('Sembol'), csv[0].join());
    const r = P.importCsvRows(sample(), csv); assert.equal(r.updated, 1); assert.deepEqual(r.unknown, []);
    const t = readSheet(csv); assert.ok(t.cols.address >= 0 && t.cols.symbol >= 0, JSON.stringify(t.cols));
  });
});

test('genel bakış çizimi: raf kutuları ve kanal tabloları', () => {
  let m = sample();
  m = P.setPoint(m, { card: card(m, 'DI').uid, ch: 0 }, { symbol: 'M1_RUN', comment: 'çok uzun bir açıklama metni burada yer alıyor ve kesilmeli' });
  const { entities, bbox } = P.overviewEntities(m, { at: [100, 500] });
  assert.ok(entities.length > 100);
  assert.ok(entities.every((e) => e.layer === P.OVERVIEW_LAYER));
  const texts = entities.filter((e) => e.type === 'TEXT').map((e) => e.text);
  assert.ok(texts.some((t) => t.startsWith('PLC İSTASYONU A1')));
  assert.ok(texts.includes('M1_RUN'));
  assert.ok(texts.includes('%IW64'));
  assert.ok(texts.some((t) => t.endsWith('…')), 'uzun metin kısaltılır');
  assert.equal(entities.filter((e) => e.type === 'LWPOLYLINE').length, 1 + 7 + 5, 'raf + 7 kart + 5 G/Ç tablosu');
  assert.ok(bbox[0] >= 100 && bbox[3] <= 500 + 1e-9 && bbox[1] < 500);
  const k2 = P.overviewEntities(m, { at: [0, 0], k: 0.001 });
  assert.ok(Math.abs(k2.entities[0].textHeight - 0.005) < 1e-12, 'ölçek (mm → m)');
  assert.deepEqual(P.overviewEntities(P.emptyModel()).entities, []);
});

test('belgeye yazım: tek geri alma adımı, journal komutu, boş model silinir', () => {
  const doc = new CadDocument();
  const m = sample();
  assert.equal(P.commitModel(doc, m, 'PLC: deneme', 'PLCKART'), true);
  assert.equal(doc.vcPlc.cards.length, 7);
  const op = doc.undoStack[doc.undoStack.length - 1];
  assert.equal(op.label, 'PLC: deneme'); assert.equal(op.hooks.journal.cmd, 'PLCKART');
  assert.equal(P.commitModel(doc, m), false, 'değişmeyen model adım açmaz');
  const m2 = P.removeCard(m, m.cards[2].uid);
  P.commitModel(doc, m2, 'PLC: kart sil');
  assert.equal(doc.vcPlc.cards.length, 6);
  doc.undo(); assert.equal(doc.vcPlc.cards.length, 7);
  doc.redo(); assert.equal(doc.vcPlc.cards.length, 6);
  P.commitModel(doc, P.emptyModel(), 'PLC: temizle');
  assert.equal(doc.vcPlc, undefined);
  doc.undo(); assert.equal(doc.vcPlc.cards.length, 6);
  assert.equal(P.modelOf(new CadDocument()).stations.length, 0);
});
