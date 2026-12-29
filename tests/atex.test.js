// Tehlikeli bölge sınıflandırması (ATEX) ve Ex ekipman denetimi (Dalga 3B, atex):
// Ex işareti ayrıştırma, EPL / grup / sıcaklık kuralları, basitleştirilmiş tahmin (doğrulanmalı), bölge geometrisi,
// kural paketi (EX.EPL, EX.GRUP, EX.TSINIF …), katalog "ex" alanı, DXF gidiş-dönüş (EX-BOLGE-n katmanı + tarama), arayüz komutları.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { LibreDwg, Dwg_File_Type } from '@mlightcad/libredwg-web';
import { normalizeLibredwg } from '../src/normalize.js';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { ensureSymbolBlock } from '../src/symbols.js';
import { registry, setHost } from '../src/ext-api.js';
import { evaluate } from '../src/rules.js';
import { normalizeRecord, validateRecord, recordSummary, searchCatalog, CatalogStore } from '../src/catalog.js';
import {
  parseExMarking, normalizeEx, checkEquipment, combineRequirement, estimateJetExtent, suggestZone, normalizeState, newSource,
  sourceWarnings, partTmax, dustTempLimit, gasGroupOk, exListCsv, ZONES, T_CLASSES,
} from '../src/atex.js';
import {
  sourceLoops, zoneEntities, zonesFromEntities, pointZones, auditDrawing, readZoneTag, ZONE_PATTERNS, PATTERN_ERRORS, isEquipment,
} from '../src/atex-zones.js';
import { loopArea } from '../src/region.js';
import { atexFindings, registerAtexPack, setAtexCatalogLookup, ATEX_CODES } from '../src/rules/atex.js';
import '../src/ext/dxfcompat.js'; // XDATA yazıcı / yükleme kancası

const near = (a, b, msg = '', tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${msg}: ${a} ≉ ${b}`);
const codes = (r) => r.issues.map((q) => q.code);

// ---------------------------------------------------------------- Ex işareti

test('Ex işareti: koruma tipi / EPL harf duyarlı, kategori, birleşik gaz + toz, Ta, sertifika', () => {
  let p = parseExMarking('Ex db eb IIC T4 Gb');
  assert.deepEqual(p.gas, { epl: 'Gb', group: 'IIC', tclass: 'T4', tmax_C: null, protection: ['db', 'eb'], eplFrom: 'işaret' });
  assert.equal(p.dust, null); assert.deepEqual(p.errors, []);
  p = parseExMarking('CE 0123 II 2GD Ex e IIC T4 Gb Ex tb IIIC T130°C Db -40°C ≤ Ta ≤ +60°C');
  assert.equal(p.gas.epl, 'Gb'); assert.equal(p.dust.epl, 'Db'); assert.equal(p.dust.tmax_C, 130); assert.equal(p.dust.group, 'IIIC');
  assert.deepEqual(p.ta, [-40, 60]); assert.deepEqual(p.category, { gas: '2G', dust: '2D' });
  p = parseExMarking('Ex db IIC T6 Gb / Ex tb IIIC T85°C Db');
  assert.equal(p.gas.tclass, 'T6'); assert.equal(p.dust.tmax_C, 85);
  // eski işaret: EPL yok → kategori, o da yoksa koruma tipi üzerinden (işaretlenir)
  p = parseExMarking('II 2G Ex d IIB T4'); assert.equal(p.gas.epl, 'Gb'); assert.equal(p.gas.eplFrom, 'kategori');
  p = parseExMarking('EEx d IIB T3'); assert.equal(p.gas.epl, 'Gb'); assert.equal(p.gas.eplFrom, 'koruma tipi');
  p = parseExMarking('II 3G Ex nA IIC T3'); assert.equal(p.gas.epl, 'Gc');
  p = parseExMarking('Ex ia IIC T4 Ga IECEx ABC 12.0001X'); assert.equal(p.cert, 'IECEx ABC 12.0001X'); assert.equal(p.gas.epl, 'Ga');
  p = parseExMarking('Ex de IIB+H2 T4 Gb Ta = -20 °C to +55 °C'); assert.equal(p.gas.group, 'IIB+H2'); assert.deepEqual(p.gas.protection, ['d', 'e']); assert.deepEqual(p.ta, [-20, 55]);
  p = parseExMarking('Ex ib IIIC T120°C Db'); assert.equal(p.gas, null); assert.equal(p.dust.epl, 'Db'); assert.equal(partTmax(p.dust), 120);
  assert.ok(parseExMarking('IP66 230V').errors.length >= 1);
  assert.equal(partTmax({ tclass: 'T4', tmax_C: 120 }), 120);
  assert.equal(partTmax({ tclass: 'T3' }), 200);
});

// ---------------------------------------------------------------- kurallar (saf)

const req1 = (sub = { group: 'IIB', ait_C: 280 }, zone = '1') => combineRequirement([{ zone, substance: sub }]);

test('EPL: Bölge 1 için Gb gerekli; Gc armatür EX.EPL, Gb / Ga uygun; toz bölgesinde gaz ekipmanı EX.EPL', () => {
  const gc = normalizeEx('Ex ec IIC T4 Gc');
  const r = checkEquipment(gc, req1());
  assert.equal(r.ok, false); assert.deepEqual(codes(r), ['EX.EPL']);
  assert.match(r.issues[0].message, /gerekli EPL Gb .*ekipman Gc/);
  assert.equal(checkEquipment(normalizeEx('Ex db IIC T4 Gb'), req1()).ok, true);
  assert.equal(checkEquipment(normalizeEx('Ex ia IIC T4 Ga'), req1()).ok, true);
  assert.equal(checkEquipment(gc, req1(undefined, '2')).ok, true);
  assert.deepEqual(codes(checkEquipment(normalizeEx('Ex db IIC T4 Gb'), req1(undefined, '0'))), ['EX.EPL']);
  const dust = combineRequirement([{ zone: '21', substance: { group: 'IIIB', tcl_C: 450, t5_C: 300 } }]);
  const r2 = checkEquipment(normalizeEx('Ex db IIC T4 Gb'), dust);
  assert.deepEqual(codes(r2), ['EX.EPL']); assert.match(r2.issues[0].message, /toz \(D\) EPL'si yok/);
  assert.equal(checkEquipment(normalizeEx('Ex tb IIIC T85°C Db'), dust).ok, true);
  // Ex verisi yok
  const r3 = checkEquipment(null, req1());
  assert.deepEqual(codes(r3), ['EX.VERI']); assert.equal(r3.ok, false);
  // bölge yok → denetim yok
  assert.equal(checkEquipment(null, { gas: null, dust: null }).ok, true);
});

test('Grup: IIC gazında IIB ekipman EX.GRUP; IIC ⊇ IIB ⊇ IIA; alt bölümsüz II; IIB+H2 yalnız hidrojende', () => {
  const iic = req1({ group: 'IIC', ait_C: 500 });
  const r = checkEquipment(normalizeEx('Ex db IIB T4 Gb'), iic);
  assert.deepEqual(codes(r), ['EX.GRUP']); assert.match(r.issues[0].message, /madde grubu IIC, ekipman grubu IIB/);
  assert.equal(checkEquipment(normalizeEx('Ex db IIC T4 Gb'), req1({ group: 'IIA', ait_C: 450 })).ok, true);
  assert.equal(checkEquipment(normalizeEx('Ex db IIA T4 Gb'), req1({ group: 'IIB', ait_C: 450 })).ok, false);
  assert.equal(gasGroupOk('II', 'IIC'), true);
  assert.equal(gasGroupOk('IIB+H2', 'IIC', true), true);
  assert.equal(gasGroupOk('IIB+H2', 'IIC', false), false);
  assert.equal(checkEquipment(normalizeEx('Ex db IIB+H2 T1 Gb'), req1({ name: 'Hidrojen (örnek)', group: 'IIC', ait_C: 500 })).ok, true);
  // toz grupları
  const iiic = combineRequirement([{ zone: '22', substance: { group: 'IIIC', tcl_C: 600, t5_C: 350 } }]);
  assert.deepEqual(codes(checkEquipment(normalizeEx('Ex tc IIIB T85°C Dc'), iiic)), ['EX.GRUP']);
  // birden çok bölge: en zorlu grup ve en düşük tutuşma sıcaklığı
  const both = combineRequirement([{ zone: '2', substance: { group: 'IIA', ait_C: 450 } }, { zone: '1', substance: { group: 'IIC', ait_C: 300 } }]);
  assert.equal(both.gas.zone, '1'); assert.equal(both.gas.req, 'Gb'); assert.equal(both.gas.group, 'IIC'); assert.equal(both.gas.ait_C, 300);
});

test('Sıcaklık: T4 cihaz 135 °C altı tutuşmada EX.TSINIF; gaz T sınıfı sınırı; toz ⅔·TCL ve T5mm − 75 K', () => {
  assert.equal(T_CLASSES.T4, 135);
  const t4 = normalizeEx('Ex db IIB T4 Gb');
  const r = checkEquipment(t4, req1({ group: 'IIB', ait_C: 130 }));
  assert.deepEqual(codes(r), ['EX.TSINIF']); assert.match(r.issues[0].message, /Tmax 135 °C > tutuşma sıcaklığı 130 °C/);
  assert.equal(checkEquipment(t4, req1({ group: 'IIB', ait_C: 140 })).ok, true);
  // sınır eşitliği ihtiyatlı: T4 (135 °C) ancak AIT > 135 °C gazda uygun
  const eq = checkEquipment(t4, req1({ group: 'IIB', ait_C: 135 }));
  assert.equal(eq.ok, false, 'Tmax = AIT uygun değil (Tmax < AIT)'); assert.match(eq.issues[0].message, /Tmax 135 °C = tutuşma sıcaklığı 135 °C/);
  assert.equal(checkEquipment(t4, req1({ group: 'IIB', tclass: 'T4' })).ok, true, 'gazın T sınıfına karşı ≤');
  assert.equal(checkEquipment(normalizeEx('Ex db IIB T5 Gb'), req1({ group: 'IIB', ait_C: 130 })).ok, true);
  // açık Tmax T sınıfından önce gelir
  assert.equal(checkEquipment(normalizeEx({ gas: { epl: 'Gb', group: 'IIB', tclass: 'T4', tmax_C: 120 } }), req1({ group: 'IIB', ait_C: 130 })).ok, true);
  // tutuşma sıcaklığı yok, gaz T sınıfı T4 → T3 ekipman uygun değil
  assert.deepEqual(codes(checkEquipment(normalizeEx('Ex db IIB T3 Gb'), req1({ group: 'IIB', tclass: 'T4' }))), ['EX.TSINIF']);
  // T sınıfı olmayan ekipman
  assert.deepEqual(codes(checkEquipment(normalizeEx({ gas: { epl: 'Gb', group: 'IIB' } }), req1())), ['EX.TSINIF']);
  // toz: TCL 450 → 300 °C; T5mm 160 → 85 °C; sınır 85 °C
  const dreq = combineRequirement([{ zone: '21', substance: { group: 'IIIB', tcl_C: 450, t5_C: 160 } }]);
  const d = dustTempLimit(dreq.dust);
  near(d.limit, 85, 'toz sınırı'); assert.equal(d.parts.length, 2);
  assert.deepEqual(codes(checkEquipment(normalizeEx('Ex tb IIIC T100°C Db'), dreq)), ['EX.TSINIF']);
  assert.equal(checkEquipment(normalizeEx('Ex tb IIIC T85°C Db'), dreq).ok, true);
  // 5 mm'den kalın tabaka: kontrol edilemedi (g-tam19 bulgu 5)
  const thick = combineRequirement([{ zone: '21', substance: { group: 'IIIB', tcl_C: 450, t5_C: 300, layer_mm: 12 } }]);
  const rt = checkEquipment(normalizeEx('Ex tb IIIC T85°C Db'), thick);
  assert.ok(rt.issues.some((q) => q.code === 'EX.TSINIF' && q.severity === 'unchecked')); assert.equal(rt.ok, true);
  // madde verisi eksik → denetlenemedi (unchecked), hata değil
  const rm = checkEquipment(t4, req1({}));
  assert.deepEqual(codes(rm), ['EX.MADDE']); assert.equal(rm.issues[0].severity, 'unchecked'); assert.equal(rm.ok, true);
});

test('Ortam sıcaklığı: proje aralığı ekipman Ta dışında → EX.TA (işaretsiz: −20…+40 °C)', () => {
  const ex = normalizeEx('Ex db IIB T4 Gb');
  assert.deepEqual(codes(checkEquipment(ex, req1(), { ambient: { min: -10, max: 45 } })), ['EX.TA']);
  assert.equal(checkEquipment(ex, req1(), { ambient: { min: -10, max: 35 } }).issues.length, 0);
  const wide = normalizeEx('Ex db IIB T4 Gb -40°C ≤ Ta ≤ +60°C');
  assert.equal(checkEquipment(wide, req1(), { ambient: { min: -30, max: 55 } }).issues.length, 0);
});

// ---------------------------------------------------------------- tahminler

test('Basitleştirilmiş serbest jet tahmini: elle hesapla aynı, her zaman doğrulanmalı; hatalı girdi', () => {
  const r = estimateJetExtent({ d_mm: 1, p_barg: 5, lfl_pct: 4.4, rd: 0.55, k: 0.5 });
  assert.equal(r.ok, true); assert.equal(r.dogrulanmali, true); assert.equal(r.choked, true);
  const ratio = (5 + 1.01325) / 1.01325, dEff = Math.sqrt(ratio);
  near(r.d_eff_mm, dEff, 'd_eff');
  const x = (5.4 * (dEff / 1000) * Math.sqrt(0.55)) / (0.5 * 0.044);
  near(r.x_m, x, 'x');
  near(r.r_m, Math.ceil(x * 10) / 10, 'r');
  assert.match(r.method, /doğrulanmalı/);
  // kısılmamış akış: eşdeğer çap = delik çapı
  const u = estimateJetExtent({ d_mm: 2, p_barg: 0.5, lfl_pct: 2, rd: 1.5 });
  assert.equal(u.choked, false); near(u.d_eff_mm, 2, 'd'); assert.ok(u.warnings.some((w) => /Havadan ağır/.test(w)));
  const bad = estimateJetExtent({ d_mm: 0, p_barg: 1, lfl_pct: 200 });
  assert.equal(bad.ok, false); assert.equal(bad.errors.length, 2); assert.equal(bad.dogrulanmali, true);
  assert.deepEqual(suggestZone('primary'), { zone: '1', dogrulanmali: true, note: suggestZone('primary').note });
  assert.equal(suggestZone('continuous', 'D').zone, '20');
  assert.equal(suggestZone('?'), null);
});

// ---------------------------------------------------------------- geometri

test('Bölge geometrisi: daire, çizgi kapsülü, alan ötelemesi (yay köşe) gerçek uzaklık bölgesi', () => {
  const r = 1000;
  near(loopArea(sourceLoops({ kind: 'point', pts: [[5, 5]] }, r).loops[0]), Math.PI * r * r, 'daire', 1e-9);
  const L = 5000;
  const ln = sourceLoops({ kind: 'line', pts: [[0, 0], [L, 0]] }, r);
  near(loopArea(ln.loops[0]), 2 * r * L + Math.PI * r * r, 'kapsül', 1e-9);
  const ar = sourceLoops({ kind: 'area', pts: [[0, 0], [0, 3000], [4000, 3000], [4000, 0]] }, r); // CW verilse de
  near(Math.abs(loopArea(ar.loops[0])), 12e6 + 14000 * r + Math.PI * r * r, 'alan + çevre·r + πr²', 1e-7);
  near(loopArea(sourceLoops({ kind: 'area', pts: [[0, 0], [4000, 0], [4000, 3000], [0, 3000]] }, 0).loops[0]), 12e6, 'r = 0');
  // iki parçalı çizgi: birleşim tek halka
  const l2 = sourceLoops({ kind: 'line', pts: [[0, 0], [L, 0], [L, L]] }, r);
  assert.equal(l2.loops.length, 1); assert.ok(loopArea(l2.loops[0]) > 2 * (2 * r * L) && loopArea(l2.loops[0]) < 2 * (2 * r * L + Math.PI * r * r));
  assert.equal(sourceLoops({ kind: 'point', pts: [[0, 0]] }, 0).loops.length, 0);
  assert.deepEqual(PATTERN_ERRORS, []);
  assert.deepEqual([...ZONE_PATTERNS.keys()], ['VC_EX_0', 'VC_EX_1', 'VC_EX_2', 'VC_EX_20', 'VC_EX_21', 'VC_EX_22']);
});

const SRC = () => newSource({ id: 'S1', name: 'Pompa salmastrası', kind: 'point', pts: [[10000, 10000]], grade: 'primary', substance: { name: 'Örnek gaz B', group: 'IIB', ait_C: 280 }, zones: [{ zone: '2', r_m: 3 }, { zone: '1', r_m: 1 }] });

test('zoneEntities: EX-BOLGE-n katmanında sınır + kendi desenli tarama (iç bölge ada), kaynak işareti ve etiket', () => {
  const { ents, zones, warnings } = zoneEntities(SRC(), { toM: 0.001, spacing_m: 0.25 });
  assert.deepEqual(warnings, []);
  assert.deepEqual(zones.map((z) => z.zone), ['1', '2']);
  const b1 = ents.find((e) => e.type === 'LWPOLYLINE' && e.layer === 'EX-BOLGE-1');
  const h1 = ents.find((e) => e.type === 'HATCH' && e.layer === 'EX-BOLGE-1');
  const h2 = ents.find((e) => e.type === 'HATCH' && e.layer === 'EX-BOLGE-2');
  assert.ok(b1 && h1 && h2);
  assert.equal(b1.flag & 1, 1);
  assert.equal(h1.patternName, 'VC_EX_1'); assert.equal(h2.patternName, 'VC_EX_2');
  assert.equal(h1.boundaryPaths.length, 1); assert.equal(h2.boundaryPaths.length, 2, 'Bölge 2 taramasında Bölge 1 ada');
  near(h1.patternScale, 250 / 6, 'desen ölçeği');
  assert.deepEqual(readZoneTag(JSON.stringify(b1._exz)), { s: 'S1', z: '1', role: 'b', g: 'IIB', a: 280 });
  assert.ok(ents.some((e) => e.type === 'CIRCLE' && e.layer === 'EX-KAYNAK'));
  const mt = ents.find((e) => e.type === 'MTEXT');
  assert.match(mt.text, /S1 Pompa salmastrası/); assert.match(mt.text, /Bölge 1 r=1 m/);
  // çizimden bölgeler: madde verisi etiketten (proje yok)
  const zs = zonesFromEntities(ents.map((e, i) => ({ e, id: i + 1, sheet: 'Model' })), null);
  assert.equal(zs.length, 2);
  assert.deepEqual(zs.find((z) => z.zone === '1').substance, { group: 'IIB', ait_C: 280 });
  assert.deepEqual(pointZones(zs, 10500, 10000).map((z) => z.zone).sort(), ['1', '2']);
  assert.deepEqual(pointZones(zs, 12000, 10000).map((z) => z.zone), ['2']);
  assert.deepEqual(pointZones(zs, 14000, 10000), []);
  assert.deepEqual(pointZones(zs, 10500, 10000, 'Pafta1'), []);
  // tahminden alınmış bölge etikette işaretli
  const s2 = SRC(); s2.zones[0].est = { method: 'x', verified: false };
  assert.match(zoneEntities(s2, { toM: 0.001 }).ents.find((e) => e.type === 'MTEXT').text, /tahmin, doğrulanmalı/);
});

test('Kaynak uyarıları ve durum onarımı', () => {
  const s = newSource({ kind: 'point', pts: [[0, 0]], zones: [{ zone: '1', r_m: 3 }, { zone: '2', r_m: 1 }] });
  const w = sourceWarnings(s);
  assert.ok(w.some((x) => /Bölge 2 yayılımı .* Bölge 1/.test(x)));
  assert.ok(w.some((x) => /madde grubu/.test(x)));
  const st = normalizeState({ sources: [{ id: 'S1' }, { id: 'S1' }, null, {}], ambient: { min: '-5', max: 'x' }, hatch: { spacing_m: -1 } });
  assert.deepEqual(st.sources.map((x) => x.id), ['S1', 'S2', 'S3']);
  assert.deepEqual(st.ambient, { min: -5, max: null });
  assert.equal(st.hatch.spacing_m, 0.25);
  assert.equal(normalizeState(null).sources.length, 0);
});

// ---------------------------------------------------------------- kural paketi (çizim)

/** Örnek çizim: S1 noktasal kaynak (Bölge 1 r = 1 m, Bölge 2 r = 3 m), mm birimi */
function sampleDoc(src = SRC()) {
  const doc = new CadDocument();
  ensureSymbolBlock(doc, 'VC_ARMATUR_PANEL');
  const { ents } = zoneEntities(src, { toM: 0.001 });
  const lum = (x, y, extra = {}) => ({ type: 'INSERT', layer: 'E-AYD', colorIndex: 256, name: 'VC_ARMATUR_PANEL', insertionPoint: { x, y, z: 0 }, xScale: 600, yScale: 600, zScale: 600, rotation: 0, ...extra });
  doc.addEntities('örnek', [...ents,
    lum(10300, 10000, { exMark: 'Ex ec IIB T4 Gc' }), // Bölge 1'de Gc → EX.EPL
    lum(12000, 10000, { exMark: 'Ex ec IIB T4 Gc' }), // Bölge 2'de Gc → uygun
    lum(20000, 10000), // bölge dışında, Ex verisi yok → denetlenmez
    lum(10000, 10500), // Bölge 1'de Ex verisi yok → EX.VERI
  ]);
  return doc;
}
const run = (doc, project) => evaluate({ doc, project }, { packs: ['atex'] }).findings;

test('Kural paketi: Bölge 1\'deki Gb olmayan armatür EX.EPL; Ex verisi yoksa EX.VERI; bölge dışı denetlenmez', () => {
  registerAtexPack();
  const doc = sampleDoc();
  const project = { list: [], ext: { atex: { sources: [SRC()] } } };
  const f = run(doc, project);
  const epl = f.filter((x) => x.code === 'EX.EPL');
  assert.equal(epl.length, 1);
  assert.equal(epl[0].severity, 'error');
  assert.match(epl[0].message, /Bölge 1: gerekli EPL Gb .*ekipman Gc/);
  assert.equal(epl[0].clause, ATEX_CODES['EX.EPL'].clause);
  assert.equal(epl[0].refs.ents.length, 1);
  assert.equal(doc.items.get(epl[0].refs.ents[0].id).e.insertionPoint.x, 10300);
  assert.equal(f.filter((x) => x.code === 'EX.VERI').length, 1);
  assert.equal(f.filter((x) => x.severity === 'error').length, 1);
  // kimlik kararlı (aynı sorun aynı kimlik)
  assert.equal(run(doc, project).find((x) => x.code === 'EX.EPL').id, epl[0].id);
  // proje durumu olmadan da (madde verisi nesne etiketinden) aynı sonuç
  assert.equal(run(doc, { list: [] }).filter((x) => x.code === 'EX.EPL').length, 1);
  // bölge olmayan çizim: bulgu yok
  const empty = new CadDocument();
  assert.deepEqual(run(empty, { list: [] }), []);
});

test('Kural paketi: IIC gazında IIB cihaz EX.GRUP; T4 cihaz 135 °C altı tutuşmada EX.TSINIF', () => {
  registerAtexPack();
  const iic = SRC(); iic.substance = { name: 'Örnek gaz C', group: 'IIC', ait_C: 500 };
  const doc = sampleDoc(iic);
  doc.addEntities('ek', [{ type: 'INSERT', layer: 'E-AYD', name: 'VC_ARMATUR_PANEL', insertionPoint: { x: 9800, y: 10000, z: 0 }, xScale: 600, yScale: 600, zScale: 600, rotation: 0, exMark: 'Ex db IIB T4 Gb' }]);
  let f = run(doc, { list: [], ext: { atex: { sources: [iic] } } });
  const g = f.filter((x) => x.code === 'EX.GRUP');
  assert.ok(g.length >= 1); assert.ok(g.some((x) => /madde grubu IIC, ekipman grubu IIB/.test(x.message)));
  assert.equal(g[0].severity, 'error');
  const low = SRC(); low.substance = { name: 'Örnek buhar D', group: 'IIB', ait_C: 120 };
  const doc2 = sampleDoc(low);
  doc2.addEntities('ek', [{ type: 'INSERT', layer: 'E-AYD', name: 'VC_ARMATUR_PANEL', insertionPoint: { x: 9800, y: 10000, z: 0 }, xScale: 600, yScale: 600, zScale: 600, rotation: 0, exMark: 'Ex db IIB T4 Gb' }]);
  f = run(doc2, { list: [], ext: { atex: { sources: [low] } } });
  const t = f.filter((x) => x.code === 'EX.TSINIF');
  assert.ok(t.length >= 1); assert.ok(t.some((x) => /Tmax 135 °C > tutuşma sıcaklığı 120 °C/.test(x.message)));
});

test('Kural paketi: katalog Ex verisi (lookup), öznitelik, EX.TAHMIN, EX.MADDE, EX.TA', () => {
  registerAtexPack();
  const rec = normalizeRecord({ id: 'ex-arm-gb', kind: 'LUMINAIRE', description: 'Örnek Ex armatür', ex: 'II 2G Ex db IIC T6 Gb' }, { idPrefix: 'user' });
  setAtexCatalogLookup((id) => (id === rec.id ? rec : null));
  try {
    const src = SRC(); src.zones[1].est = { method: 'jet', verified: false };
    const doc = sampleDoc(src);
    doc.addEntities('ek', [
      { type: 'INSERT', layer: 'E-AYD', name: 'VC_ARMATUR_PANEL', insertionPoint: { x: 10000, y: 9800, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0, catalogId: 'ex-arm-gb' },
      { type: 'INSERT', layer: 'E-AYD', name: 'OZEL_BLOK', insertionPoint: { x: 10000, y: 9700, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0, attribs: [{ type: 'ATTRIB', tag: 'EX', text: 'Ex nA IIA T2 Gc', startPoint: { x: 0, y: 0 }, textHeight: 1 }] },
    ]);
    const project = { list: [], ext: { atex: { sources: [src], ambient: { min: -25, max: 35 } } } };
    const f = run(doc, project);
    const a = auditDrawing({ entities: [...doc.order].map((id) => ({ e: doc.items.get(id).e, id, sheet: 'Model' })), state: normalizeState(structuredClone(project.ext.atex)), lookup: (id) => (id === rec.id ? rec : null) });
    const cat = a.rows.find((r) => r.source.startsWith('katalog'));
    assert.ok(cat); assert.equal(cat.marking, 'II 2G Ex db IIC T6 Gb');
    assert.ok(cat.issues.every((q) => q.code === 'EX.TA'), JSON.stringify(cat.issues)); // Ta işaretsiz (−20) < −25
    const att = a.rows.find((r) => r.block === 'OZEL_BLOK');
    assert.equal(att.source, 'öznitelik'); assert.ok(att.codes.includes('EX.EPL') && att.codes.includes('EX.GRUP') && att.codes.includes('EX.TSINIF'));
    assert.ok(f.some((x) => x.code === 'EX.TAHMIN' && /doğrulanmadı/.test(x.message)));
    assert.ok(f.some((x) => x.code === 'EX.TA'));
    // madde verisi olmayan bölge: bölge başına bir EX.MADDE
    const nosub = SRC(); nosub.substance = {};
    const f2 = run(sampleDoc(nosub), { list: [], ext: { atex: { sources: [nosub] } } });
    assert.equal(f2.filter((x) => x.code === 'EX.MADDE').length, 2);
    assert.ok(f2.every((x) => x.code !== 'EX.MADDE' || x.severity === 'unchecked'));
    assert.ok(f2.some((x) => x.code === 'EX.KAYNAK'));
    // ham bulgular (paket dışı)
    assert.ok(atexFindings({ entities: [], project }).some((x) => x.code === 'EX.TAHMIN'));
    // CSV
    const csv = exListCsv(a.rows);
    assert.ok(csv.startsWith('﻿# VoltCAD Ex ekipman listesi')); assert.match(csv, /Etiket;Blok;Tanım;Bölge;Gerekli/);
  } finally { setAtexCatalogLookup(null); }
});

test('isEquipment: EX- katmanı, işaretsiz yabancı blok denetime girmez', () => {
  assert.equal(isEquipment({ type: 'INSERT', name: 'VC_PRIZ', layer: 'E' }), true);
  assert.equal(isEquipment({ type: 'INSERT', name: 'MOBILYA', layer: 'A' }), false);
  assert.equal(isEquipment({ type: 'INSERT', name: 'MOBILYA', layer: 'A', exMark: 'Ex db IIB T4 Gb' }), true);
  assert.equal(isEquipment({ type: 'INSERT', name: 'VC_X', layer: 'EX-KAYNAK' }), false);
  assert.equal(isEquipment({ type: 'LINE' }), false);
});

// ---------------------------------------------------------------- katalog

test('Katalog "ex" alanı: işaretten doldurma, doğrulama, özet ve arama', () => {
  const r = normalizeRecord({ kind: 'LUMINAIRE', description: 'Ex armatür', ex: 'II 2G Ex db eb IIC T4 Gb -40°C ≤ Ta ≤ +55°C' });
  assert.equal(r.ex.gas.epl, 'Gb'); assert.deepEqual(r.ex.ta, [-40, 55]);
  const v = validateRecord(r);
  assert.equal(v.ok, true, JSON.stringify(v.errors)); assert.ok(v.warnings.some((w) => w.path === '/ex/cert'));
  assert.match(recordSummary(r), /Ex db eb IIC T4 Gb/);
  assert.equal(searchCatalog([r], { text: 'IIC' }).length, 1);
  assert.equal(searchCatalog([r], { text: 'Gb' }).length, 1);
  const bad = normalizeRecord({ kind: 'LUMINAIRE', description: 'x', ex: { gas: { epl: 'Db', group: 'IIIC', tclass: 'T4' } } });
  const vb = validateRecord(bad);
  assert.equal(vb.ok, false);
  assert.ok(vb.errors.some((e) => e.path === '/ex/gas/epl')); assert.ok(vb.errors.some((e) => e.path === '/ex/gas/group'));
  const noEx = normalizeRecord({ kind: 'MCB', description: 'x', electrical: { In: [16] }, trip: { params: { curve: 'C' } } });
  assert.equal(noEx.ex, undefined);
  assert.equal(normalizeRecord({ kind: 'OTHER', description: 'x', ex: '' }).ex, undefined);
  // jenerik kurgusal örnekler geçerli
  const pkg = JSON.parse(fs.readFileSync('data/catalog/generic/ex-ornek.json', 'utf8'));
  const s = new CatalogStore();
  assert.deepEqual(s.load('generic', pkg).errors, []);
  for (const it of pkg.items) { assert.match(it.description, /kurgusal/); assert.equal(it.source.type, 'generic'); }
  const subs = JSON.parse(fs.readFileSync('data/atex/ornek-maddeler.json', 'utf8'));
  assert.match(subs.notice, /KURGUSAL/); assert.ok(subs.items.every((x) => /kurgusal/.test(x.name)));
});

// ---------------------------------------------------------------- DXF gidiş-dönüş

const lib = await LibreDwg.create((await import('node:url')).fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
function reload(txt) {
  const buf = Buffer.from(txt, 'latin1');
  const ptr = lib.dwg_read_data(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length), Dwg_File_Type.DXF);
  assert.ok(ptr, 'LibreDWG okuyamadı');
  const db = normalizeLibredwg(lib.convert(ptr)); lib.dwg_free(ptr);
  const d = new CadDocument();
  d.load({ header: db.header, layers: db.tables.LAYER.entries, ltypes: db.tables.LTYPE.entries,
    blocks: db.tables.BLOCK_RECORD.entries.map((b) => ({ name: b.name, basePoint: b.basePoint, entities: b.entities || [], handle: b.handle })), entities: db.entities }, 'geri.dxf');
  return d;
}

test('DXF: bölge çizimi EX-BOLGE-1 katmanında tarama + sınır; geri okununca bölge, madde etiketi ve Ex işareti korunur', async () => {
  await import('../src/ext/atex.js'); // XDATA alanları (exzone, exmark)
  registerAtexPack();
  const doc = sampleDoc();
  for (const z of ['1', '2']) doc.addLayer(`EX-BOLGE-${z}`, ZONES[z] ? '#ff8c00' : '#fff');
  doc.addLayer('EX-KAYNAK', '#ff00ff');
  const txt = writeDxf2004(doc);
  assert.match(txt, /\r?\nEX-BOLGE-1\r?\n/);
  assert.match(txt, /HATCH\r?\n/);
  assert.match(txt, /VC_EX_1/); assert.match(txt, /VC_EX_2/);
  assert.match(txt, /exzone/); assert.match(txt, /exmark/);
  const back = reload(txt);
  const ents = [...back.order].map((id) => ({ e: back.items.get(id).e, id, sheet: 'Model' }));
  const hatches = ents.filter((x) => x.e.type === 'HATCH' && /^EX-BOLGE-/.test(x.e.layer));
  assert.equal(hatches.length, 2);
  assert.ok(hatches.some((x) => x.e.layer === 'EX-BOLGE-1' && x.e.patternName === 'VC_EX_1'));
  const zs = zonesFromEntities(ents, null);
  assert.deepEqual(zs.map((z) => z.zone).sort(), ['1', '2']);
  assert.deepEqual(zs.find((z) => z.zone === '1').substance, { group: 'IIB', ait_C: 280 });
  const lumBack = ents.find((x) => x.e.type === 'INSERT' && x.e.exMark === 'Ex ec IIB T4 Gc' && Math.abs(x.e.insertionPoint.x - 10300) < 1e-6);
  assert.ok(lumBack, 'Ex işareti XDATA ile geri geldi');
  const f = run(back, { list: [] });
  assert.equal(f.filter((x) => x.code === 'EX.EPL').length, 1);
});

// ---------------------------------------------------------------- arayüz

test('Arayüz: komutlar, rapor kaynağı, bölge çizimi tek adımda ve yeniden çizimde yinelenmez', async () => {
  const ext = await import('../src/ext/atex.js');
  for (const c of ['EXBOLGE', 'EXZONE', 'TEHLIKELIBOLGE', 'EXLISTE', 'EXLIST', 'EXISARET', 'EXMARK', 'EXTAHMIN']) assert.ok(registry.commands[c], c);
  assert.ok(registry.reportSources.exliste);
  assert.ok(registry.xdataFields.some((f) => f.key === 'exzone'));
  const proj = { list: [], ext: {} };
  const doc = new CadDocument();
  ensureSymbolBlock(doc, 'VC_ARMATUR_PANEL');
  let saved = 0;
  setHost({ project: () => proj, saveProject: () => { saved++; }, unitMm: () => 1, modelDoc: doc, doc, renderLayers() {}, app: { message() {} } });
  try {
    assert.equal(ext.atexState(), null, 'salt okuma projeyi değiştirmez');
    assert.equal(proj.ext.atex, undefined);
    const st = ext.atexState(true);
    const s = ext.addSource({ kind: 'point', pts: [[10000, 10000]], substance: { group: 'IIB', ait_C: 280 }, zones: [{ zone: '1', r_m: 1 }, { zone: '2', r_m: 3 }] }, st);
    assert.equal(s.id, 'S1');
    const undo0 = doc.undoStack.length;
    const r1 = ext.drawZones(doc);
    assert.equal(doc.undoStack.length, undo0 + 1);
    assert.ok(r1.added >= 6);
    assert.ok(doc.layers.has('EX-BOLGE-1') && doc.layers.has('EX-BOLGE-2') && doc.layers.has('EX-KAYNAK'));
    const count = () => [...doc.items.values()].filter((it) => it.e._exz).length;
    const n1 = count();
    ext.drawZones(doc);
    assert.equal(count(), n1, 'yeniden çizim eski nesneleri siler');
    doc.addEntities('arm', [{ type: 'INSERT', layer: 'E-AYD', name: 'VC_ARMATUR_PANEL', insertionPoint: { x: 10200, y: 10000, z: 0 }, xScale: 600, yScale: 600, zScale: 600, rotation: 0, exMark: 'Ex ec IIB T4 Gc' }]);
    const rows = registry.reportSources.exliste.rows({ doc, project: proj, catalog: () => null });
    assert.equal(rows.length, 1); assert.equal(rows[0].result, 'UYGUN DEĞİL'); assert.match(rows[0].codes, /EX\.EPL/);
    assert.equal(ext.runAudit(doc, proj).rows.length, 1);
    // kaynak silinince nesneleri de kalkar
    st.sources.splice(0, 1);
    ext.drawZones(doc, [], st);
    assert.equal(count(), 0);
    // seçili nesneden kaynak türü
    assert.equal(ext.sourceFromEntity({ type: 'CIRCLE', center: { x: 1, y: 2 }, radius: 3 }).kind, 'point');
    assert.equal(ext.sourceFromEntity({ type: 'LWPOLYLINE', flag: 1, vertices: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }] }).kind, 'area');
    assert.equal(ext.sourceFromEntity({ type: 'LINE', startPoint: { x: 0, y: 0 }, endPoint: { x: 1, y: 0 } }).kind, 'line');
    assert.equal(ext.sourceFromEntity({ type: 'TEXT' }), null);
  } finally { setHost(null); }
});

// ---------------------------------------------------------------- pencereler (sahte DOM ile duman testi)
function el(tag, attrs = {}, ...kids) {
  const e = { tag, attrs: attrs || {}, children: [], value: attrs?.value ?? '', checked: !!attrs?.checked,
    append(...k) { this.children.push(...k.flat().filter((x) => x != null && x !== false)); },
    replaceChildren(...k) { this.children = k.flat().filter((x) => x != null && x !== false); },
    set textContent(t) { this.children = [String(t)]; }, get textContent() { return this.children.map((c) => (typeof c === 'string' ? c : c.textContent)).join(''); } };
  e.append(...kids);
  return e;
}
const walk = (n, fn) => { if (!n || typeof n !== 'object') return; fn(n); for (const c of n.children || []) walk(c, fn); };
const byEx = (root, k) => { let r = null; walk(root, (n) => { if (!r && n.attrs?.['data-ex'] === k) r = n; }); return r; };

test('Pencereler: EXBOLGE (alan, madde, bölge, tahmin, çizim), EXLISTE, EXISARET açılır ve çalışır', async () => {
  const ext = await import('../src/ext/atex.js');
  const proj = { list: [], ext: {} };
  const doc = new CadDocument();
  ensureSymbolBlock(doc, 'VC_ARMATUR_PANEL');
  const forms = [];
  const ed = { doc, sel: new Set(), ask: async () => null, run() {} };
  const H = {
    project: () => proj, saveProject() {}, unitMm: () => 1, modelDoc: doc, doc, renderLayers() {}, app: { message() {} }, editor: ed, h: el, toast() {}, saveBlob: (...a) => { H.blob = a; },
    openDlg(cb) { return new Promise((resolve) => { const f = el('form'); forms.push(f); cb(f, resolve, () => {}); }); },
  };
  setHost(H);
  try {
    // seçili kapalı polyline → alan kaynağı
    const [pid] = doc.addEntities('oda', [{ type: 'LWPOLYLINE', layer: '0', flag: 1, vertices: [{ x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 4000, y: 3000 }, { x: 0, y: 3000 }] }]);
    ed.sel.add(pid);
    registry.actions.atex_zone(ed, {});
    let f = forms.at(-1);
    byEx(f, 'add-sel').attrs.onclick();
    assert.equal(proj.ext.atex.sources.length, 1);
    const sid = proj.ext.atex.sources[0].id;
    assert.equal(proj.ext.atex.sources[0].kind, 'area');
    byEx(f, `${sid}-group`).attrs.onchange({ target: { value: 'IIB' } });
    byEx(f, `${sid}-ait_C`).attrs.onchange({ target: { value: '280' } });
    byEx(f, `${sid}-r0`).attrs.onchange({ target: { value: '1,5' } });
    byEx(f, `${sid}-addzone`).attrs.onclick();
    assert.deepEqual(proj.ext.atex.sources[0].substance, { group: 'IIB', ait_C: 280 });
    assert.equal(proj.ext.atex.sources[0].zones[0].r_m, 1.5);
    assert.equal(proj.ext.atex.sources[0].zones.length, 2);
    byEx(f, 'amb-max').attrs.onchange({ target: { value: '45' } });
    assert.equal(proj.ext.atex.ambient.max, 45);
    byEx(f, 'draw').attrs.onclick();
    assert.match(byEx(f, 'out').textContent, /nesne çizildi/);
    assert.ok([...doc.items.values()].some((it) => it.e.type === 'HATCH' && /^EX-BOLGE-/.test(it.e.layer)));
    // EXTAHMIN (bağımsız)
    registry.actions.atex_est(ed);
    f = forms.at(-1);
    assert.match(byEx(f, 'est-result').textContent, /LFL/); // LFL girilmeden hesap yok
    byEx(f, 'est-lfl_pct').attrs.oninput({ target: { value: '4,4' } });
    assert.match(byEx(f, 'est-result').textContent, /önerilen yayılım r =/);
    byEx(f, 'est-d_mm').attrs.oninput({ target: { value: '0' } });
    assert.match(byEx(f, 'est-result').textContent, /delik çapı/);
    // EXLISTE
    doc.addEntities('arm', [{ type: 'INSERT', layer: 'E-AYD', name: 'VC_ARMATUR_PANEL', insertionPoint: { x: 2000, y: 1500, z: 0 }, xScale: 600, yScale: 600, zScale: 600, rotation: 0 }]);
    registry.actions.atex_list(ed);
    f = forms.at(-1);
    const list = byEx(f, 'list');
    assert.ok(list, 'liste tablosu');
    assert.match(list.textContent, /Ex verisi yok/);
    byEx(f, 'csv').attrs.onclick();
    assert.match(H.blob[0], /^ex_ekipman_listesi_/); assert.match(H.blob[1], /Ex verisi yok/);
    // EXISARET
    const insId = [...doc.items].find(([, it]) => it.e.type === 'INSERT')[0];
    ed.sel.clear(); ed.sel.add(insId);
    registry.actions.atex_mark(ed);
    f = forms.at(-1);
    const inp = byEx(f, 'mark');
    inp.value = 'II 2G Ex db eb IIB T4 Gb';
    inp.attrs.oninput();
    assert.match(byEx(f, 'mark-preview').textContent, /Gaz: Ex db eb IIB T4 Gb/);
    byEx(f, 'mark-apply').attrs.onclick();
    assert.equal(doc.items.get(insId).e.exMark, 'II 2G Ex db eb IIB T4 Gb');
    assert.equal(ext.runAudit(doc, proj).rows[0].result, 'UYGUN DEĞİL'); // ortam 45 °C > Ta 40 °C: ekipman kendi sıcaklık aralığı dışında
  } finally { setHost(null); }
});

// ---------------------------------------------------------------- inceleme düzeltmeleri (atex-fix)

test('atex-fix: 3 iç içe bölgede tarama adası yalnız bir sonraki ağır bölge (Bölge 0 yeniden taranmaz)', () => {
  const src = newSource({ id: 'S1', kind: 'point', pts: [[0, 0]], zones: [{ zone: '0', r_m: 1 }, { zone: '1', r_m: 2 }, { zone: '2', r_m: 4 }] });
  const { ents } = zoneEntities(src, { toM: 1 });
  const h = (z) => ents.find((e) => e.type === 'HATCH' && e.layer === `EX-BOLGE-${z}`);
  assert.equal(h('0').boundaryPaths.length, 1);
  assert.equal(h('1').boundaryPaths.length, 2);
  assert.equal(h('2').boundaryPaths.length, 2, 'Bölge 2: kendi sınırı + Bölge 1 adası');
  // tek-çift: (0, 0.5) noktası Bölge 2 taramasının yollarından çift sayıda içinde → boş
  const inside = (path, x, y) => { const r = Math.hypot(path.vertices[0].x, path.vertices[0].y); return Math.hypot(x, y) < r; };
  assert.equal(h('2').boundaryPaths.filter((p) => inside(p, 0, 0.5)).length % 2, 0);
  assert.equal(h('2').boundaryPaths.filter((p) => inside(p, 0, 3)).length % 2, 1);
});

test('atex-fix: IIB+H2 yalnız tüm IIC kaynakları hidrojense; d / i korumada alt bölümsüz II reddedilir', () => {
  const mix = combineRequirement([{ zone: '1', substance: { name: 'hidrojen', group: 'IIC', ait_C: 560 } }, { zone: '1', substance: { name: 'asetilen', group: 'IIC', ait_C: 305 } }]);
  assert.equal(mix.gas.h2, false);
  assert.deepEqual(codes(checkEquipment(normalizeEx('Ex db IIB+H2 T4 Gb'), mix)), ['EX.GRUP']);
  const h2 = combineRequirement([{ zone: '1', substance: { name: 'hidrojen', group: 'IIC', ait_C: 560 } }, { zone: '2', substance: { group: 'IIA', ait_C: 450 } }]);
  assert.equal(h2.gas.h2, true, 'IIA kaynak hidrojen koşulunu bozmaz');
  assert.equal(checkEquipment(normalizeEx('Ex db IIB+H2 T4 Gb'), h2).ok, true);
  const iic = combineRequirement([{ zone: '1', substance: { group: 'IIC', ait_C: 500 } }]);
  const r = checkEquipment(normalizeEx('Ex d II T4 Gb'), iic);
  assert.deepEqual(codes(r), ['EX.GRUP']); assert.match(r.issues[0].message, /alt grup IIA \/ IIB \/ IIC zorunlu/);
  assert.equal(checkEquipment(normalizeEx('Ex ia II T4 Ga'), iic).ok, false);
  assert.equal(checkEquipment(normalizeEx('Ex e II T4 Gb'), iic).ok, true, 'e korumada alt bölümsüz II kabul');
  assert.equal(gasGroupOk('II', 'IIA', false, ['db']), false);
  assert.equal(gasGroupOk('II', 'IIA', false, ['eb']), true);
});

test('atex-fix: etiketsiz bölge sınırında delik halkası aynı bölgeye katılır (delikteki ekipman bölge dışı)', () => {
  const { loops } = sourceLoops({ kind: 'line', pts: [[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]] }, 1);
  assert.equal(loops.length, 2); assert.ok(loops.some((lp) => loopArea(lp) < 0));
  const ents = loops.map((lp, i) => ({ id: i, sheet: 'Model', e: { type: 'LWPOLYLINE', layer: 'EX-BOLGE-2', flag: 1, vertices: lp.map((p) => ({ x: p.x, y: p.y, bulge: p.b || 0 })) } }));
  ents.push({ id: 'L1', sheet: 'Model', e: { type: 'INSERT', name: 'VC_LAMBA', layer: '0', insertionPoint: { x: 5, y: 5 } } });
  ents.push({ id: 'L2', sheet: 'Model', e: { type: 'INSERT', name: 'VC_LAMBA', layer: '0', insertionPoint: { x: 0, y: 5 } } });
  const a = auditDrawing({ entities: ents });
  assert.equal(a.zones.length, 1); assert.equal(a.zones[0].loops.length, 2); assert.equal(a.zones[0].refs.length, 2);
  assert.deepEqual(a.rows.map((r) => r.ref.id), ['L2']);
  // aynı yönlü iç içe iki etiketsiz sınır ayrı bölge kalır
  const sq = (s, ccwDir = true) => { const v = [[-s, -s], [s, -s], [s, s], [-s, s]]; return (ccwDir ? v : v.reverse()).map(([x, y]) => ({ x, y, bulge: 0 })); };
  const z2 = zonesFromEntities([{ id: 1, e: { type: 'LWPOLYLINE', layer: 'EX-BOLGE-1', flag: 1, vertices: sq(5) } }, { id: 2, e: { type: 'LWPOLYLINE', layer: 'EX-BOLGE-1', flag: 1, vertices: sq(2) } }]);
  assert.equal(z2.length, 2);
  // ters yönlü ama farklı bölge türü → birleşmez
  const z3 = zonesFromEntities([{ id: 1, e: { type: 'LWPOLYLINE', layer: 'EX-BOLGE-2', flag: 1, vertices: sq(5) } }, { id: 2, e: { type: 'LWPOLYLINE', layer: 'EX-BOLGE-1', flag: 1, vertices: sq(2, false) } }]);
  assert.equal(z3.length, 2);
});

test('atex-fix: ayrıştırıcı — ilişkili cihaz [Ex …], ayrık "T 135 °C", koruma tipi h', () => {
  let p = parseExMarking('[Ex ia Ga] IIC');
  assert.equal(p.gas.associated, true); assert.equal(p.gas.epl, 'Ga'); assert.deepEqual(p.gas.protection, ['ia']);
  assert.ok(!p.warnings.some((w) => /tanınmayan/.test(w))); assert.ok(p.warnings.some((w) => /ilişkili cihaz/.test(w)));
  const iic = combineRequirement([{ zone: '1', substance: { group: 'IIC', ait_C: 500 } }]);
  const r = checkEquipment(normalizeEx('[Ex ia Ga] IIC'), iic);
  assert.equal(r.ok, false); assert.deepEqual(codes(r), ['EX.EPL']); assert.match(r.issues[0].message, /ilişkili cihaz/);
  // saha cihazı + ilişkili devre parantezi: cihaz Gb, parantez yok sayılır
  p = parseExMarking('Ex db [ia Ga] IIC T4 Gb');
  assert.equal(p.gas.associated, undefined); assert.equal(p.gas.epl, 'Gb'); assert.deepEqual(p.gas.protection, ['db']); assert.deepEqual(p.warnings, []);
  assert.equal(checkEquipment(normalizeEx('Ex db [ia Ga] IIC T4 Gb'), iic).ok, true);
  p = parseExMarking('Ex db IIC T 135 °C Gb');
  assert.equal(p.gas.tmax_C, 135); assert.deepEqual(p.warnings, []);
  assert.equal(parseExMarking('Ex tb IIIC T 85 °C Db').dust.tmax_C, 85);
  p = parseExMarking('Ex h IIB T4 Gb');
  assert.deepEqual(p.warnings, []); assert.deepEqual(p.gas.protection, ['h']); assert.equal(p.gas.epl, 'Gb');
});
