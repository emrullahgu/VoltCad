// PLC kural paketi (src/rules/plc.js + src/plc.js plcFindings): her bulgu kodu, kural motoru üzerinden değerlendirme
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { SCHEM_SYMBOLS, ensureSymbolBlock } from '../src/symbols.js';
import { setAttr } from '../src/devices.js';
import { evaluate, validatePack } from '../src/rules.js';
import { PLC_PACK, findingsFor } from '../src/rules/plc.js';
import * as P from '../src/plc.js';

const INS = (name, x, y, attrs = {}) => {
  const e = { type: 'INSERT', layer: 'E-KUMANDA', colorIndex: 256, name, insertionPoint: { x, y, z: 0 }, xScale: 10, yScale: 10, rotation: 0 };
  for (const [k, v] of Object.entries(attrs)) setAttr(e, k, v);
  return e;
};
function base() {
  let m = P.emptyModel();
  m = P.addStation(m, { name: 'A1' });
  const s = m.stations[0].uid;
  m = P.addCard(m, s, { kind: 'DI', channels: 8 });
  m = P.addCard(m, s, { kind: 'DO', channels: 8, chCurrent: 0.5, groupCurrent: 2 });
  m = P.addCard(m, s, { kind: 'AI', channels: 2 });
  return m;
}
const card = (m, kind, i = 0) => m.cards.filter((c) => c.kind === kind)[i];
const codes = (list) => [...new Set(list.map((f) => f.code))].sort();
const only = (list, code) => list.filter((f) => f.code === code);

test('paket geçerli; boş modelde bulgu yok', () => {
  assert.deepEqual(validatePack(PLC_PACK), []);
  assert.equal(PLC_PACK.rules.length, Object.keys(P.CODES).length);
  assert.deepEqual(P.plcFindings(P.emptyModel()), []);
  const doc = new CadDocument();
  assert.deepEqual(findingsFor({ doc }), []);
});

test('çift adres, elle adres, bit örtüşmesi, aralık çakışması, raf-yuva', () => {
  let m = base();
  const di = card(m, 'DI'), ai = card(m, 'AI');
  m = P.setPoint(m, { card: di.uid, ch: 0 }, { symbol: 'A' });
  m = P.setPoint(m, { card: di.uid, ch: 1 }, { symbol: 'B', addr: '%I0.0' }); // A ile aynı
  m = P.setPoint(m, { card: di.uid, ch: 2 }, { symbol: 'C', addr: '%I0.x' }); // geçersiz
  m = P.setPoint(m, { card: di.uid, ch: 3 }, { symbol: 'D', addr: '%Q0.3' }); // yanlış alan
  m = P.setPoint(m, { card: ai.uid, ch: 0 }, { symbol: 'E' });
  m = P.setPoint(m, { card: di.uid, ch: 4 }, { symbol: 'F', addr: '%I64.1' }); // %IW64 (E) ile aynı bitler
  let f = P.plcFindings(m);
  assert.equal(only(f, 'PLC.DUPADDR').filter((x) => x.message.startsWith('%I0.0')).length, 1);
  assert.ok(only(f, 'PLC.DUPADDR').some((x) => x.message.includes('%I64.1') && x.message.includes('%IW64')), 'bit örtüşmesi');
  assert.equal(only(f, 'PLC.ADDR').length, 2);
  // sabit başlangıç çakışması (iki sabit kart; otomatik kart çakışmadan boş aralığa kayar)
  m = P.addCard(m, m.stations[0].uid, { kind: 'DI', channels: 8, start: 0 });
  assert.equal(only(P.plcFindings(m), 'PLC.OVERLAP').length, 0);
  m = P.updateCard(m, di.uid, { start: 0 });
  f = P.plcFindings(m);
  assert.equal(only(f, 'PLC.OVERLAP').length, 1);
  assert.match(only(f, 'PLC.OVERLAP')[0].message, /%I alanında çakışıyor/);
  // hiyerarşik şablon: aynı raf/yuva
  let r = base();
  r.template = 'rack-slot';
  r = P.addCard(r, r.stations[0].uid, { kind: 'DO', rack: 0, slot: 0 });
  assert.equal(only(P.plcFindings(r), 'PLC.SLOT').length, 1);
});

test('veri tipi, sinyal türü, kanal dışı, akım, tanımlayıcı, çift sembol, şablon', () => {
  let m = base();
  const di = card(m, 'DI'), dq = card(m, 'DO'), ai = card(m, 'AI');
  m = P.setPoint(m, { card: di.uid, ch: 0 }, { symbol: 'X1', dataType: 'INT' });
  m = P.setPoint(m, { card: ai.uid, ch: 0 }, { symbol: 'X2', dataType: 'REAL' });
  m = P.setPoint(m, { card: ai.uid, ch: 1 }, { symbol: 'x1', sigType: '24VDC' }); // X1 ile aynı (büyük/küçük harf duyarsız)
  m = P.setPoint(m, { card: di.uid, ch: 7 }, { symbol: '1_KOTU', sigType: '230VAC' });
  m = P.setPoint(m, { card: dq.uid, ch: 0 }, { symbol: 'Q_A', current: 0.8 });
  m = P.setPoint(m, { card: dq.uid, ch: 1 }, { symbol: 'Q_B', current: 0.5 });
  m = P.setPoint(m, { card: dq.uid, ch: 2 }, { symbol: 'Q_C', current: 0.5 });
  m = P.setPoint(m, { card: dq.uid, ch: 3 }, { symbol: 'Q_D', current: 0.4 });
  m = P.setPoint(m, { card: dq.uid, ch: 7 }, { symbol: 'Q_OUT' });
  m = P.updateCard(m, dq.uid, { channels: 4 });
  m.template = 'yok-sablon';
  m.stations[0].template = 'o-da-yok';
  const f = P.plcFindings(m);
  const T = only(f, 'PLC.TYPE');
  assert.ok(T.some((x) => /sayısal kanalda INT/.test(x.message)));
  assert.ok(T.some((x) => /16 bitlik analog kanalda REAL/.test(x.message)));
  const S = only(f, 'PLC.SIGNAL');
  assert.ok(S.some((x) => /sinyal 230VAC, kart 24VDC/.test(x.message)));
  assert.ok(S.some((x) => /24VDC sinyali analog kanala/.test(x.message)));
  assert.equal(only(f, 'PLC.CHANNEL').length, 1);
  const I = only(f, 'PLC.CURRENT');
  assert.ok(I.some((x) => /0,8 A|0.8 A/.test(x.message)) && I.some((x) => /toplam çıkış akımı 2.2 A > kart sınırı 2 A/.test(x.message)));
  assert.equal(only(f, 'PLC.IDENT').length, 1);
  assert.equal(only(f, 'PLC.DUPSYM').length, 1);
  assert.equal(only(f, 'PLC.TEMPLATE').length, 2);
});

test('yedek oranı ve atanmamış kanallar', () => {
  let m = base();
  const di = card(m, 'DI');
  for (let ch = 0; ch < 8; ch++) m = P.setPoint(m, { card: di.uid, ch }, ch < 7 ? { symbol: `I${ch}` } : { spare: true });
  let f = P.plcFindings(m);
  assert.equal(only(f, 'PLC.SPARE').length, 0, '1/8 = %12,5 ≥ hedef %10');
  m.settings.spareMin = 20;
  f = P.plcFindings(m);
  const sp = only(f, 'PLC.SPARE');
  assert.equal(sp.length, 1);
  assert.match(sp[0].message, /A1 DI: yedek 12,5 % \(1\/8\) < hedef 20 %/);
  m.settings.spareMin = 0;
  assert.equal(only(P.plcFindings(m), 'PLC.SPARE').length, 0, 'hedef 0: denetim kapalı');
  const free = only(f, 'PLC.FREE');
  assert.ok(free.some((x) => /DO8: 8\/8 kanal atanmamış/.test(x.message)));
  assert.ok(!free.some((x) => /DI8/.test(x.message)), 'yedek işaretli kanal boş sayılmaz');
});

test('cihaz bağlantıları: çizimde olmayan DT, işlev yönü (bobin çıkışa), atanmamış cihaz — kural motoru üzerinden', () => {
  const doc = new CadDocument();
  for (const s of SCHEM_SYMBOLS) ensureSymbolBlock(doc, s.name);
  const ids = doc.addEntities('ekle', [
    INS('VC_BOBIN', 50, 250, { DT: '-K1' }), INS('VC_KONTAK_NO', 150, 250, { DT: '-K1' }),
    INS('VC_LAMBA', 250, 250, { DT: '-P1' }), INS('VC_MOTOR_SEMA', 350, 250, { DT: '-M1' }),
  ]);
  const uidOf = (i) => doc.items.get(ids[i]).e.uid || (doc.items.get(ids[i]).e.uid = `U${i}AAAA`);
  const coil = uidOf(0), no = uidOf(1);
  let m = base();
  const di = card(m, 'DI'), dq = card(m, 'DO');
  m = P.setPoint(m, { card: di.uid, ch: 0 }, { symbol: 'K1_FB', device: '-K1', fnUid: no });
  m = P.setPoint(m, { card: di.uid, ch: 1 }, { symbol: 'K1_YANLIS', device: '-K1', fnUid: coil }); // bobin girişte
  m = P.setPoint(m, { card: dq.uid, ch: 0 }, { symbol: 'K1_KMT', device: '-K1', fnUid: coil });
  m = P.setPoint(m, { card: dq.uid, ch: 1 }, { symbol: 'K9', device: '-K9' });
  m = P.setPoint(m, { card: dq.uid, ch: 2 }, { symbol: 'K1_ESKI', device: '-K1', fnUid: 'YOKUID01' });
  doc.vcPlc = m;
  const res = evaluate({ doc }, { packList: [PLC_PACK] });
  const f = res.findings;
  assert.deepEqual(res.errors, []);
  const T = only(f, 'PLC.TYPE');
  assert.equal(T.length, 1);
  assert.match(T[0].message, /K1_YANLIS: -K1 bobini çıkışa bağlanmalı/);
  assert.deepEqual(T[0].refs.uids, [coil]);
  const D = only(f, 'PLC.DEVMISSING');
  assert.ok(D.some((x) => /-K9 çizimde bulunamadı/.test(x.message)));
  assert.ok(D.some((x) => /bağlı işlevi \(UID YOKUID01\) çizimde yok/.test(x.message)));
  const U = only(f, 'PLC.UNASSIGNED');
  assert.deepEqual(U.map((x) => x.message.split(':')[0]).sort(), ['-M1', '-P1']);
  assert.ok(f.every((x) => x.pack === 'plc' && x.source === 'plc'));
  // aynı sorun aynı kimliği alır (yok sayma için kararlı)
  const again = evaluate({ doc }, { packList: [PLC_PACK] }).findings;
  assert.deepEqual(again.map((x) => x.id).sort(), f.map((x) => x.id).sort());
  assert.ok(codes(f).includes('PLC.FREE'));
});
