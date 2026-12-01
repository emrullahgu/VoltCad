// Şema ağı (src/schemnet.js): pin düzeyi bağlantı, sinyal / potansiyel, kesinti noktaları, köprüler, bulgular
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSchemNet, netFindings, potentialRows, inferPotType, normColor, normalizeSettings, settingsDiffer, layerMatcher, isWire, wirePoints,
  otherRefs, wireEnds, POT_TYPES,
} from '../src/schemnet.js';
import { schemModel, schemFindings, SCHEMNET_PACK, ALL_CODES } from '../src/schemrules.js';
import { evaluate, registerPack, unregisterPack } from '../src/rules.js';
import { makeProject, page1, page2, INS, LN, PL, POTDEF, wireAt } from './schemnet-fixture.js';

const sigOf = (sn, ref) => sn.signals.find((s) => s.pins.some((p) => p.ref === ref));
const codes = (list) => list.map((f) => f.code);

test('potansiyel türü, renk kodu, ayarlar ve katman deseni', () => {
  assert.equal(inferPotType('L1'), 'L'); assert.equal(inferPotType('L3'), 'L'); assert.equal(inferPotType('N'), 'N');
  assert.equal(inferPotType('PE'), 'PE'); assert.equal(inferPotType('PEN'), 'PEN'); assert.equal(inferPotType('24V'), 'DCP');
  assert.equal(inferPotType('L+'), 'DCP'); assert.equal(inferPotType('0V'), 'DCM'); assert.equal(inferPotType('M'), 'DCM');
  assert.equal(inferPotType('L-'), 'DCM'); assert.equal(inferPotType('230VAC'), 'L'); assert.equal(inferPotType('ALARM'), 'SIG'); assert.equal(inferPotType(''), '');
  assert.equal(normColor('Yeşil-sarı'), 'GNYE'); assert.equal(normColor('mavi'), 'BU'); assert.equal(normColor('bk'), 'BK'); assert.equal(normColor(''), '');
  assert.equal(normColor('GN/YE'), 'GNYE'); assert.equal(normColor('Kahverengi'), 'BN');
  const d = normalizeSettings(null);
  assert.ok(d.wireLayers.includes('E-KUMANDA')); assert.equal(d.transfer, true);
  assert.equal(settingsDiffer(d), false);
  const s = normalizeSettings({ tol: 0.2, transfer: false, potentials: [{ name: '24V', type: 'DCP' }, { name: '24v' }, { name: 'X', type: 'BOZUK', color: 'kırmızı' }], bozuk: 1 });
  assert.equal(s.potentials.length, 2, 'aynı ad (büyük/küçük harf) bir kez');
  assert.equal(s.potentials[1].type, 'SIG'); assert.equal(s.potentials[1].color, 'RD'); assert.equal(s.bozuk, undefined);
  assert.ok(settingsDiffer(s));
  const m = layerMatcher(['E-TEL*', 'KUMANDA']);
  assert.ok(m('e-tel-24v')); assert.ok(m('KUMANDA')); assert.ok(!m('KUMANDA2'));
  assert.ok(isWire(LN(0, 0, 1, 0), layerMatcher(['E-KUMANDA'])));
  assert.ok(!isWire({ ...LN(0, 0, 1, 0), layer: 'DIGER' }, m));
  assert.ok(isWire({ ...LN(0, 0, 1, 0), layer: 'DIGER', _wire: { no: '1' } }, m), '_wire alanlı nesne her katmanda tel');
  assert.ok(!isWire({ ...LN(0, 0, 1, 0), _cref: 'img:x' }, layerMatcher(['E-KUMANDA'])), 'çapraz referans görüntüsü tel değil');
  assert.deepEqual(wirePoints({ type: 'LWPOLYLINE', flag: 1, vertices: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }] }).length, 4, 'kapalı çoklu çizgi kapanır');
  assert.ok(Object.keys(POT_TYPES).includes('DCM'));
});

test('çok sayfalı şema: sinyaller, potansiyeller, T bağlantısı, kesinti noktası, aktarım', () => {
  const { doc } = makeProject();
  const sn = buildSchemNet(doc);
  assert.equal(sn.pins.length, 15);
  assert.equal(sn.wires.length, 10);
  // L1: tanım + W1 + W5 (T) → -X1:1 üst ve -K1:3 aynı sinyalde
  const s1 = sigOf(sn, '-K1:3');
  assert.ok(s1.pins.some((p) => p.ref === '-X1:1'), 'T bağlantısı (W5 ucu W1 üzerinde)');
  assert.equal(s1.name, 'L1');
  assert.equal(s1.defs.length, 1);
  // klemens ve buton potansiyel aktarır, bobin aktarmaz
  const L1 = s1.potential;
  assert.equal(L1.name, 'L1'); assert.equal(L1.type, 'L'); assert.equal(L1.signals.length, 4);
  assert.equal(sigOf(sn, '-K1:A1').potential, L1, 'klemens + buton üzerinden L1');
  assert.equal(sigOf(sn, '-H1:X1').potential, L1, 'kontak üzerinden L1');
  const N = sigOf(sn, '-K1:A2').potential;
  assert.notEqual(N, L1, 'bobin potansiyel aktarmaz');
  assert.equal(N.name, 'N'); assert.equal(N.type, 'N');
  // kesinti noktası iki sayfayı birleştirir (sinyal düzeyinde de)
  const sN = sigOf(sn, '-K1:A2');
  assert.ok(sN.pins.some((p) => p.ref === '-H1:X2'), 'W7 T bağlantısı (W4 üzerinde)');
  assert.equal(sN.pins.filter((p) => p.ref === '↯N').length, 2, 'iki sayfadaki kesinti noktaları aynı sinyalde');
  assert.ok(sN.wires.some((w) => w.sheet === 'P2'), 'P2 teli de aynı sinyalde');
  // PE sembolü PE potansiyeli tanımlar; klemens üst ucu (boş) da aktarımla PE
  const pe = sigOf(sn, 'PE').potential;
  assert.equal(pe.name, 'PE'); assert.equal(pe.type, 'PE');
  assert.equal(pe.signals.length, 2);
  // boşta tel adsız ayrı potansiyel
  const rows = potentialRows(sn);
  assert.equal(rows.length, 4);
  assert.deepEqual(rows.map((r) => r.name), ['L1', 'N', 'PE', '']);
  assert.equal(rows[0].address, '/3.1');
  // uç başvuruları ve tel uçları
  const k3 = sn.pins.find((p) => p.ref === '-K1:3');
  assert.deepEqual(otherRefs(sn, k3), ['-X1:1']);
  const w2 = sn.wires.find((w) => w.pts[0][1] === 230 && w.sheet === 'P1');
  assert.deepEqual(wireEnds(sn, w2), ['-X1:1', '-S1:3']);
  const w1 = sn.wires.find((w) => w.pts[0][1] === 260 && w.pts[0][0] === 40 && w.sheet === 'P1');
  assert.deepEqual(wireEnds(sn, w1), ['L1', '-X1:1'], 'potansiyel tanım noktası uç olarak görünür');
});

test('bulgular: açık uç, boşta tel ucu, PE rengi; kural paketi ve MESAJLAR şeması', () => {
  const { doc } = makeProject();
  const all = schemFindings(doc);
  const c = codes(all);
  assert.equal(c.filter((x) => x === 'SCHEM.TELUCU').length, 2, 'boşta telin iki ucu');
  const open = all.filter((f) => f.code === 'SCHEM.ACIKUC');
  assert.equal(open.length, 1);
  assert.equal(open[0].severity, 'info', 'klemens ucunun boş olması bilgi düzeyinde');
  assert.match(open[0].message, /-X1:2/);
  const pec = all.filter((f) => f.code === 'SCHEM.PERENK');
  assert.equal(pec.length, 1);
  assert.match(pec[0].message, /PE potansiyelinde renk BK/);
  assert.ok(!c.includes('SCHEM.KISADEVRE'));
  // paket: tüm kodlar tekil, kural motoru bulguları şemaya göre normalleştirir
  assert.equal(new Set(ALL_CODES.map((x) => x.code)).size, ALL_CODES.length);
  assert.equal(SCHEMNET_PACK.id, 'schemnet');
  registerPack(SCHEMNET_PACK);
  try {
    const r = evaluate({ doc }, { packs: ['schemnet'] });
    assert.ok(r.findings.length >= 4);
    const f = r.findings.find((x) => x.code === 'SCHEM.PERENK');
    assert.equal(f.pack, 'schemnet'); assert.equal(f.source, 'schem'); assert.equal(f.severity, 'error');
    assert.ok(f.refs.uids.length === 1 && f.refs.ents[0].sheet === 'P1');
    assert.match(f.clause, /IEC 60445/);
    // kararlı kimlik
    const r2 = evaluate({ doc }, { packs: ['schemnet'] });
    assert.deepEqual(r2.findings.map((x) => x.id).sort(), r.findings.map((x) => x.id).sort());
    assert.deepEqual(r.errors, []);
  } finally { unregisterPack('schemnet'); }
});

test('kısa devre: iki farklı potansiyel tanımı aynı ağda; aynı ad ayrı parçalarda; köprülenmiş bobin', () => {
  const p1 = page1();
  // L1 tanımının teline N tanımı da bağlanır → kısa devre
  p1.push(POTDEF(40, 245, 'L2'));
  const { doc } = makeProject(p1);
  let f = netFindings(buildSchemNet(doc));
  const sh = f.filter((x) => x.code === 'SCHEM.KISADEVRE');
  assert.equal(sh.length, 1);
  assert.match(sh[0].message, /L1 ↔ L2/);
  assert.equal(sh[0].refs.ents.length, 2);
  // aynı adlı iki ayrı parça (bağlı değil) → bilgi
  const q = page2();
  q.push(POTDEF(300, 200, 'L1'), LN(300, 200, 300, 150), INS('VC_LAMBA', 300, 145, { DT: '-H9' }), LN(300, 140, 300, 120), INS('VC_PE', 300, 115));
  // bobin uçlarını kısa devre eden tel
  q.push(INS('VC_BOBIN', 360, 200, { DT: '-K9' }), PL([[360, 205], [380, 205], [380, 195], [360, 195]]));
  const { doc: d2 } = makeProject(page1(), q);
  f = netFindings(buildSchemNet(d2));
  assert.equal(f.filter((x) => x.code === 'SCHEM.AYNIAD').length, 1);
  const by = f.filter((x) => x.code === 'SCHEM.KOPRULU');
  assert.equal(by.length, 1);
  assert.match(by[0].message, /-K9/);
});

test('aktarım ayarı: kapalıyken kontak potansiyel aktarmaz; klemens köprüsü potansiyel birleştirir', () => {
  const { doc } = makeProject();
  doc.vcSchemnet = { transfer: false };
  let sn = buildSchemNet(doc);
  assert.notEqual(sigOf(sn, '-K1:A1').potential, sigOf(sn, '-K1:3').potential, 'buton aktarmaz');
  assert.equal(sigOf(sn, '-S1:3').potential, sigOf(sn, '-K1:3').potential, 'klemens yine aktarır');
  delete doc.vcSchemnet;
  // köprü: -X1:1 (L1) ile -X1:2 (PE) köprülenirse kısa devre
  const p1 = page1();
  const t1 = p1.find((e) => e.name === 'VC_KLEMENS' && e.attribs.some((a) => a.tag === 'BN' && a.text === '1'));
  const t2 = p1.find((e) => e.name === 'VC_KLEMENS' && e.attribs.some((a) => a.tag === 'BN' && a.text === '2'));
  t1.attribs.push({ type: 'ATTRIB', tag: 'KOPRU', text: 'A' }); t2.attribs.push({ type: 'ATTRIB', tag: 'KOPRU', text: 'a' });
  const { doc: d2 } = makeProject(p1);
  sn = buildSchemNet(d2);
  assert.equal(sigOf(sn, '-K1:3').potential, sigOf(sn, 'PE').potential);
  const all = schemFindings(d2);
  assert.ok(codes(all).includes('SCHEM.KISADEVRE'));
  assert.ok(codes(all).includes('KLM.KOPRUPOT'), 'köprü kaynaklı olduğu da bildirilir');
});

test('model alanındaki teller ve semboller; tolerans; kesişen teller bağlantı değil', () => {
  const { doc } = makeProject([], []);
  doc.addEntities('ekle', [
    INS('VC_BOBIN', 0, 0, { DT: '-K5' }),
    LN(0, 5.2, 0, 20), // ucu 0,2 uzakta (tolerans 0,05 × 10 = 0,5 içinde)
    LN(-10, 10, 10, 10), // W1'i keser (köşe paylaşmaz) → bağlantı değil
    LN(0, -5, 0, -20),
  ]);
  const sn = buildSchemNet(doc);
  const a1 = sigOf(sn, '-K5:A1');
  assert.equal(a1.wires.length, 1, 'kesişen tel ayrı');
  assert.equal(sn.signals.filter((s) => s.wires.length).length, 3);
  doc.vcSchemnet = { tol: 0.1 };
  const sn2 = buildSchemNet(doc);
  assert.equal(sigOf(sn2, '-K5:A1').wires.length, 0, 'küçük toleransta uç bağlanmaz');
});
