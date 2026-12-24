// Pano yerleşimi v1 (src/cabinet.js): jenerik ölçü paketi, ray dizme, geometri, çakışma, kanal doluluğu, muhafaza seçimi,
// IEC 61439 anma kontrolleri, ön görünüş ve kural paketi. Beklenen değerler yorumlarda elle hesaplanmıştır.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  genericCabinetPackage, genericRecords, enclosureOf, ductOf, manualEnclosure, coresOf, wireOd, terminalWidth, mccbTypical,
  parseIP, parseIK, ipBasicOk, rdfFor, ipkFactor, normalizeCabinet, panelRating, devicesFromPanel, buildLayout, packRail,
  layoutCabinet, detectClashes, ductFill, depthCheck, selectEnclosure, ratingCheck, cabinetThermal, analyzeCabinet,
  legendRows, bomRows, bomCsv, blockName, frontViewEntities, frontViewSvg, summaryLines, cabinetRulePack, FORMS, FINDING_CODES, LAYERS, DEFAULTS,
} from '../src/cabinet.js';
import { CatalogStore, validateRecord } from '../src/catalog.js';
import { examplePanel, computePanel, computeProject } from '../src/panel.js';
import { evaluate } from '../src/rules.js';

const near = (a, b, tol = 1e-6, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} beklenen ${b}, bulunan ${a}`);
const dev = (key, w, group = key, o = {}) => ({ key, tag: '-' + key, label: key, w, h: 90, d: 70, group, mount: 'rail', role: '', clearance: {}, wires: [], ...o });
const rail = (id, x0 = 0, x1 = 100, o = {}) => ({ id, kind: 'rail', role: '', y: 100 - id * 50, x0, x1, h: 90, ...o });

test('jenerik paket: data/catalog/generic/pano.json ile aynı, katalogda geçerli, üretici verisi yok', () => {
  const pkg = genericCabinetPackage();
  assert.deepEqual(JSON.parse(fs.readFileSync('data/catalog/generic/pano.json', 'utf8')), JSON.parse(JSON.stringify(pkg)));
  const st = new CatalogStore();
  const r = st.load('generic', pkg);
  assert.deepEqual(r.errors, []);
  for (const x of st.all()) {
    assert.ok(x.id.startsWith('gen-') && /jenerik/i.test(x.description) && x.manufacturer === null && x.source.typical === true, x.id);
    assert.deepEqual(validateRecord(x).errors, [], x.id);
  }
  const kinds = new Set(pkg.items.map((x) => x.kind));
  for (const k of ['ENCLOSURE', 'DUCT', 'RAIL', 'TERMINAL']) assert.ok(kinds.has(k), k);
  // muhafaza: plaka her yandan 35 mm içeride (tipik kabul), montaj türü
  const e = enclosureOf(st.get('gen-pano-duvar-600x800x250'));
  assert.deepEqual([e.W, e.H, e.D, e.mount, e.plate.W, e.plate.H], [600, 800, 250, 'wall', 530, 730]);
  assert.equal(enclosureOf(st.get('gen-pano-dikili-800x2000x500')).mount, 'floor');
  // kanal net kesiti: (40 − 4)·(60 − 4) = 2016 mm²
  const d = ductOf(st.get('gen-kanal-40x60'));
  assert.deepEqual([d.w, d.h, d.area], [40, 60, 2016]);
  assert.equal(st.get('gen-ray-th35-15').mech.H, 15);
  assert.equal(genericRecords().length, pkg.items.length);
  assert.equal(enclosureOf({ mech: { W: 0, H: 1, D: 1 } }), null);
  assert.equal(enclosureOf({ mech: { W: 800, H: 1800, D: 400 } }).mount, 'floor'); // montaj türü yoksa yükseklikten
});

test('yardımcılar: damar sayısı, iletken çapı, klemens genişliği, MCCB gövdesi', () => {
  assert.equal(coresOf('NYY 4x4'), 4); assert.equal(coresOf('NYM 3x2,5'), 3); assert.equal(coresOf('N2XH 5×16'), 5); assert.equal(coresOf('kablo'), null);
  assert.equal(wireOd(2.5), 3.6); assert.equal(wireOd(3), 4.4); // tablo: bir üst kesit
  near(wireOd(400), 1.6 * 20 + 1, 1e-9); // tablo dışı: 1,6·√S + 1
  assert.equal(terminalWidth(1.5), 5.2); assert.equal(terminalWidth(4), 6.2); assert.equal(terminalWidth(25), 16.2); assert.equal(terminalWidth(500), 27);
  assert.deepEqual(mccbTypical(100), [90, 130, 70]); assert.deepEqual(mccbTypical(400), [140, 255, 110]);
});

test('IP / IK kodları (IEC 60529 / IEC 62262) ve temel koruma (en az IP2X / IPXXB)', () => {
  assert.deepEqual(parseIP('ip54'), { ok: true, code: 'IP54', solid: 5, water: 4, add: null, sup: '' });
  assert.deepEqual(parseIP('IP2X'), { ok: true, code: 'IP2X', solid: 2, water: null, add: null, sup: '' });
  assert.equal(parseIP('IPXXB').add, 'B'); assert.equal(parseIP('IP65W').sup, 'W');
  for (const bad of ['IP7', 'IP74', 'P54', 'IP5', '54']) assert.equal(parseIP(bad).ok, false, bad);
  assert.equal(ipBasicOk(parseIP('IP20')), true); assert.equal(ipBasicOk(parseIP('IP10')), false);
  assert.equal(ipBasicOk(parseIP('IP1XB')), true); assert.equal(ipBasicOk(parseIP('IPXXA')), false); assert.equal(ipBasicOk(parseIP('IPXXD')), true);
  assert.equal(ipBasicOk(parseIP('zz')), null);
  assert.deepEqual(parseIK('ik08'), { ok: true, code: 'IK08', level: 8 });
  assert.equal(parseIK('IK11').ok, false); assert.equal(parseIK('IK8').ok, false);
});

test('RDF tabloları (IEC 61439-2 / -3 Tablo 101) ve Ipk tepe katsayısı (IEC 61439-1 Tablo 7)', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6, 9, 10, 40].map((n) => rdfFor(n)), [1, 0.9, 0.9, 0.8, 0.8, 0.7, 0.7, 0.6, 0.6]);
  assert.deepEqual([1, 2, 4, 6, 10].map((n) => rdfFor(n, '61439-3')), [1, 0.8, 0.7, 0.6, 0.5]);
  assert.equal(rdfFor(0), 1);
  assert.deepEqual([4, 5, 5.1, 10, 15, 20, 30, 50, 80].map((I) => ipkFactor(I).n), [1.5, 1.5, 1.7, 1.7, 2.0, 2.0, 2.1, 2.1, 2.2]);
  assert.equal(ipkFactor(12).cos, 0.3);
});

test('durum ve anma alanları: normalizeCabinet / panelRating (tembel, eski panolar etkilenmez)', () => {
  const c = normalizeCabinet({});
  assert.equal(c.mode, 'auto'); assert.equal(c.settings.moduleW, 17.5); assert.equal(c.settings.reserve, 0.2); assert.deepEqual(c.pins, {}); assert.equal(c.report, false);
  assert.equal(normalizeCabinet({ enclosureId: 'x' }).mode, 'catalog');
  assert.equal(normalizeCabinet({ settings: { reserve: 0 } }).settings.reserve, 0);
  const pn = examplePanel();
  assert.equal(pn.iec61439, undefined);
  const r = panelRating(pn);
  assert.equal(pn.iec61439, r); assert.equal(r.rdfTable, '61439-2'); assert.equal(r.tcw, 1);
  r.IP = 'IP54';
  assert.equal(panelRating(pn).IP, 'IP54');
});

test('buildLayout: 600×800 muhafaza → 3 ray (elle hesap)', () => {
  // plaka 530×730; kenar 10; yatay kanal 40 (görünür genişlik); boşluk 20; sıra 90 → adım 20+90+20+40 = 170
  // üst kanal 680…720; raylar y = 680−20−45 = 615, 445, 275; dördüncü sıra 170 − 170 = 0 < 10 → sığmaz
  // ray x: 10 + 60 (dikey kanal) + 10 = 80 … 530 − 80 = 450 (370 mm)
  const L = buildLayout(manualEnclosure({ W: 600, H: 800, D: 250 }), {});
  assert.deepEqual(L.rails.map((r) => [r.y, r.x0, r.x1]), [[615, 80, 450], [445, 80, 450], [275, 80, 450]]);
  assert.deepEqual(L.ducts.map((d) => d.id), ['V1', 'V2', 'H0', 'H1', 'H2', 'H3']);
  assert.deepEqual(L.ducts.find((d) => d.id === 'H3'), { ...L.ducts.find((d) => d.id === 'H3'), x: 70, y: 170, w: 390, h: 40, below: 2 });
  assert.equal(L.free, 160);
  assert.deepEqual(L.errors, []);
  assert.equal(buildLayout(manualEnclosure({ W: 600, H: 800, D: 250 }), { settings: { rows: 2 } }).rails.length, 2);
  const tiny = buildLayout(manualEnclosure({ W: 150, H: 150, D: 100 }), {});
  assert.ok(tiny.errors.length >= 1 && tiny.rails.length === 0);
  // plaka bölgesi önce: yüksekliği 130 → y = 680 − 20 − 65 = 595; sonra raylar 595−65−20−40 = 470 → 470−20−45 = 405
  const P = buildLayout(manualEnclosure({ W: 600, H: 800, D: 250 }), { rowsSpec: [{ kind: 'plate', h: 130 }, { kind: 'rail', h: 90, repeat: true }] });
  assert.deepEqual(P.rails.map((r) => [r.kind, r.y]), [['plate', 595], ['rail', 405], ['rail', 235]]);
});

test('packRail: first-fit, grup bütünlüğü, yedek payı, bölme, sabitleme, klemens rayı', () => {
  const rails = [rail(0), rail(1)];
  // yedek %20: kapasite 80 mm. A(30)+B(30) rayda 60; C grubu (2×15=30) 60+30 = 90 > 80 → ray 2
  let r = packRail([dev('A', 30), dev('B', 30), dev('C1', 15, 'C'), dev('C2', 15, 'C')], rails, { reserve: 0.2 });
  assert.deepEqual(r.placed.map((p) => [p.key, p.rail, p.x]), [['A', 0, 0], ['B', 0, 30], ['C1', 1, 0], ['C2', 1, 15]]);
  near(r.spare, 1 - 90 / 200); assert.equal(r.reserveShort, false);
  // grup boşluğu 5 mm: A(30) | 5 | B(30) → 65
  r = packRail([dev('A', 30), dev('B', 30)], [rail(0)], { groupGap: 5 });
  assert.deepEqual(r.placed.map((p) => p.x), [0, 35]);
  // yedek sığmazsa yedeksiz; o da olmazsa grup öğe öğe bölünür; hiç sığmayan yerleşmez
  r = packRail([dev('A', 90)], [rail(0)], { reserve: 0.2 });
  assert.equal(r.placed[0].rail, 0); assert.equal(r.reserveShort, true);
  r = packRail([dev('A1', 60, 'A'), dev('A2', 60, 'A')], rails);
  assert.deepEqual(r.placed.map((p) => [p.key, p.rail, p.x]), [['A1', 0, 0], ['A2', 1, 0]]);
  r = packRail([dev('Z', 120)], rails);
  assert.deepEqual(r.unplaced.map((p) => p.key), ['Z']);
  // sabitleme: P, ray 1'de x = 40; serbest öğeler sabitlemenin sağından devam eder
  r = packRail([dev('P', 20), dev('Q', 20)], rails, { pins: { P: { rail: 1, x: 40 } } });
  assert.deepEqual(r.placed.map((p) => [p.key, p.rail, p.x]), [['P', 1, 40], ['Q', 0, 0]]);
  // plaka cihazı yalnız plaka bölgesine; klemens (role X) yalnız klemens rayına
  r = packRail([dev('M', 50, 'M', { mount: 'plate' }), dev('T', 10, 'X', { role: 'X' }), dev('F', 10)], [rail(0, 0, 100, { kind: 'plate' }), rail(1), rail(2, 0, 100, { role: 'X' })]);
  assert.deepEqual(r.placed.map((p) => [p.key, p.rail]), [['M', 0], ['T', 2], ['F', 1]]);
  // y: cihaz ray eksenine ortalanır
  assert.equal(r.placed.find((p) => p.key === 'F').y, 50 - 45);
});

test('çakışma denetimi: cihaz–cihaz, ray dışı, kanal, montaj açıklığı', () => {
  const L = buildLayout(manualEnclosure({ W: 600, H: 800, D: 250 }), {});
  const r0 = L.rails[0];
  const P = (key, x, o = {}) => ({ ...dev(key, 17.5), rail: 0, x: r0.x0 + x, y: r0.y - 45, ...o });
  let c = detectClashes(L, [P('A', 0), P('B', 17.5)]);
  assert.deepEqual(c, []); // bitişik: çakışma değil
  c = detectClashes(L, [P('A', 0), P('B', 10)]);
  assert.deepEqual(c.map((x) => [x.code, x.a, x.b]), [['CAKISMA', 'A', 'B']]);
  c = detectClashes(L, [P('A', 360)]); // 360 + 17,5 > 370
  assert.ok(c.some((x) => x.code === 'RAYDISI' && x.a === 'A'));
  // ray boyunca kaydırılmış ve 30 mm yükseltilmiş cihaz üst kanala (H0: 680…720) girer: 615−45+30+90 = 690 > 680
  c = detectClashes(L, [P('A', 0, { y: r0.y - 45 + 30 })]);
  assert.ok(c.some((x) => x.code === 'KANAL' && x.b === 'H0'));
  // açıklık: üstte 30 mm isteyen cihaz → 615+45+30 = 690 > 680 (kanal); yan yana iki cihazda yan açıklık
  c = detectClashes(L, [P('A', 0, { clearance: { t: 30 } })]);
  assert.deepEqual(c.map((x) => [x.code, x.b]), [['ACIKLIK', 'H0']]);
  c = detectClashes(L, [P('A', 0, { clearance: { r: 5 } }), P('B', 17.5)]);
  assert.deepEqual(c.map((x) => x.code), ['ACIKLIK']);
});

test('kanal doluluğu: Σ π·d²/4 ÷ A_net (güzergâh kabulü, elle hesap)', () => {
  const L = buildLayout(manualEnclosure({ W: 600, H: 800, D: 250 }), {});
  const r0 = L.rails[0], r2 = L.rails[2];
  // ray 1 solunda 3×2,5 mm² (d = 3,6): A = 3·π·3,6²/4 = 30,536 mm² → H1 ve V1; en alt kanal H3: büyük yan (sol) toplamı
  // ray 3 sağında 5×16 mm² (d = 7,6): A = 5·π·7,6²/4 = 226,82 mm² → yalnız H3'e (son sıra) sağ yan toplamı olarak
  const placed = [
    { ...dev('A', 17.5), rail: 0, x: r0.x0, y: r0.y - 45, wires: [{ S: 2.5, n: 3 }] },
    { ...dev('B', 52.5), rail: 2, x: r2.x1 - 52.5, y: r2.y - 45, wires: [{ S: 16, n: 5 }] },
  ];
  const f = Object.fromEntries(ductFill(L, placed).map((d) => [d.id, d]));
  const a1 = 3 * Math.PI * 3.6 ** 2 / 4, a2 = 5 * Math.PI * 7.6 ** 2 / 4;
  near(f.H1.Awires, a1, 1e-9); near(f.V1.Awires, a1, 1e-9); assert.equal(f.V2.Awires, 0); assert.equal(f.H2.Awires, 0);
  near(f.H3.Awires, a2, 1e-9); assert.equal(f.H3.n, 5);
  near(f.H3.fill, a2 / 2016, 1e-9); assert.equal(f.H3.status, 'ok');
  near(f.V1.fill, a1 / ((60 - 4) * (80 - 4)), 1e-9);
  // besleme iletkenleri sağ dikey kanalda; sınırlar
  const g = Object.fromEntries(ductFill(L, [{ ...dev('Q', 52.5), rail: 0, x: r0.x0, y: 0, wires: [{ S: 50, n: 5, feed: true }] }], { fillWarn: 0.1, fillMax: 0.15 }).map((d) => [d.id, d]));
  near(g.V2.Awires, 5 * Math.PI * 12.8 ** 2 / 4, 1e-9); // 643,4 mm² / 4256 = %15,1
  assert.equal(g.V2.status, 'over'); assert.equal(g.V1.n, 0);
  assert.equal(ductFill(L, [{ ...dev('Q', 52.5), rail: 0, x: r0.x0, y: 0, wires: [{ S: 50, n: 5, feed: true }] }], { fillWarn: 0.1, fillMax: 0.2 }).find((d) => d.id === 'V2').status, 'warn');
});

test('derinlik: plaka ofseti + ray + cihaz + kapı boşluğu', () => {
  const e = manualEnclosure({ W: 400, H: 500, D: 120 });
  // 20 + 7,5 + 70 + 25 = 122,5 > 120
  const d = depthCheck(e, [dev('A', 17.5)], { plateOffset: 20, doorGap: 25, railH: 7.5 });
  assert.equal(d.need, 122.5); assert.equal(d.ok, false);
  assert.equal(depthCheck(e, [dev('M', 90, 'M', { mount: 'plate', d: 70 })]).need, 115); // plakada ray yüksekliği yok
});

test('panodan cihaz listesi: ana şalter, KAK önce, MCB, klemensler, tali besleme, katalog modülü, ek cihaz', () => {
  const pn = examplePanel();
  const res = computePanel(pn);
  const d = devicesFromPanel(pn, res, {});
  const tags = d.filter((x) => x.role !== 'X').map((x) => x.tag);
  assert.deepEqual(tags, ['-Q1', '-F1.1', '-F1', '-F2.1', '-F2', '-F3.1', '-F3', '-F4']);
  const w = Object.fromEntries(d.map((x) => [x.tag, x.w]));
  assert.equal(w['-Q1'], 52.5); assert.equal(w['-F1.1'], 35); assert.equal(w['-F1'], 17.5); assert.equal(w['-F4'], 52.5);
  // klemensler: 1F devre 3 damar (NYM 3x…), motor 4 damar (NYY 4x4): 3+3+3+4 = 13
  assert.equal(d.filter((x) => x.role === 'X').length, 13);
  assert.equal(d.find((x) => x.tag === '-X1:4.4').w, 6.2);
  assert.deepEqual(d.find((x) => x.tag === '-F4').wires, [{ S: 4, n: 4 }]);
  assert.equal(devicesFromPanel(pn, res, { settings: { terminals: false } }).filter((x) => x.role === 'X').length, 0);
  // 18 mm modül adımı
  assert.equal(devicesFromPanel(pn, res, { settings: { moduleW: 18 } }).find((x) => x.tag === '-F4').w, 54);
  // katalog: RCBO 2 modül → ayrı KAK yok; ana şalter MCCB → plaka cihazı (tipik gövde)
  const rcbo = { id: 'u-rcbo', kind: 'RCBO', mech: { W: 35, H: 85, D: 70, module: { count: 2, width: 17.5 }, mountOn: ['TH35'] } };
  pn.circuits[0].catalogId = 'u-rcbo';
  pn.mainKind = 'MCCB'; pn.mainIn = 160;
  const d2 = devicesFromPanel(pn, computePanel(pn), { lookup: (id) => (id === 'u-rcbo' ? rcbo : null) });
  assert.ok(!d2.some((x) => x.tag === '-F1.1'));
  const f1 = d2.find((x) => x.tag === '-F1');
  assert.deepEqual([f1.kind, f1.w, f1.h, f1.modules], ['RCBO', 35, 85, 2]);
  const q = d2.find((x) => x.tag === '-Q1');
  assert.deepEqual([q.mount, q.w, q.h, q.d], ['plate', 90, 130, 70]);
  // tali pano besleme satırı ve ek cihaz
  const sub = { ...examplePanel(), name: 'TP-2', parent: 'TP-1', circuits: [examplePanel().circuits[0]] };
  const P = computeProject([examplePanel(), sub]);
  const d3 = devicesFromPanel(examplePanel(), P.get('TP-1'), { extra: [{ name: 'Güç kaynağı 24 V', modules: 4, qty: 2 }] });
  assert.ok(d3.some((x) => x.tag === '-FTP-2' && x.poles === 3 && x.group === 'T:TP-2'));
  assert.deepEqual(d3.filter((x) => x.kind === 'OTHER').map((x) => [x.tag, x.w]), [['-K1.1', 70], ['-K1.2', 70]]);
});

test('en küçük uygun muhafaza: plaka alanına göre sıralı ilk uygun aday; montaj süzgeci; ek koşul', () => {
  const encs = genericRecords().filter((r) => r.kind === 'ENCLOSURE');
  const items = Array.from({ length: 12 }, (_, i) => dev('F' + i, 17.5, 'C' + i)); // 210 mm
  // 300×300: plaka 230×230 → ray 230 − 160 = 70 mm; 300×400: 2 ray × 70 mm → sığmaz.
  // 400×500: plaka 330×430 → ray 170 mm, sıralar 420−40 = 380 → 210 → 40 (≥ 10): 2 ray; yedekli kapasite 0,8·170 = 136
  // → raya 7 × 17,5 = 122,5 mm; 2 ray 14 cihaz ≥ 12 → uygun (plaka alanı en küçük uygun aday)
  const s = selectEnclosure(items, encs, {});
  assert.ok(s.enc);
  assert.ok(s.tried.slice(0, -1).every((t) => !t.ok) && s.tried.at(-1).ok);
  // seçilenden küçük (plaka alanı) hiçbir aday kabul edilmemeli; seçilen tüm cihazları yerleştirmeli
  assert.equal(s.result.pack.unplaced.length, 0);
  assert.equal(s.enc.id, 'gen-pano-duvar-400x500x200');
  const fl = selectEnclosure(items, encs, { settings: { mount: 'floor' } });
  assert.equal(fl.enc.mount, 'floor');
  const acc = selectEnclosure(items, encs, { accept: (e) => (e.W >= 800 ? true : 'küçük') });
  assert.equal(acc.enc.W, 800);
  assert.equal(selectEnclosure([dev('dev', 5000)], encs, {}).enc, null);
});

test('IEC 61439 anma kontrolü: Σ Inc·RDF ≤ InA, devre RDF, Icw / Ipk / Icc, biçim, IP/IK (elle hesap)', () => {
  // 4 dağıtım devresi (RDF 0,8: 4–5 devre) + 1 motor (≤ 100 kW → 0,8)
  const rows = [
    { no: '1', phase: 'L1', kind: 'priz', InUsed: 16, I: 10 },
    { no: '2', phase: 'L2', kind: 'priz', InUsed: 16, I: 14 },
    { no: '3', phase: 'L3', kind: 'aydinlatma', InUsed: 10, I: 4 },
    { no: '4', phase: '3F', kind: 'diger', InUsed: 25, I: 12 },
    { no: '5', phase: '3F', kind: 'motor', P: 15, InUsed: 32, I: 27 },
  ];
  const res = { rows, main: 63, Ik3: 12 };
  const R = ratingCheck({}, res, { InA: '', Icw: 10, Ipk: '', form: '4b', IP: 'IP31', IK: 'IK07' });
  assert.equal(R.rdfDist, 0.8); assert.equal(R.nDist, 4);
  // L1 = 16·0,8 + 25·0,8 + 32·0,8 = 12,8 + 20 + 25,6 = 58,4; L2 = 58,4; L3 = 8 + 20 + 25,6 = 53,6
  near(R.phases.L1, 58.4, 1e-9); near(R.phases.L3, 53.6, 1e-9); near(R.sumMax, 58.4, 1e-9);
  assert.equal(R.InA, 63); assert.equal(R.InAsrc, 'ana şalter In (kabul)'); assert.equal(R.okInA, true);
  // devre 2: Ib 14 > 0,8·16 = 12,8; motor 27 > 25,6
  assert.deepEqual(R.items.filter((x) => x.over).map((x) => x.no), ['2', '5']);
  // Ik3 12 kA → n = 2,0 → ip = 24 kA; Icw 10 kA → Ipk = 1,7·10 = 17 kA
  assert.equal(R.n, 2); near(R.ip, 24, 1e-9); near(R.Ipk, 17, 1e-9); assert.equal(R.okIcw, false); assert.equal(R.okIpk, false);
  assert.equal(R.form, '4b'); assert.equal(R.formText, FORMS['4b']); assert.equal(R.IP.code, 'IP31'); assert.equal(R.IK.level, 7);
  // elle RDF ve InA; bara anma akımı; 61439-3 tablosu; büyük motor
  const R2 = ratingCheck({}, res, { InA: 50, rdf: 0.5 });
  near(R2.sumMax, (16 + 25 + 32) * 0.5, 1e-9); assert.equal(R2.okInA, true); assert.equal(R2.InAsrc, 'elle');
  assert.equal(ratingCheck({}, res, { InA: 80 }).okIncomer, false); // InA > ana şalter
  assert.equal(ratingCheck({}, res, { busIn: 40 }).InA, 40);
  assert.equal(ratingCheck({}, res, { rdfTable: '61439-3' }).rdfDist, 0.7);
  assert.equal(ratingCheck({}, { rows: [{ no: 'M', phase: '3F', kind: 'motor', P: 132, InUsed: 250, I: 240 }], main: 250 }, {}).items[0].rdf, 1);
  assert.equal(ratingCheck({}, { rows, main: 63, Ik3: 8 }, { Icc: 6 }).okIcc, false);
  assert.equal(ratingCheck({}, { rows, main: 63, Ik: 5000 }, { Icw: 6 }).IkA, 5); // Ik (A) → kA
});

test('analyzeCabinet (examplePanel): otomatik muhafaza, yerleşim, ısıl, bulgular; elle küçük muhafaza ve katalog modu', () => {
  const pn = examplePanel();
  const res = computePanel(pn);
  const A = analyzeCabinet({ pn, res, cab: {} });
  assert.ok(A.selection?.enc);
  assert.equal(A.pack.unplaced.length, 0);
  assert.ok(A.thermal.ok && A.thermal.r.P > 0);
  assert.equal(A.enc.id, A.selection.enc.id);
  const codes = new Set(A.findings.map((f) => f.code));
  for (const c of ['PANO.FORM', 'PANO.IP', 'PANO.IK']) assert.ok(codes.has(c), c);
  assert.ok(!codes.has('PANO.CAKISMA') && !codes.has('PANO.DERINLIK'));
  for (const f of A.findings) assert.ok(FINDING_CODES[f.code] && f.clause, f.code);
  // giriş değişmez (analiz kopya üzerinde)
  const cab = { mode: 'manual', enclosure: { W: 300, H: 300, D: 100 } };
  const B = analyzeCabinet({ pn, res, cab });
  assert.deepEqual(cab, { mode: 'manual', enclosure: { W: 300, H: 300, D: 100 } });
  assert.ok(B.findings.some((f) => f.code === 'PANO.YERLESIM'));
  assert.ok(B.findings.some((f) => f.code === 'PANO.DERINLIK'));
  const C = analyzeCabinet({ pn, res, cab: { mode: 'catalog', enclosureId: 'gen-pano-duvar-800x1000x300' } });
  assert.equal(C.enc.id, 'gen-pano-duvar-800x1000x300'); assert.equal(C.selection, null);
  // girilen değerlerle uyarılar kalkar; bozuk IP hata, dış ortam IPX3
  Object.assign(panelRating(pn), { form: '2b', IP: 'IP43', IK: 'IK08', location: 'dis' });
  const D = analyzeCabinet({ pn, res, cab: {} });
  assert.ok(!D.findings.some((f) => ['PANO.FORM', 'PANO.IK'].includes(f.code)));
  assert.ok(!D.findings.some((f) => f.code === 'PANO.IP'));
  panelRating(pn).IP = 'IP42';
  assert.ok(analyzeCabinet({ pn, res, cab: {} }).findings.some((f) => f.code === 'PANO.IP' && /IPX3/.test(f.message)));
  panelRating(pn).IP = 'IPZ';
  assert.ok(analyzeCabinet({ pn, res, cab: {} }).findings.some((f) => f.code === 'PANO.IP' && f.severity === 'error'));
  // ısıl: çok büyük kayıp → seçimde ısıl koşul, sağlanmazsa PANO.ISI
  const th = cabinetThermal(pn, res, manualEnclosure({ W: 300, H: 300, D: 150 }), { src: 'manual', Pmanual: 500 });
  assert.equal(th.ok, true); assert.equal(th.r.okDev, false);
  assert.equal(th.r.dims.W, 0.3);
  const E = analyzeCabinet({ pn, res, cab: { mode: 'manual', enclosure: { W: 300, H: 300, D: 150 } }, thermalSt: { src: 'manual', Pmanual: 500 } });
  assert.ok(E.findings.some((f) => f.code === 'PANO.ISI' && f.severity === 'error'));
  // ısıl kapalıysa hesap yapılmaz
  assert.equal(analyzeCabinet({ pn, res, cab: { settings: { thermal: false } } }).thermal, null);
});

test('ön görünüş: blok varlıkları (katmanlar, ölçüler, lejant), SVG, malzeme listesi', () => {
  const pn = examplePanel();
  const A = analyzeCabinet({ pn, res: computePanel(pn), cab: { mode: 'catalog', enclosureId: 'gen-pano-duvar-600x800x250' } });
  const V = frontViewEntities(A, { k: 1 });
  const layers = new Set(V.entities.map((e) => e.layer));
  for (const L of Object.values(LAYERS)) assert.ok(layers.has(L), L);
  const outline = V.entities.find((e) => e.type === 'LWPOLYLINE' && e.layer === LAYERS.frame);
  assert.deepEqual(outline.vertices.map((v) => [v.x, v.y]), [[0, 0], [600, 0], [600, 800], [0, 800]]);
  const texts = V.entities.filter((e) => e.type === 'TEXT').map((e) => e.text);
  for (const t of ['600', '800', 'LEJANT', '-Q1', '-F4', 'D = 250 mm']) assert.ok(texts.includes(t), t);
  assert.ok(texts.some((t) => /TP-1 ÖN GÖRÜNÜŞ/.test(t)));
  // ray zincir ölçüsü (plaka 35 mm yukarıda; raylar 35 + 275 = 310, 480, 650): 0 → 310 → 480 → 650 → 800
  const dims = V.entities.filter((e) => e.type === 'TEXT' && e.layer === LAYERS.dim).map((e) => e.text);
  assert.deepEqual(dims, ['600', '800', '310', '170', '170', '150', 'D = 250 mm']);
  // birim ölçeği (m çizimi: k = 0,001)
  const Vm = frontViewEntities(A, { k: 0.001 });
  assert.deepEqual(Vm.entities.find((e) => e.type === 'LWPOLYLINE').vertices[2], { x: 0.6, y: 0.8, bulge: 0 });
  // lejant: klemensler genişliğe göre tek satır; cihazlar yukarıdan aşağı sıralı
  const leg = legendRows(A);
  assert.equal(leg[0].tag, '-Q1');
  assert.deepEqual(leg.filter((r) => r.tag === '-X1').map((r) => r.qty), [9, 4]);
  assert.equal(V.legend.length, leg.length);
  assert.ok(V.bbox[2] > 600 && V.bbox[3] > 800);
  assert.match(frontViewSvg(A), /^<svg[^>]+aria-label="Pano ön görünüşü"/);
  const bom = bomRows(A);
  assert.equal(bom[0].item, 'Muhafaza 600×800×250 mm (gen-pano-duvar-600x800x250)');
  assert.ok(bom.some((r) => r.item === 'KAK 2K 30 mA tip A' && r.qty === 3));
  assert.ok(bom.some((r) => /^TH35 ray/.test(r.item) && r.qty === 1.11)); // 3 × 370 mm
  assert.match(bomCsv(A), /^"Kalem";"Miktar";"Birim"\r\n"Muhafaza/);
  assert.ok(summaryLines(A).some((s) => /^Raylar: 2 × 370 mm/.test(s)));
  assert.equal(blockName('TP-1'), 'VC_PANO_TP_1'); assert.equal(blockName('Ğüşıöç pano'), 'VC_PANO_GUSIOC_PANO'); assert.equal(blockName(''), 'VC_PANO_PANO');
});

test('sabitleme: kilitlenen yerleşim yeniden dizmede korunur; çakışan sabitleme bulgu verir', () => {
  const pn = examplePanel();
  const res = computePanel(pn);
  const cab = { mode: 'catalog', enclosureId: 'gen-pano-duvar-600x800x250' };
  const A = analyzeCabinet({ pn, res, cab });
  const pins = {};
  for (const p of A.pack.placed) { const r = A.layout.rails[p.rail]; pins[p.key] = { rail: p.rail, x: p.x - r.x0 }; }
  const B = analyzeCabinet({ pn, res, cab: { ...cab, pins } });
  assert.deepEqual(B.pack.placed.map((p) => [p.key, p.rail, p.x]).sort(), A.pack.placed.map((p) => [p.key, p.rail, p.x]).sort());
  pins['c:2'] = { rail: pins['c:1'].rail, x: pins['c:1'].x + 5 };
  const C = analyzeCabinet({ pn, res, cab: { ...cab, pins } });
  assert.ok(C.findings.some((f) => f.code === 'PANO.CAKISMA' && /-F1 ile -F2|-F2 ile -F1/.test(f.message)));
});

test('kural paketi: PANO.* bulguları rules.evaluate ile (durumsuz panolar denetlenmez)', () => {
  const p1 = examplePanel(), p2 = { ...examplePanel(), name: 'TP-2' };
  const states = new Map([['TP-1', { cab: { mode: 'manual', enclosure: { W: 300, H: 300, D: 100 } } }]]);
  const pack = cabinetRulePack((pn) => states.get(pn.name) || null);
  assert.equal(pack.id, 'cabinet');
  assert.deepEqual(pack.rules.map((r) => r.code), Object.keys(FINDING_CODES));
  const out = evaluate({ project: { list: [p1, p2] } }, { packList: [pack] });
  assert.deepEqual(out.errors, []);
  assert.ok(out.findings.length > 0);
  assert.ok(out.findings.every((f) => f.refs.panel === 'TP-1' && f.code.startsWith('PANO.') && f.pack === 'cabinet'));
  assert.ok(out.findings.some((f) => f.code === 'PANO.DERINLIK' && f.severity === 'error'));
  // aynı koddan birden çok bulgu ayrı kimlik alır
  const ids = out.findings.map((f) => f.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(DEFAULTS.rdfTable, '61439-2');
});
