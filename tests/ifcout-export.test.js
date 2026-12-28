// IFC4 dışa aktarma (src/ifc/collect.js + export.js + psets.js): sınıf eşlemesi, yeniden açmada sayımların eşitliği (yerleşik
// STEP okuyucu + ifcin yükleyicisi), belirlenimci GlobalId, özellik / miktar kümeleri, ilişkiler, devreler, geometri.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixtureDoc, fixtureProject, runSteps, ins } from './ifcout-fixture.js';
import { collectExport, makeXf, parseBlockMap, DEFAULT_HEIGHTS } from '../src/ifc/collect.js';
import { exportIfc, verifyExport, productCounts } from '../src/ifc/export.js';
import { psetsFor, buildPset, PSETS, IFC_CLASSES, predefinedOf } from '../src/ifc/psets.js';
import { validIfcGuid } from '../src/ifc/guid.js';
import { parseStep, str, isRef } from '../src/ifc/step.js';
import { loadModelSteps } from '../src/ifc/model.js';
import { webIfcCounts } from '../src/ifc/ids.js';
import { computeProject } from '../src/panel.js';
import { CadDocument } from '../src/document.js';

const near = (a, b, tol, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} beklenen ${b}, bulunan ${a}`);
const build = (doc = fixtureDoc(), o = {}, e = {}) => {
  const model = collectExport(doc, { project: fixtureProject(), computeProject, unitMm: 1, ...o });
  const res = exportIfc(model, { seed: doc.uid, time: 1765497600, name: 'ornek.ifc', ...e });
  return { doc, model, res };
};
const byCls = (items, cls) => items.filter((i) => i.cls === cls);

test('eşleme: semboller, pano cetvelinden koruma cihazları, kablo, tava, mahal, VSOLID; şema / kapalı katman / tanınmayan blok atlanır', () => {
  const { model } = build();
  const I = model.items;
  assert.equal(byCls(I, 'IfcLightFixture').length, 4);
  assert.deepEqual(byCls(I, 'IfcLightFixture').map((i) => i.pre), ['POINTSOURCE', 'POINTSOURCE', 'DIRECTIONSOURCE', 'SECURITYLIGHTING']);
  assert.deepEqual(byCls(I, 'IfcOutlet').map((i) => i.pre), ['POWEROUTLET', 'DATAOUTLET']);
  assert.deepEqual(byCls(I, 'IfcSwitchingDevice').map((i) => i.pre), ['TOGGLESWITCH']);
  assert.equal(byCls(I, 'IfcElectricDistributionBoard').length, 2, 'TP-1 (sembol) + TP-1A (cetvel, gövdesiz)');
  // TP-1: ana + 4 devre kesicisi + 3 KAK + TP-1A besleme = 9; TP-1A: ana + 1 kesici + 1 KAK = 3
  const pd = byCls(I, 'IfcProtectiveDevice');
  assert.equal(pd.length, 12);
  assert.equal(pd.filter((d) => d.pre === 'RESIDUALCURRENTCIRCUITBREAKER').length, 4);
  assert.ok(pd.every((d) => d.parent));
  const cb1 = pd.find((d) => d.p.circuit === 'TP-1/1' && d.pre === 'CIRCUITBREAKER');
  assert.equal(cb1.p.ratedCurrent, 6, 'InUsed (computeProject)');
  assert.equal(cb1.p.catalogId, 'GEN-MCB-B6');
  assert.equal(pd.find((d) => d.name === 'TP-1 ana şalter').p.ratedCurrent, 40);
  assert.equal(byCls(I, 'IfcCableSegment').length, 2);
  assert.deepEqual(byCls(I, 'IfcCableCarrierSegment').map((i) => i.pre), ['CABLETRAYSEGMENT', 'CABLELADDERSEGMENT']);
  assert.equal(byCls(I, 'IfcSpace').length, 2);
  assert.equal(byCls(I, 'IfcBuildingElementProxy').length, 1);
  assert.deepEqual(model.skipped, { schematic: 1, hidden: 1, unknownBlocks: 1, badGeometry: 0, noUid: 0 });
  // yükseklikler: oda tavanı (3 m), ARMATURTIPI kotu (2,6 m), acil (2,4 m), priz 0,4, anahtar 1,1, tava çizim Z'si
  const L = byCls(I, 'IfcLightFixture');
  assert.deepEqual(L.map((l) => l.at[2]), [3, 3, 2.6, 2.4]);
  assert.equal(byCls(I, 'IfcOutlet')[0].at[2], DEFAULT_HEIGHTS.outlet);
  near(byCls(I, 'IfcCableCarrierSegment')[0].at[2], 2.8, 1e-12);
  assert.equal(byCls(I, 'IfcCableCarrierSegment')[1].at[2], DEFAULT_HEIGHTS.tray);
  // koordinat: mm → m
  assert.deepEqual(L[0].at.slice(0, 2), [1, 1]);
  near(byCls(I, 'IfcSpace')[1].p.area, 12, 1e-9, 'L oda alanı');
  assert.equal(byCls(I, 'IfcSpace')[1].body.depth, 2.8);
  // devreler
  const c1 = model.circuits.find((c) => c.key === 'TP-1/1');
  assert.equal(c1.kind, 'aydinlatma');
  assert.equal(c1.members.length, 4 + 2 + 1, '4 armatür + kesici + KAK + kablo');
});

test('yeniden açma: tür sayıları ve ürün sayıları eşit, GlobalId geçerli ve tekil, kopuk başvuru yok', () => {
  const { res } = build();
  const expected = productCounts(res.products);
  assert.deepEqual(expected, {
    IFCLIGHTFIXTURE: 4, IFCOUTLET: 2, IFCSWITCHINGDEVICE: 1, IFCELECTRICDISTRIBUTIONBOARD: 2, IFCPROTECTIVEDEVICE: 12,
    IFCCABLESEGMENT: 2, IFCCABLECARRIERSEGMENT: 2, IFCSPACE: 2, IFCBUILDINGELEMENTPROXY: 1,
  });
  const v = verifyExport(res.text, res.counts);
  assert.ok(v.ok, JSON.stringify({ mm: v.mismatches, bad: v.badGuids, dup: v.dupGuids, d: v.danglingRefs }));
  assert.equal(v.schema, 'IFC4');
  for (const [t, n] of Object.entries(expected)) assert.equal(v.counts[t], n, t);
  assert.ok(res.products.every((p) => validIfcGuid(p.guid)));
  // tüm IfcRoot kayıtları: ürünler + tipler + kümeler + ilişkiler + uzamsal yapı
  assert.ok(v.guidCount > res.products.length * 2);
});

test('ifcin yükleyicisiyle yeniden açma: eleman ve mahal sayıları, mahal alanları Qto ile ±%1, kat kotu', () => {
  const { res, model } = build(undefined, {}, { storey: { name: 'Zemin', elevation: 3.2 } });
  const W = runSteps(loadModelSteps(res.text, { name: 'ornek.ifc' }));
  const withBody = model.items.filter((i) => i.cls !== 'IfcSpace' && i.body).length;
  assert.equal(W.summary.counts.elements, withBody);
  assert.equal(W.summary.counts.spaces, 2);
  assert.equal(W.summary.storeys.length, 1);
  assert.equal(W.summary.storeys[0].name, 'Zemin');
  near(W.summary.storeys[0].elevation, 3.2, 1e-9);
  assert.equal(W.summary.stats.unsupported && Object.keys(W.summary.stats.unsupported).length, 0);
  for (const sp of W.summary.spaces) {
    assert.ok(Math.abs(sp.area - sp.q.NetFloorArea) / sp.q.NetFloorArea < 0.01, `${sp.name}: ${sp.area} / ${sp.q.NetFloorArea}`);
    near(sp.zmin, 3.2, 1e-6, 'mahal tabanı = kat kotu');
  }
  assert.deepEqual(W.summary.spaces.map((s) => s.name).sort(), ['Ofis A', 'Toplantı']);
  // armatürün dünya konumu: x = 1 m, üstü 3,2 + 3 m
  const lum = W.elements.find((e) => e.type === 'IFCLIGHTFIXTURE' && e.name === '-E1');
  near(lum.bbox[0] + 0.3, 1, 1e-5); near(lum.bbox[5], 6.2, 1e-5);
});

test('belirlenimci GlobalId: aynı çizim → aynı GUID; zaman damgası yalnız başlığı değiştirir; yeni UID → yeni GUID', () => {
  const a = build(undefined, {}, { time: 1 });
  const b = build(undefined, {}, { time: 999999 });
  // fixtureDoc her çağrıda yeni UID üretir — aynı çizimi sınamak için ikinci dışa aktarma aynı belgeden yapılır
  const doc = fixtureDoc();
  const x1 = build(doc, {}, { time: 1 }), x2 = build(doc, {}, { time: 1 }), x3 = build(doc, {}, { time: 50 });
  assert.equal(x1.res.text, x2.res.text, 'aynı girdi → bayt bayt aynı dosya');
  assert.deepEqual([...x1.res.guids], [...x3.res.guids]);
  const strip = (t) => t.replace(/FILE_NAME\([^;]*;/, '').replace(/IFCOWNERHISTORY\([^;]*;/, '');
  assert.equal(strip(x1.res.text), strip(x3.res.text));
  // .vcad gidiş-dönüşü (UID'ler korunur) → aynı GUID'ler
  const doc2 = new CadDocument();
  doc2.loadNative(JSON.parse(JSON.stringify(doc.toNative())), 'kopya.vcad');
  assert.equal(doc2.items.size, doc.items.size);
  assert.equal(doc2.uid, doc.uid, 'belge UID\'si .vcad ile korunur');
  const y = build(doc2, {}, { time: 1 });
  assert.deepEqual([...y.res.guids].sort(), [...x1.res.guids].sort());
  // farklı belgeler (farklı UID'ler) farklı GUID'ler verir; tohum değişirse de değişir
  assert.notDeepEqual([...a.res.guids.values()], [...b.res.guids.values()]);
  const z = build(doc, {}, { time: 1, seed: 'baska-belge' });
  assert.notEqual(z.res.guids.get(x1.res.products[0].key), x1.res.guids.get(x1.res.products[0].key));
  // nesne anahtarı UID'dir
  const lum = x1.model.items[0];
  assert.equal(lum.key, [...doc.items.values()].find((it) => it.e.name === 'VC_ARMATUR_PANEL').e.uid);
});

test('ilişkiler: uzamsal ağaç, kapsama, pano → koruma birleşimi, tipler, devre grupları', () => {
  const { res } = build();
  const M = parseStep(res.text);
  const one = (t) => M.byType(t).map((id) => M.get(id));
  const name = (r) => str(M.get(r.ref)?.args?.[2]);
  const agg = one('IFCRELAGGREGATES');
  const whole = (t) => agg.filter((r) => M.typeOf(r.args[4].ref) === t);
  assert.equal(whole('IFCPROJECT')[0].args[5].length, 1);
  assert.equal(M.typeOf(whole('IFCSITE')[0].args[5][0].ref), 'IFCBUILDING');
  assert.equal(whole('IFCBUILDINGSTOREY')[0].args[5].length, 2, 'mahaller kata birleşik');
  const boards = whole('IFCELECTRICDISTRIBUTIONBOARD');
  assert.equal(boards.length, 2);
  assert.deepEqual(boards.map((r) => r.args[5].length).sort((p, q) => p - q), [3, 9]);
  const cont = one('IFCRELCONTAINEDINSPATIALSTRUCTURE');
  assert.equal(cont.length, 1);
  assert.equal(cont[0].args[4].length, 4 + 2 + 1 + 2 + 2 + 2 + 1, 'koruma cihazları ve mahaller kapsamada değil');
  // tipler: her ürün (mahal hariç) tam bir tipe bağlı; tipler IfcRelDeclares ile projede
  const typed = new Set();
  for (const r of one('IFCRELDEFINESBYTYPE')) for (const o of r.args[4]) { assert.ok(!typed.has(o.ref)); typed.add(o.ref); }
  assert.equal(typed.size, res.products.filter((p) => p.cls !== 'IfcSpace').length);
  const decl = one('IFCRELDECLARES')[0];
  assert.equal(decl.args[5].length, one('IFCRELDEFINESBYTYPE').length);
  assert.equal(M.byType('IFCLIGHTFIXTURETYPE').length, 3, 'panel, spot, acil');
  // devreler
  const circ = one('IFCDISTRIBUTIONCIRCUIT');
  assert.ok(circ.length >= 3);
  const c1 = circ.find((c) => c.args[2] === 'TP-1/1');
  assert.equal(c1.args[6].enum, 'LIGHTING');
  const grp = one('IFCRELASSIGNSTOGROUP').find((g) => g.args[6].ref === M.byType('IFCDISTRIBUTIONCIRCUIT').find((id) => M.get(id).args[2] === 'TP-1/1'));
  assert.equal(grp.args[4].length, 7);
  assert.equal(M.byType('IFCRELSERVICESBUILDINGS').length, circ.length);
  assert.ok(isRef(cont[0].args[5]));
  assert.ok(name(cont[0].args[5]) === 'Kat 1');
});

test('özellik kümeleri: Pset_LightFixtureTypeCommon, Pset_ElectricalDeviceCommon, KAK duyarlılığı, Qto_SpaceBaseQuantities, Pset_VoltCAD', () => {
  const { res } = build();
  const M = parseStep(res.text);
  const psetsOf = (oid) => {
    const out = {};
    for (const rid of M.byType('IFCRELDEFINESBYPROPERTIES')) {
      const r = M.get(rid);
      if (!r.args[4].some((x) => x.ref === oid)) continue;
      const d = M.get(r.args[5].ref);
      const props = {};
      for (const pr of d.type === 'IFCPROPERTYSET' ? d.args[4] : d.args[5]) {
        const p = M.get(pr.ref);
        props[p.args[0]] = p.type === 'IFCPROPERTYSINGLEVALUE' ? p.args[2] : p.type === 'IFCPROPERTYENUMERATEDVALUE' ? p.args[2][0] : p.args[3];
      }
      out[d.args[2]] = props;
    }
    return out;
  };
  const prod = (pred) => res.products.find(pred);
  const lum = psetsOf(prod((p) => p.name === '-E1').id);
  assert.deepEqual(lum.Pset_LightFixtureTypeCommon.TotalWattage, { type: 'IFCPOWERMEASURE', value: 36 });
  assert.equal(lum.Pset_LightFixtureTypeCommon.Reference.value, 'GEN-LUM-001');
  assert.equal(lum.Pset_LightFixtureTypeCommon.Status.value, 'NEW');
  assert.equal(lum.Pset_LightFixtureTypeCommon.LightFixtureMountingType.value, 'RECESSED');
  assert.equal(lum.Pset_VoltCAD.Devre.value, 'TP-1/1');
  assert.equal(lum.Pset_VoltCAD.DT.value, '-E1');
  assert.equal(lum.Pset_VoltCAD.KatalogKimligi.value, 'GEN-LUM-001');
  assert.equal(lum.Pset_VoltCAD.Guc.value, 36);
  assert.match(lum.Pset_VoltCAD.UID.value, /^[0-9a-z]{25}$/);
  const spot = psetsOf(prod((p) => p.pre === 'DIRECTIONSOURCE').id);
  assert.equal(spot.Pset_VoltCAD.ArmaturTipi.value, 'SPOT-A');
  const out = psetsOf(prod((p) => p.pre === 'POWEROUTLET').id);
  assert.equal(out.Pset_OutletTypeCommon.NumberOfSockets.value, 2);
  assert.deepEqual(out.Pset_OutletTypeCommon.IsPluggableOutlet, { type: 'IFCLOGICAL', value: { enum: 'T' } });
  assert.equal(out.Pset_ElectricalDeviceCommon.RatedCurrent.value, 16);
  const sw = psetsOf(prod((p) => p.cls === 'IfcSwitchingDevice').id);
  assert.equal(sw.Pset_SwitchingDeviceTypeCommon.SwitchFunction.value, 'DOUBLETHROWSWITCH');
  const rcd = psetsOf(prod((p) => p.name === 'TP-1-1 KAK 30 mA A').id);
  near(rcd.Pset_ProtectiveDeviceTypeResidualCurrentCircuitBreaker.Sensitivity.value, 0.03, 1e-12);
  const cab = psetsOf(prod((p) => p.cls === 'IfcCableSegment').id);
  assert.equal(cab.Pset_CableSegmentTypeCableSegment.NumberOfCores.value, 3);
  assert.ok(cab.Pset_CableSegmentTypeCableSegment.OverallDiameter.value > 0.005);
  near(cab.Pset_VoltCAD.Uzunluk.value, 1.9, 1e-9, 'güzergâh boyu (m)');
  const tray = psetsOf(prod((p) => p.pre === 'CABLELADDERSEGMENT').id);
  near(tray.Pset_CableCarrierSegmentTypeCableLadderSegment.NominalWidth.value, 0.2, 1e-12);
  const sp = psetsOf(prod((p) => p.name === 'Toplantı').id);
  near(sp.Qto_SpaceBaseQuantities.NetFloorArea, 12, 1e-9);
  near(sp.Qto_SpaceBaseQuantities.Height, 2.8, 1e-12);
  near(sp.Qto_SpaceBaseQuantities.GrossVolume, 33.6, 1e-9);
  // VoltCAD kümesi kapatılabilir / yeniden adlandırılabilir
  const { res: r2 } = build(undefined, {}, { custom: false });
  assert.ok(!/Pset_VoltCAD/.test(r2.text));
  const { res: r3 } = build(undefined, {}, { customPset: 'VoltCAD_Elektrik' });
  assert.ok(/'VoltCAD_Elektrik'/.test(r3.text) && !/Pset_VoltCAD/.test(r3.text));
});

test('pset tablosu: numaralandırmalar doğrulanır, boş değerler atılır, sınıf PredefinedType denetimi', () => {
  const s = buildPset('Pset_LightFixtureTypeCommon', { Status: 'yanlis', TotalWattage: '', NumberOfSources: 2 });
  assert.deepEqual(s.props.map((p) => p.name), ['Status', 'NumberOfSources']);
  assert.equal(s.props[0].value, 'OTHER');
  assert.throws(() => buildPset('Pset_Yok', {}));
  assert.equal(predefinedOf('IfcOutlet', 'dataoutlet'), 'DATAOUTLET');
  assert.equal(predefinedOf('IfcOutlet', 'X'), 'NOTDEFINED');
  for (const [, def] of Object.entries(PSETS)) for (const c of def.applies) assert.ok(IFC_CLASSES[c] || /Type$/.test(c) || c === 'IfcSpace' || c === 'IfcDistributionElement', c);
  const sets = psetsFor({ cls: 'IfcSpace', p: { area: 10, height: 3 } }, { custom: false });
  assert.deepEqual(sets.map((x) => x.name), ['Pset_SpaceCommon', 'Qto_SpaceBaseQuantities']);
  assert.ok(sets[1].qto);
});

test('geometri: kutu (SweptSolid), üçgen ağ (Tessellation, kapalı), mahal ekstrüzyonu, eksen; IfcSweptDiskSolid seçeneği', () => {
  const { res } = build();
  const M = parseStep(res.text);
  const reps = M.byType('IFCSHAPEREPRESENTATION').map((id) => M.get(id).args);
  const kinds = reps.map((a) => `${a[1]}:${a[2]}`);
  assert.ok(kinds.includes('Body:SweptSolid'));
  assert.ok(kinds.includes('Body:Tessellation'));
  assert.ok(kinds.includes('Axis:Curve3D'));
  for (const id of M.byType('IFCTRIANGULATEDFACESET')) {
    const a = M.get(id).args;
    const n = M.get(a[0].ref).args[0].length;
    assert.equal(a[2].enum, 'T');
    for (const t of a[3]) for (const k of t) assert.ok(k >= 1 && k <= n);
  }
  const { res: r2, model } = build(undefined, { cableBody: 'swept' });
  assert.equal(parseStep(r2.text).byType('IFCSWEPTDISKSOLID').length, 2);
  assert.ok(byCls(model.items, 'IfcCableSegment').every((c) => c.body.kind === 'disk'));
  const { res: r3 } = build(undefined, { cableBody: 'none' });
  assert.equal(parseStep(r3.text).byType('IFCSWEPTDISKSOLID').length, 0);
  // VSOLID hacmi korunur (0,5 × 0,4 × 1,2 m)
  const W = runSteps(loadModelSteps(res.text));
  const px = W.elements.find((e) => e.type === 'IFCBUILDINGELEMENTPROXY');
  near(px.bbox[3] - px.bbox[0], 0.5, 1e-6); near(px.bbox[5] - px.bbox[2], 1.2, 1e-6);
  // anahtar 90° döndürülmüş: kutunun uzun ekseni (0,08) y yönünde değil — x ve y boyutları yer değiştirir
  const sw = W.elements.find((e) => e.type === 'IFCSWITCHINGDEVICE');
  near(sw.bbox[4] - sw.bbox[1], 0.08, 1e-6); near(sw.bbox[3] - sw.bbox[0], 0.05, 1e-6);
});

test('seçenekler: içerik süzgeçleri, montaj yükseklikleri, kullanıcı blok eşlemesi, federasyon yerleşimi', () => {
  const doc = fixtureDoc();
  const only = build(doc, { include: { breakers: false, cables: false, trays: false, spaces: false, solids: false, unplacedPanels: false } }).model;
  assert.deepEqual([...new Set(only.items.map((i) => i.cls))].sort(), ['IfcElectricDistributionBoard', 'IfcLightFixture', 'IfcOutlet', 'IfcSwitchingDevice']);
  const hi = build(doc, { heights: { outlet: 0.3, switch: 1.2 } }).model;
  assert.equal(byCls(hi.items, 'IfcOutlet')[0].at[2], 0.3);
  assert.equal(byCls(hi.items, 'IfcSwitchingDevice')[0].at[2], 1.2);
  const warnings = [];
  const bm = parseBlockMap('# yorum\nMOBILYA_MASA = IfcOutlet:DATAOUTLET\nbozuk satır\nX = IfcYok', warnings);
  assert.deepEqual(bm, { MOBILYA_MASA: { cls: 'IfcOutlet', pre: 'DATAOUTLET' } });
  assert.equal(warnings.length, 2);
  const mapped = build(doc, { blockMap: bm }).model;
  assert.equal(byCls(mapped.items, 'IfcOutlet').length, 3);
  assert.equal(mapped.skipped.unknownBlocks, 0);
  // kapalı katman dahil edilebilir
  assert.equal(byCls(build(doc, { onlyVisible: false }).model.items, 'IfcLightFixture').length, 5);
  // içe aktarılmış IFC yerleşiminin tersi: çizim = IFC·k + (ox, oy) → IFC = (çizim − o) / k
  const xf = makeXf({ place: { k: 1000, ox: 500, oy: -1000 } });
  const m = build(doc, { xf }).model;
  assert.deepEqual(m.items[0].at.slice(0, 2), [0.5, 2]);
  assert.equal(makeXf({ unitMm: 10 }).s, 0.01);
  // ARMATURTIPI atanmış VoltCAD dışı blok armatür sayılır
  const d2 = new CadDocument();
  d2.addEntities('t', [ins('OZEL_ARM', 0, 0, {}, { _illum: { t: 'TIP-1' } })]);
  assert.equal(collectExport(d2, { unitMm: 1 }).items[0].cls, 'IfcLightFixture');
});

test('web-ifc ile sayım (sahte API): sözleşme ve tür kodları', async () => {
  const { res } = build();
  const M = parseStep(res.text);
  const codes = { IFCLIGHTFIXTURE: 1, IFCOUTLET: 2, IFCSPACE: 3 };
  const names = Object.fromEntries(Object.entries(codes).map(([k, v]) => [v, k]));
  class IfcAPI {
    async Init() { this.ok = true; }
    OpenModel(bytes) { assert.ok(this.ok); assert.ok(bytes instanceof Uint8Array); return 7; }
    GetLineIDsWithType(id, code) { assert.equal(id, 7); const a = M.byType(names[code]); return { size: () => a.length, get: (i) => a[i] }; }
    CloseModel(id) { this.closed = id; }
  }
  const cnt = await webIfcCounts(new TextEncoder().encode(res.text), { IfcAPI, ...codes }, ['IFCLIGHTFIXTURE', 'IFCOUTLET', 'IFCSPACE', 'IFCYOK']);
  assert.deepEqual(cnt, { IFCLIGHTFIXTURE: 4, IFCOUTLET: 2, IFCSPACE: 2 });
  await assert.rejects(() => webIfcCounts(new Uint8Array(1), {}, []), /web-ifc bileşeni geçersiz/);
});
