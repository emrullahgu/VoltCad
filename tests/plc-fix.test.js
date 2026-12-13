// PLC düzeltmeleri (2e-13 inceleme): boyut önekli adreslerin bit uzayına çevrimi (addressSpan / parseStart / DUPADDR)
// ve otomatik atamanın (autoAssign) büyük çizimlerde doğrusal kalması
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as P from '../src/plc.js';
import { budget } from './_env.js';

const tpl = (id) => P.BUILTIN_TEMPLATES.find((t) => t.id === id);

test('addressSpan: boyut indeksli şablonda (iec-x) %IB/%ID/%IL kendi boyutuyla ölçeklenir', () => {
  const ix = tpl('iec-x');
  assert.deepEqual(P.addressSpan('%IX3.0', ix), { area: 'I', from: 24, len: 1 });
  assert.deepEqual(P.addressSpan('%IB3', ix), { area: 'I', from: 24, len: 8 }, '%IB3 = 3. bayt (eskiden 6. bayt)');
  assert.deepEqual(P.addressSpan('%IW3', ix), { area: 'I', from: 48, len: 16 }, '%IW3 = 3. sözcük = 6. bayt');
  assert.deepEqual(P.addressSpan('%ID1', ix), { area: 'I', from: 32, len: 32 });
  assert.deepEqual(P.addressSpan('%QL1', ix), { area: 'Q', from: 64, len: 64 });
  // bayt adresli şablon değişmez: her boyut bayt numarasıyla
  const bb = tpl('byte-bit');
  assert.deepEqual(P.addressSpan('%IW64', bb), { area: 'I', from: 512, len: 16 });
  assert.deepEqual(P.addressSpan('%IB3', bb), { area: 'I', from: 24, len: 8 });
  assert.deepEqual(P.addressSpan('%QD2', bb), { area: 'Q', from: 16, len: 32 });
  // sözcük-kanal şablonunda %IW yine sözcük numarası
  assert.deepEqual(P.addressSpan('%IW3', tpl('word-ch')), { area: 'I', from: 48, len: 16 });
  // kullanıcı şablonu: biçimin kendi öneki analog.unitBits'i kullanır (channelAddress ile gidiş-dönüş)
  const dt = P.normalizeTemplate({ id: 'd32', analog: { unitBits: 32, chBits: 32, format: '%{A}D{U}' }, digital: { unitBits: 8, format: '%{A}{U}.{B}' } });
  assert.deepEqual(P.addressSpan('%ID3', dt), { area: 'I', from: 96, len: 32 });
  assert.deepEqual(P.addressSpan('%IW3', dt), { area: 'I', from: 48, len: 16 });
});

test('parseStart: iec-x şablonunda %IB4 sayısal kartın 4. baytı', () => {
  let m = P.emptyModel();
  m.template = 'iec-x';
  m = P.addStation(m, { name: 'A1' });
  m = P.addCard(m, m.stations[0].uid, { kind: 'DI', channels: 16 });
  m = P.addCard(m, m.stations[0].uid, { kind: 'AI', channels: 4 });
  const ix = tpl('iec-x');
  assert.equal(P.parseStart('%IB4', m.cards[0], ix), 4);
  assert.equal(P.parseStart('%IX4.0', m.cards[0], ix), 4);
  assert.equal(P.parseStart('%IB4', m.cards[1], ix), 2, 'analog kartta birim sözcüktür: 4. bayt = 2. sözcük');
  assert.equal(P.parseStart('%IW2', m.cards[1], ix), 2);
});

test('PLC.DUPADDR: iec-x şablonunda elle %IB3, %IX3.0 ile çakışır; %IB6 çakışmaz', () => {
  let m = P.emptyModel();
  m.template = 'iec-x';
  m = P.addStation(m, { name: 'A1' });
  const s = m.stations[0].uid;
  m = P.addCard(m, s, { kind: 'DI', channels: 32 });
  m = P.addCard(m, s, { kind: 'AI', channels: 4 });
  const di = m.cards[0], ai = m.cards[1];
  m = P.setPoint(m, { card: di.uid, ch: 24 }, { symbol: 'S_DI24' });
  const rows = P.assignmentRows(m);
  assert.equal(rows.find((r) => r.symbol === 'S_DI24').address, '%IX3.0');
  const withAddr = (addr) => P.setPoint(m, { card: ai.uid, ch: 0 }, { symbol: 'S_AI0', addr });
  const dup = (mm) => P.plcFindings(mm).filter((f) => f.code === 'PLC.DUPADDR');
  assert.ok(dup(withAddr('%IB3')).length >= 1, '%IB3 = %IX3.0…%IX3.7 bitleri');
  // %IB6 artık %IX3.0 ile karışmaz (eskiden 6 × 16 = bit 96 → 12. bayt; şimdi 6. bayt — AI kartının alanı da değil)
  const six = dup(withAddr('%IB6'));
  assert.ok(!six.some((f) => JSON.stringify(f).includes('S_DI24')), 'yanlış çakışma raporlanmamalı');
});

test('autoAssign: sonuç eskisiyle aynı ve büyük çizimde doğrusal süre', () => {
  let m = P.emptyModel();
  m = P.addStation(m, { name: 'A1' });
  const s = m.stations[0].uid;
  const base = { ...m, cards: [...m.cards] };
  // 300 kart (DI/DO 16 kanal) — addCard her seferinde klonlar, doğrudan kurup normalleştiriyoruz
  for (let i = 0; i < 200; i++) base.cards.push({ station: s, rack: 0, slot: i + 1, kind: 'DI', channels: 16 });
  for (let i = 0; i < 100; i++) base.cards.push({ station: s, rack: 1, slot: i + 1, kind: 'DO', channels: 16 });
  m = P.normalizeModel(base);
  const reqs = [];
  for (let i = 0; i < 800; i++) reqs.push({ device: `=A+B-K${i}`, signals: [{ kind: 'DI', suffix: 'GB' }, { kind: 'DI', suffix: 'AR' }, { kind: 'DO', suffix: 'KMT' }] });
  const t0 = Date.now();
  const r = P.autoAssign(m, reqs);
  const ms = Date.now() - t0;
  assert.equal(r.added.length, 2400);
  assert.equal(r.missing.length, 0);
  assert.equal(r.model.points.length, 2400);
  assert.ok(ms < budget(2000), `800 cihaz / 2400 sinyal ${ms} ms sürdü (eskiden ~8 s)`);
  // kanal sırası: ilk cihaz ilk DI kartının 0, 1. kanalı; ilk DO kartının 0. kanalı
  const di0 = r.model.cards.find((c) => c.kind === 'DI' && c.slot === 1), do0 = r.model.cards.find((c) => c.kind === 'DO' && c.slot === 1);
  assert.deepEqual(r.added.slice(0, 3).map((a) => [a.card, a.ch]), [[di0.uid, 0], [di0.uid, 1], [do0.uid, 0]]);
  // aynı istek ikinci kez: hepsi mevcut; aynı çağrıda yinelenen sinyal de yeniden atanmaz
  const again = P.autoAssign(r.model, reqs.slice(0, 5));
  assert.equal(again.added.length, 0); assert.equal(again.existing.length, 15);
  assert.ok(again.existing.every((e) => r.model.points.length && again.model.points.some((p) => p === e.point)), 'mevcut nokta dönen modelden');
  const twice = P.autoAssign(m, [{ device: '-K1', signals: [{ kind: 'DI', suffix: 'X' }, { kind: 'DI', suffix: 'X' }] }]);
  assert.equal(twice.added.length, 1); assert.equal(twice.existing.length, 1);
});
