// Klemens / fiş (src/terminals.js), kablo damarları (src/cables.js) ve tel numaralama (src/wirenum.js)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSchemNet } from '../src/schemnet.js';
import { collectStrips, terminalRows, planTerminalNumbers, terminalAttrChanges, terminalFindings, plugGender, stripSummary } from '../src/terminals.js';
import {
  parseCableType, defaultCores, parseCoreList, coresText, collectCables, cableUsage, autoAssign, wireCableChanges, cableRows, coreRows,
  cableFindings, cableDefEntity, ensureCableBlock, cableEnds,
} from '../src/cables.js';
import { planWireNumbers, wireNumberChanges, wireRows, wireFindings, formatNo, normalizeOptions, labelEntity, WNO_LAYER } from '../src/wirenum.js';
import { schemModel, schemRows } from '../src/schemrules.js';
import { setAttr, pinChanges } from '../src/devices.js';
import { getTag } from '../src/devtag.js';
import { makeProject, page1, page2, INS, LN } from './schemnet-fixture.js';

let nid = 5e6;
const newId = () => ++nid;
const applyPer = (per, label = 'test') => { for (const [d, ch] of per) d.commit(label, ch); };

// ---------------------------------------------------------------- klemens

test('klemens dizisi: numara, iç / dış bağlantı, potansiyel, tür; plan satırları', () => {
  const { doc } = makeProject();
  const sn = buildSchemNet(doc);
  const strips = collectStrips(sn);
  assert.equal(strips.length, 1);
  const s = strips[0];
  assert.equal(s.full, '=KUM-X1');
  assert.deepEqual(s.terminals.map((t) => t.no), ['1', '2']);
  const [t1, t2] = s.terminals;
  // varsayılan: üst ("1") iç, alt ("2") dış — klemens 1'in üstü L1 tanımı + -K1:3, altı -S1:3
  assert.equal(t1.inner, '-K1:3', 'kablo yokken üst uç iç');
  assert.equal(t1.outer, '-S1:3');
  assert.equal(t1.potential, 'L1'); assert.equal(t1.kind, 'L');
  assert.equal(t2.kind, 'PE'); assert.equal(t2.outer, 'PE');
  const rows = terminalRows(strips);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].strip, '=KUM-X1'); assert.equal(rows[0].kind, 'Faz'); assert.equal(rows[0].page, '3'); assert.equal(rows[0].address, '/3.1');
  assert.deepEqual(Object.keys(rows[0]).filter((k) => ['strip', 'no', 'inner', 'outer', 'cable', 'core', 'page'].includes(k)).length, 7, 'klemens-plani.vform alanları');
  const sum = stripSummary(strips);
  assert.equal(sum[0].terminals, 2); assert.equal(sum[0].numbers, '1 2');
});

test('klemens numaralama, öznitelik yazımı, köprü / fiş / seviye bulguları', () => {
  const p1 = page1();
  // üçüncü, numarasız klemens
  p1.push(INS('VC_KLEMENS', 250, 235, { DT: '-X1' }));
  const { doc, pd1 } = makeProject(p1);
  let sn = buildSchemNet(doc);
  let s = collectStrips(sn)[0];
  const miss = planTerminalNumbers(s, { mode: 'missing' });
  assert.deepEqual(miss.map((p) => p.bn), ['3']);
  const all = planTerminalNumbers(s, { start: 10 });
  assert.deepEqual(all.map((p) => p.bn), ['10', '11', '12'], 'konum sırasıyla (soldan sağa)');
  applyPer(pinChanges(miss));
  sn = buildSchemNet(doc);
  s = collectStrips(sn)[0];
  assert.deepEqual(s.terminals.map((t) => t.no), ['1', '2', '3']);
  // köprü tekil → bilgi; fiş pin sayısı dışı; geçersiz seviye
  const t3 = s.terminals[2].fn;
  applyPer(terminalAttrChanges([t3], { bridge: 'B', level: 'x', plug: 'D', pinCount: '2' }));
  sn = buildSchemNet(doc);
  s = collectStrips(sn)[0];
  assert.equal(s.plug, 'f');
  assert.equal(s.pinCount, 2);
  const f = terminalFindings([s], sn).map((x) => x.code);
  assert.ok(f.includes('KLM.KOPRUTEK'));
  assert.ok(f.includes('KLM.FISPIN'), 'pin 3 > 2');
  assert.ok(f.includes('KLM.SEVIYE'));
  const e3 = pd1.items.get(t3.id).e;
  assert.equal(getTag(e3, 'FIS'), 'D'); assert.equal(getTag(e3, 'KOPRU'), 'B');
  // silme ("") ve dokunmama (undefined)
  applyPer(terminalAttrChanges([t3], { bridge: '', level: undefined }));
  assert.equal(getTag(pd1.items.get(t3.id).e, 'KOPRU'), null);
  assert.equal(getTag(pd1.items.get(t3.id).e, 'SEVIYE'), 'x');
  assert.equal(plugGender('erkek'), 'm'); assert.equal(plugGender('Dişi'), 'f'); assert.equal(plugGender(''), '');
  // PE klemensi (KTUR=PE) L1 potansiyelinde → uyarı
  const t1 = s.terminals[0].fn;
  applyPer(terminalAttrChanges([t1], { kind: 'PE' }));
  sn = buildSchemNet(doc);
  assert.ok(terminalFindings(collectStrips(sn), sn).some((x) => x.code === 'KLM.PETUR'));
});

// ---------------------------------------------------------------- kablo

test('kablo tipi ayrıştırma ve HD 308 damar renkleri', () => {
  assert.deepEqual(parseCableType('H05VV-F 5G1,5'), { n: 5, cs: 1.5, pe: true, shield: false, pairs: 0 });
  assert.deepEqual(parseCableType('NYY-J 4x16'), { n: 4, cs: 16, pe: true, shield: false, pairs: 0 }, '-J eki yeşil-sarılı');
  assert.deepEqual(parseCableType('NYY-O 3x2,5'), { n: 3, cs: 2.5, pe: false, shield: false, pairs: 0 });
  assert.equal(parseCableType('LiYCY 7x0,75').shield, true);
  assert.equal(parseCableType('2x2x0,5').n, 4);
  assert.equal(parseCableType('bilinmeyen'), null);
  assert.deepEqual(defaultCores({ n: 5, pe: true, cs: 1.5 }).map((c) => c.id), ['GNYE', 'BU', 'BN', 'BK', 'GY']);
  assert.deepEqual(defaultCores({ n: 3, pe: false }).map((c) => c.color), ['BN', 'BK', 'GY']);
  assert.deepEqual(defaultCores({ n: 5, pe: false }).map((c) => c.id), ['BU', 'BN', 'BK', 'GY', 'BK2'], 'yinelenen renk tekil kimlik');
  const seven = defaultCores({ n: 7, pe: true, shield: true });
  assert.deepEqual(seven.map((c) => c.id), ['1', '2', '3', '4', '5', '6', 'GNYE', 'SH']);
  assert.equal(seven[6].role, 'PE'); assert.equal(seven[7].role, 'SH'); assert.equal(seven[0].role, '');
  const m = parseCoreList('BN, siyah, gri, mavi, yeşil-sarı');
  assert.deepEqual(m.map((c) => [c.id, c.role]), [['BN', 'L'], ['BK', 'L'], ['GY', 'L'], ['BU', 'N'], ['GNYE', 'PE']]);
  assert.equal(coresText({ n: 5, pe: true, cs: 1.5 }), '5G1,5');
});

test('kablo: tanım, otomatik damar ataması, kablo listesi, damar planı, uçlar', () => {
  const { doc, pd1 } = makeProject();
  ensureCableBlock(doc);
  const w = cableDefEntity(60, 220, { dt: '-W1', type: 'H05VV-F 3G1,5', length: '12,5' }, 10, setAttr);
  pd1.commit('kablo', [{ id: newId(), before: null, after: w }]);
  let M = schemModel(doc);
  assert.equal(M.cables.length, 1);
  const c = M.cables[0];
  assert.equal(c.full, '=KUM-W1'); assert.equal(c.length, 12.5); assert.equal(c.cores.length, 3);
  // W2 (L1: -X1:1 → -S1:3) ve W8 (PE) kabloya
  const w2 = M.sn.wires.find((x) => x.sheet === 'P1' && x.pts[0][1] === 230 && x.pts[0][0] === 40);
  const w8 = M.sn.wires.find((x) => x.sheet === 'P1' && x.pts[0][0] === 150);
  const { assign, overflow } = autoAssign(c, [w2, w8]);
  assert.equal(overflow.length, 0);
  assert.equal(assign.get(w8), 'GNYE', 'PE → yeşil-sarı');
  assert.equal(assign.get(w2), 'BN', 'L → ilk faz damarı (mavi nötre ayrılır)');
  applyPer(wireCableChanges(assign, c.uid));
  M = schemModel(doc);
  const u = M.usage.get(M.cables[0]);
  assert.equal(u.wires.length, 2);
  assert.deepEqual([...u.cores.keys()].sort(), ['BN', 'GNYE']);
  const rows = schemRows(M);
  const cr = rows.cables[0];
  assert.equal(cr.dt, '=KUM-W1'); assert.equal(cr.type, 'H05VV-F 3G1,5'); assert.equal(cr.cores, '3G1,5 (2/3)'); assert.equal(cr.free, 1);
  assert.equal(cr.from, '-X1'); assert.equal(cr.to, '-S1, PE', 'teller yukarıdan aşağı: klemens kaynak');
  assert.deepEqual(cableEnds(M.sn, u), { from: '-X1', to: '-S1, PE' });
  const cores = rows.cablecores.filter((r) => r.cable === '=KUM-W1');
  assert.equal(cores.length, 3);
  assert.equal(cores.find((r) => r.core === 'GNYE').potential, 'PE');
  assert.equal(cores.find((r) => r.core === 'BU').used, '');
  // klemens planı kablo / damar sütunları (dış taraf: kablo atanan alt uç)
  const t = rows.terminals.find((r) => r.no === '1');
  assert.equal(t.cable, '=KUM-W1'); assert.equal(t.core, 'BN'); assert.equal(t.outer, '-S1:3');
  // tel listesinde kablo
  assert.equal(rows.wires.find((r) => r.uid === w8.uid).core, 'GNYE');
  // atama kaldırma
  applyPer(wireCableChanges(new Map([[w8, null]]), null));
  assert.equal(pd1.items.get(w8.id).e._wire.cable, undefined);
  assert.equal(pd1.items.get(w8.id).e._wire.color, 'BK', 'öteki tel verisi korunur');
});

test('kablo bulguları: yanlış damar, yeşil-sarı kuralı, yetersiz damar, eksik kablo, tipsiz ve boş kablo', () => {
  const { doc, pd1 } = makeProject();
  const wA = cableDefEntity(60, 220, { dt: '-W1', type: 'NYY-O 2x1,5' }, 10, setAttr);
  const wB = cableDefEntity(60, 120, { dt: '-W2' }, 10, setAttr);
  pd1.commit('kablo', [{ id: newId(), before: null, after: wA }, { id: newId(), before: null, after: wB }]);
  let M = schemModel(doc);
  const cA = M.cables.find((x) => x.dt === '-W1');
  const ws = M.sn.wires.filter((x) => x.sheet === 'P1');
  const L = ws.find((x) => x.pts[0][1] === 230 && x.pts[0][0] === 40);
  const PEw = ws.find((x) => x.pts[0][0] === 150);
  const A1 = ws.find((x) => x.pts[0][1] === 205 && x.pts[0][0] === 40);
  // PE'yi mavi damara, iki ayrı sinyali aynı damara, bir teli olmayan damara, bir teli olmayan kabloya
  applyPer(wireCableChanges(new Map([[PEw, 'BU']]), cA.uid));
  applyPer(wireCableChanges(new Map([[L, 'BN'], [A1, 'BN']]), cA.uid));
  const W6 = ws.find((x) => x.pts[0][0] === 100 && x.pts[0][1] === 205);
  applyPer(wireCableChanges(new Map([[W6, 'XX']]), cA.uid));
  const W9 = M.sn.wires.find((x) => x.sheet === 'P2' && x.pts[0][1] === 265);
  applyPer(wireCableChanges(new Map([[W9, '1']]), 'yokkablo'));
  M = schemModel(doc);
  const f = cableFindings(M.sn, M.cables, M.usage);
  const c = f.map((x) => x.code);
  assert.ok(c.includes('KBL.PERENK'), 'PE mavi damarda');
  assert.ok(c.includes('KBL.DAMARCIFT'));
  assert.ok(c.includes('KBL.DAMARYOK'));
  assert.ok(c.includes('KBL.KABLOYOK'));
  assert.ok(c.includes('KBL.DAMARYETMEZ'), '4 sinyal, 2 damar');
  assert.ok(c.includes('KBL.TIPYOK'), '-W2 tipsiz');
  assert.ok(c.includes('KBL.BOS'), '-W2 boş');
  // yeşil-sarı damar L potansiyelinde
  const { doc: d2, pd1: q1 } = makeProject();
  const k = cableDefEntity(60, 220, { dt: '-W5', type: '3G1,5' }, 10, setAttr);
  q1.commit('kablo', [{ id: newId(), before: null, after: k }]);
  let M2 = schemModel(d2);
  const L2 = M2.sn.wires.find((x) => x.sheet === 'P1' && x.pts[0][1] === 230 && x.pts[0][0] === 40);
  applyPer(wireCableChanges(new Map([[L2, 'GNYE']]), M2.cables[0].uid));
  M2 = schemModel(d2);
  assert.ok(cableFindings(M2.sn, M2.cables, M2.usage).some((x) => x.code === 'KBL.PERENK' && /yeşil-sarı GNYE damarı L1/.test(x.message)));
  // DT ile başvuru (UID yoksa) çözülür
  const M3 = schemModel(d2);
  assert.equal(M3.cableOf(M3.sn.byWire.get(L2.key)).cable, '=KUM-W5');
});

// ---------------------------------------------------------------- tel numaralama

test('tel numaralama: sıralı, sayfa/sütun, potansiyel şemaları; korunan numaralar', () => {
  const { doc } = makeProject();
  let sn = buildSchemNet(doc);
  const seq = planWireNumbers(sn, { scheme: 'sequential' });
  const nums = [...seq.numbers.values()];
  assert.deepEqual(nums, ['1', '2', '3', '4', '5', '6', '7'], '7 telli sinyal, konum sırasıyla');
  assert.equal(seq.wires.size, 10);
  const pg = planWireNumbers(sn, { scheme: 'page' });
  assert.deepEqual([...pg.numbers.values()], ['3.1.1', '3.1.2', '3.1.3', '3.1.4', '3.2.1', '3.3.1', '4.4.1'], 'sayaç sayfa + sütunda yeniden başlar');
  const pot = planWireNumbers(sn, { scheme: 'potential' });
  assert.deepEqual([...pot.numbers.values()], ['L1', 'L1', 'L1', 'N', 'L1', 'PE', '1'], 'adlı potansiyel adını alır; adsız sıralı');
  const pot2 = planWireNumbers(sn, { scheme: 'potential', format: '{POT}.{n}' });
  assert.deepEqual([...pot2.numbers.values()], ['L1.1', 'L1.2', 'L1.3', 'N.1', 'L1.4', 'PE.1', '1']);
  assert.equal(formatNo('{S}-{C}{R}/{N}', { S: 3, C: 2, R: 'B', N: 7 }), '3-2B/7');
  assert.equal(normalizeOptions({ scheme: 'yok', place: 'x', start: -3 }).scheme, 'sequential');
  // uygula: tel verisi + etiketler
  const { per, stats } = wireNumberChanges(sn, seq, { newId });
  assert.equal(stats.wires, 10); assert.equal(stats.labelsAdded, 10);
  applyPer(per);
  sn = buildSchemNet(doc);
  assert.equal(sn.wires.filter((w) => w.data?.no).length, 10);
  const labels = [...doc.layouts[0]._doc.items.values()].filter((it) => it.e._wno != null);
  assert.equal(labels.length, 8, "P1'de 8 tel etiketi");
  assert.ok(labels.every((it) => it.e.layer === WNO_LAYER && it.e.type === 'TEXT'));
  const vert = labels.find((it) => it.e.text === '2');
  assert.ok(Math.abs(vert.e.rotation - Math.PI / 2) < 1e-9, 'dikey telde 90°');
  // aynı plan yeniden: değişiklik yok
  const again = wireNumberChanges(sn, planWireNumbers(sn, { scheme: 'sequential' }), { newId });
  assert.equal(again.per.size, 0);
  // yeni tel + keep: eskiler korunur, yeni tel boş numarayı alır
  doc.layouts[1]._doc.commit('tel', [{ id: newId(), before: null, after: LN(300, 100, 300, 50) }]);
  sn = buildSchemNet(doc);
  const kp = planWireNumbers(sn, { scheme: 'sequential', keep: true });
  assert.equal(kp.kept, 7);
  const newSig = sn.signals.find((s) => s.wires.length && !s.wires[0].data?.no);
  assert.equal(kp.numbers.get(newSig), '8');
  // sinyal başına tek etiket: fazlalar silinir
  const one = wireNumberChanges(sn, kp, { newId, place: 'signal' });
  assert.equal(one.stats.labelsRemoved, 3, 'çok telli sinyallerin fazla etiketleri');
  assert.equal(one.stats.labelsAdded, 1);
  // etiket yok: hepsi silinir
  const none = wireNumberChanges(sn, kp, { newId, place: 'none' });
  assert.equal(none.stats.labelsRemoved, 10);
  assert.equal(labelEntity(sn.wires[0], 'X', 2).textHeight, 2);
});

test('tel listesi ve tel numarası bulguları', () => {
  const { doc } = makeProject();
  let sn = buildSchemNet(doc);
  applyPer(wireNumberChanges(sn, planWireNumbers(sn, { scheme: 'sequential' }), { newId }).per);
  sn = buildSchemNet(doc);
  const rows = wireRows(sn);
  assert.equal(rows.length, 10);
  const r2 = rows.find((r) => r.from === '-X1:1' && r.to === '-S1:3');
  assert.equal(r2.no, '2'); assert.equal(r2.potential, 'L1'); assert.equal(r2.page, '3');
  const pe = rows.find((r) => r.potential === 'PE');
  assert.equal(pe.color, 'BK');
  assert.deepEqual(wireFindings(sn), []);
  // elle aynı numara farklı potansiyelde + numarasız tel + sinyalde karışık numara
  const w = sn.wires.find((x) => x.potential?.name === 'PE');
  const it = w.doc.items.get(w.id);
  w.doc.commit('elle', [{ id: w.id, before: structuredClone(it.e), after: { ...structuredClone(it.e), _wire: { ...it.e._wire, no: '1' } } }]);
  const w5 = sn.wires.find((x) => x.signal === sn.wires.find((y) => y.data?.no === '1').signal && x !== sn.wires.find((y) => y.data?.no === '1'));
  const it5 = w5.doc.items.get(w5.id);
  w5.doc.commit('elle', [{ id: w5.id, before: structuredClone(it5.e), after: { ...structuredClone(it5.e), _wire: { no: '' } } }]);
  sn = buildSchemNet(doc);
  const c = wireFindings(sn).map((x) => x.code);
  assert.ok(c.includes('TEL.NOCIFT'));
  assert.ok(c.includes('TEL.NOYOK'));
  doc.layouts[0]._doc.commit('elle', [{ id: w5.id, before: structuredClone(w5.doc.items.get(w5.id).e), after: { ...structuredClone(w5.doc.items.get(w5.id).e), _wire: { no: '99' } } }]);
  sn = buildSchemNet(doc);
  assert.ok(wireFindings(sn).some((x) => x.code === 'TEL.SINYALNO'));
});
