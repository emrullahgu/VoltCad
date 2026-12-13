// Ön proje G/Ç sayımı (src/plcsize.js, data/io-typicals.json): tipik sayıları, yedekli kart boyutlandırma, çizimden sayım,
// kurulu modelle karşılaştırma, atanmamış cihazlar
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { SCHEM_SYMBOLS, ensureSymbolBlock } from '../src/symbols.js';
import { setAttr } from '../src/devices.js';
import * as S from '../src/plcsize.js';
import * as P from '../src/plc.js';

const INS = (name, x, y, attrs = {}) => {
  const e = { type: 'INSERT', layer: 'E', colorIndex: 256, name, insertionPoint: { x, y, z: 0 }, xScale: 10, yScale: 10, rotation: 0 };
  for (const [k, v] of Object.entries(attrs)) setAttr(e, k, v);
  return e;
};

test('tipik verisi: örnek olarak işaretli, kimlikler tekil, sinyal türleri geçerli', () => {
  const T = S.DEFAULT_TYPICALS;
  assert.match(T.note, /ÖRNEK/);
  const ids = S.typicalList().map((t) => t.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const t of S.typicalList()) {
    assert.ok(t.signals.length, t.id);
    for (const s of t.signals) { assert.ok(P.IO_KINDS.includes(s.kind), `${t.id} ${s.kind}`); if (s.sigType) assert.ok(P.SIG_TYPES[s.sigType], s.sigType); }
  }
  assert.deepEqual(S.typicalCounts(S.typicalById('motor-dol')), { DI: 2, DO: 1, AI: 0, AO: 0 });
  assert.deepEqual(S.typicalCounts(S.typicalById('vfd')), { DI: 3, DO: 2, AI: 1, AO: 1 });
});

test('tahmin: ihtiyaç, yedekli yuvarlama, kart sayısı ve gerçek yedek', () => {
  // 10 motor (2DI+1DO) + 2 sürücü (3DI+2DO+1AI+1AO) + 3 özel (1AI)
  const est = S.estimateIO([{ id: 'motor-dol', qty: 10 }, { id: 'vfd', qty: 2 }, { qty: 3, counts: { AI: 1 }, label: 'Özel ölçüm' }, { id: 'yok', qty: 1 }, { id: 'lamp', qty: 0 }], { spare: 20 });
  assert.deepEqual(est.need, { DI: 26, DO: 14, AI: 5, AO: 2 });
  assert.deepEqual(est.withSpare, { DI: 32, DO: 17, AI: 6, AO: 3 }, '⌈26·1,2⌉ = ⌈31,2⌉ = 32; ⌈16,8⌉ = 17; ⌈6⌉ = 6; ⌈2,4⌉ = 3');
  assert.deepEqual(est.cards, { DI: 2, DO: 2, AI: 1, AO: 1 });
  assert.deepEqual(est.installed, { DI: 32, DO: 32, AI: 8, AO: 4 });
  assert.ok(Math.abs(est.spareReal.DI - (6 / 32) * 100) < 1e-9);
  assert.deepEqual(est.unknown, ['yok']);
  assert.equal(est.rows.length, 3);
  assert.equal(est.total.cards, 6);
  // tam sayıda yedek kayan nokta hatasıyla bir kanal fazla vermez: 10 · 1,1 = 11
  assert.equal(S.estimateIO([{ counts: { DI: 10 }, qty: 1 }], { spare: 10 }).withSpare.DI, 11);
  const z = S.estimateIO([], { spare: 0, cardSizes: { DI: 32 } });
  assert.equal(z.total.cards, 0); assert.equal(z.cardSizes.DI, 32);
  const t = S.estimateTable(est);
  assert.deepEqual(t[0], ['Tipik', 'Adet', 'DI', 'DO', 'AI', 'AO']);
  assert.ok(t.some((r) => r[0] === 'Kart sayısı' && r[2] === 2));
});

test('çizimden sayım: şema ana işlevleri ve tek hat sembolleri tekilleştirilir', () => {
  const doc = new CadDocument();
  for (const s of SCHEM_SYMBOLS) ensureSymbolBlock(doc, s.name);
  doc.addEntities('ekle', [
    INS('VC_MOTOR_SEMA', 10, 10, { DT: '-M1' }), INS('VC_MOTOR', 100, 10, { DT: '-M1' }), // aynı cihaz iki gösterim
    INS('VC_MOTOR', 200, 10, { DT: '-M2' }),
    INS('VC_BOBIN', 10, 100, { DT: '-K1' }), INS('VC_KONTAK_NO', 30, 100, { DT: '-K1' }),
    INS('VC_BOBIN', 60, 100), // DT'siz: bir kez sayılır
    INS('VC_LAMBA', 10, 200, { DT: '-P1' }), INS('VC_BUTON_NO', 40, 200, { DT: '-S1' }),
    INS('VC_PRIZ_TOPRAKLI', 300, 300), // tipiği yok
  ]);
  const c = S.countFromDrawing(doc);
  const q = Object.fromEntries(c.items.map((x) => [x.id, x.qty]));
  assert.deepEqual(q, { 'motor-dol': 2, contactor: 2, lamp: 1, pushbutton: 1 });
  assert.ok(c.unmatched >= 1);
  const est = S.estimateIO(c.items, { spare: 0 });
  assert.deepEqual(est.need, { DI: 2 * 2 + 2 * 1 + 1, DO: 2 + 2 + 1, AI: 0, AO: 0 });
  // modelle karşılaştırma ve atanmamış cihazlar
  let m = P.emptyModel();
  m = P.addStation(m, { name: 'A1' });
  m = P.addCard(m, m.stations[0].uid, { kind: 'DI', channels: 16 });
  m = P.setPoint(m, { card: m.cards[0].uid, ch: 0 }, { symbol: 'M1_RUN', device: '-M1' });
  const cmp = S.compareWithModel(est, m);
  assert.deepEqual(cmp.DI, { need: 7, withSpare: 7, installed: 16, used: 1, short: 0 });
  assert.equal(cmp.DO.short, 5);
  const un = S.unassignedDevices(doc, m).map((u) => u.full).sort();
  assert.deepEqual(un, ['-K1', '-M2', '-P1', '-S1']);
  assert.deepEqual(S.unassignedDevices(doc, P.emptyModel()), [], 'kartsız modelde denetim yok');
});
