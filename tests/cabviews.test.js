// Pano 2B/3B görünüşleri (P9/P10) ve NC delik/kesim DXF'i (P8) — Dalga 3D "cabviews" saf mantık testleri.
// Katalog kayıtları KURGUSALDIR (test-…); beklenen değerler yorumlarda elle hesaplanmıştır.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { LibreDwg, Dwg_File_Type } from '@mlightcad/libredwg-web';
import { analyzeCabinet } from '../src/cabinet.js';
import { examplePanel, computePanel } from '../src/panel.js';
import {
  viewModel, cabinetViews, dimTable, cabinet3dBoxes, boxMesh, boxTriangles, boxSummary, mechShape, normalizeViewSettings, VIEW_LAYERS,
} from '../src/cabinet/views.js';
import {
  ncModel, writeNcDxf, scanNcDxf, holeStations, drillLayer, doorCutout, ncEntities, roundedRect, normalizeNcSettings, NC_LAYERS, IEC61554_CUT,
} from '../src/cabinet/ncdxf.js';
import { checkClosed, meshVolume } from '../src/kernel3d/mesh.js';

const near = (a, b, tol = 1e-6, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} beklenen ${b}, bulunan ${a}`);

// Kurgusal katalog: plakaya vidalanan kompakt şalter (delik şablonlu), ön yüz konturu + derinlik verilmiş ek cihaz, kapı cihazları
const CAT = {
  'test-mccb': { id: 'test-mccb', kind: 'MCCB', mech: { W: 105, H: 165, D: 90, drillPatterns: [{ x: 10, y: 10, d: 5.5 }, { x: 95, y: 10, d: 5.5 }, { x: 52.5, y: 155, d: 5.5 }] } },
  'test-psu': { id: 'test-psu', kind: 'OTHER', mech: { W: 54, H: 90, D: 60, mountOn: ['TH35'], footprint: { W: 50, H: 80 }, depth: 110 } },
  'test-lamba': { id: 'test-lamba', kind: 'OTHER', mech: { W: 30, H: 30, D: 45, cutout: { d: 16 } } },
};
const lookup = (id) => CAT[id] || null;

function sample({ door = true, extra = [] } = {}) {
  const pn = examplePanel();
  const res = computePanel(pn);
  const cab = {
    mode: 'manual', enclosure: { W: 600, H: 800, D: 250 }, extra,
    door: door ? [
      { tag: '-P1', name: 'Ölçü aleti', x: 100, y: 600, W: 96, H: 96, D: 60 }, // IEC 61554 96 → 92 kesim
      { tag: '-S1', name: 'Düğme', x: 300, y: 620, W: 30, H: 30, D: 50 }, // kare ≤ 32 → Ø22,3
      { tag: '-H1', name: 'Lamba', x: 400, y: 620, W: 30, H: 30, D: 45, catalogId: 'test-lamba' }, // katalog Ø16
      { tag: '-A1', name: 'Panel', x: 150, y: 400, W: 120, H: 60, D: 40 }, // kural dışı → 116 × 56 varsayım
    ] : [],
  };
  const A = analyzeCabinet({ pn, res, cab, lookup });
  return { pn, res, cab, A };
}

// ---------------------------------------------------------------- 2B görünüşler

test('görünüş ölçüleri pano modeliyle aynı: ön (G, Y, plaka, ray zinciri), yan (D zinciri), üst, kapı', () => {
  const { A } = sample();
  const V = cabinetViews(A, {});
  const T = dimTable(V.dims);
  const { enc, layout } = A;
  // ön görünüş
  assert.equal(T['front.W'], enc.W); assert.equal(T['front.H'], enc.H);
  assert.equal(T['front.plateW'], layout.plate.W); assert.equal(T['front.plateH'], layout.plate.H);
  assert.equal(T['front.plateL'], layout.plate.x0); assert.equal(T['front.plateB'], layout.plate.y0);
  near(T['front.plateL'] + T['front.plateW'] + T['front.plateR'], enc.W);
  near(T['front.plateB'] + T['front.plateH'] + T['front.plateT'], enc.H);
  // ray zinciri: plaka altı → raylar → plaka üstü toplamı = plaka yüksekliği; ilk parça = 1. ray ekseni yüksekliği (plaka koordinatı)
  const railDims = V.dims.filter((d) => d.view === 'front' && d.id.startsWith('rail'));
  const rails = layout.rails.filter((r) => r.kind === 'rail').sort((a, b) => a.y - b.y);
  assert.equal(railDims.length, rails.length + 1);
  near(railDims.reduce((a, d) => a + d.measured, 0), layout.plate.H, 1e-6);
  near(railDims[0].measured, rails[0].y, 1e-6);
  // yan görünüş: z_kapı = 250 − 20 = 230; en önde kanal 80 mm (cihazlar 7,5 + 70 = 77,5) → kapı boşluğu 150
  assert.equal(T['side.D'], 250); assert.equal(T['side.H'], 800);
  assert.equal(T['side.plateOffset'], 20); assert.equal(T['side.front'], 80); assert.equal(T['side.doorClear'], 150);
  near(T['side.doorClear'] + T['side.front'] + T['side.plateOffset'], enc.D);
  assert.equal(V.VM.gov, 'kanal V1');
  // üst ve kapı
  assert.equal(T['top.W'], 600); assert.equal(T['top.D'], 250);
  assert.equal(T['door.W'], 600); assert.equal(T['door.H'], 800);
  assert.equal(T['door.x:k:0'], 100); assert.equal(T['door.y:k:0'], 600);
  // her ölçünün model değeri = geometriden okunan değer
  for (const d of V.dims) near(d.measured, d.value, 1e-6, `${d.view}.${d.id}`);
  // ölçüler yerel DIMENSION nesneleridir; katman E-PANO-OLCU
  const dimEnts = V.entities.filter((e) => e.type === 'DIMENSION');
  assert.equal(dimEnts.length, V.dims.length);
  assert.ok(dimEnts.every((e) => e._native && e.layer === VIEW_LAYERS.dim));
});

test('birim ölçeği: metre çizimde (k = 0,001) DIMENSION geometrisi × DIMLFAC = mm değeri', () => {
  const { A } = sample({ door: false });
  const V = cabinetViews(A, { k: 0.001, at: [10, 20] });
  const W = V.entities.find((e) => e.type === 'DIMENSION' && Math.abs(e.rotationAngle) < 1e-9 && Math.abs(Math.abs(e.subDefinitionPoint2.x - e.subDefinitionPoint1.x) - 0.6) < 1e-9);
  assert.ok(W);
  near(Math.abs(W.subDefinitionPoint2.x - W.subDefinitionPoint1.x) * W._lfac, 600, 1e-6);
  // gövde dikdörtgeni noktadan başlar
  const frame = V.entities.find((e) => e.type === 'LWPOLYLINE' && e.layer === VIEW_LAYERS.frame);
  near(frame.vertices[0].x, 10, 1e-9); near(frame.vertices[2].y, 20.8, 1e-9);
});

test('izdüşüm yerleşimi ISO 5456-2: 1. açı yan solda / üst altta, 3. açı yan sağda / üst üstte; kapı görünüşü yalnız kapı cihazı varsa', () => {
  const { A } = sample();
  const V1 = cabinetViews(A, { settings: { angle: 1 } });
  assert.ok(V1.views.side.origin[0] < 0 && V1.views.side.origin[1] === 0);
  assert.ok(V1.views.top.origin[1] < 0 && V1.views.top.origin[0] === 0);
  assert.ok(V1.views.door.origin[0] > 600);
  const V3 = cabinetViews(A, { settings: { angle: 3 } });
  assert.ok(V3.views.side.origin[0] > 600);
  assert.ok(V3.views.top.origin[1] > 800);
  assert.ok(V3.views.door.origin[0] < 0);
  // görünüşler çakışmaz (sınır kutuları)
  for (const V of [V1, V3]) {
    const boxes = Object.values(V.views).map((v) => [v.origin[0] + v.bbox[0], v.origin[1] + v.bbox[1], v.origin[0] + v.bbox[2], v.origin[1] + v.bbox[3]]);
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i], b = boxes[j];
      assert.ok(!(a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3]), `görünüşler çakışıyor ${i}/${j}`);
    }
  }
  const { A: B } = sample({ door: false });
  const V = cabinetViews(B, { settings: { top: false } });
  assert.deepEqual(Object.keys(V.views).sort(), ['front', 'side']);
  assert.deepEqual(normalizeViewSettings({ angle: '3', th: -1, side: 'x' }).angle, 3);
});

test('katalog mech.footprint / mech.depth: ön yüz konturu yerleşim kutusunda ortalanır, derinlik yan görünüşe ve 3B kutuya girer', () => {
  assert.deepEqual(mechShape(CAT['test-psu']), { w: 50, h: 80, dx: null, dy: null, d: 110 });
  assert.deepEqual(mechShape(null), { w: null, h: null, dx: null, dy: null, d: null });
  const { A } = sample({ door: false, extra: [{ name: 'Güç kaynağı', tag: '-G1', catalogId: 'test-psu' }] });
  const p = A.pack.placed.find((x) => x.tag === '-G1');
  assert.ok(p, 'güç kaynağı yerleşti');
  assert.equal(p.w, 54); // yerleşim katalog G
  const VM = viewModel(A, { lookup });
  const d = VM.devices.find((x) => x.tag === '-G1');
  // kontur 50 × 80, yerleşim kutusu 54 × 90 içinde ortalanır: dx = 2, dy = 5
  near(d.x, A.layout.plate.x0 + p.x + 2); near(d.y, A.layout.plate.y0 + p.y + 5);
  assert.equal(d.w, 50); assert.equal(d.h, 80);
  // derinlik 110: ray 7,5 + 110 = 117,5 plakadan → en önde; kapı boşluğu 230 − 117,5 = 112,5
  near(d.z1, 117.5); assert.equal(VM.gov, '-G1'); near(VM.doorClear, 112.5);
  const T = dimTable(cabinetViews(A, { lookup }).dims);
  assert.equal(T['side.front'], 117.5); assert.equal(T['side.doorClear'], 112.5);
  const b = cabinet3dBoxes(VM).find((x) => x.tag === '-G1');
  near(b.max[1] - b.min[1], 110); near(b.max[0] - b.min[0], 50);
  // footprint yoksa yerleşim kutusu: lookup verilmezse 54 × 90 (katalog G/Y)
  const d2 = viewModel(A).devices.find((x) => x.tag === '-G1');
  assert.equal(d2.w, 54); assert.equal(d2.h, 90);
});

// ---------------------------------------------------------------- 3B

test('3B: cihaz kutusu sayısı = cihaz sayısı (plaka + kapı); gövde 5 duvar, plaka, ray ve kanal kutuları; su geçirmez ağ', () => {
  const { A } = sample();
  const VM = viewModel(A, { lookup });
  const B = cabinet3dBoxes(VM);
  const S = boxSummary(B);
  assert.equal(S.device, A.pack.placed.length);
  assert.equal(S.door, A.cab.door.length);
  assert.equal(S.device + S.door, A.pack.placed.length + 4);
  assert.equal(S.shell, 5); assert.equal(S.plate, 1);
  assert.equal(S.rail, A.layout.rails.filter((r) => r.kind === 'rail').length);
  assert.equal(S.duct, A.layout.ducts.length);
  assert.equal(S.doorleaf, undefined);
  // koordinat: X = x, Y = u (kapı iç yüzü 0, arka D), Z = y; plaka cihazları plaka yüzeyinin (u = 230) önünde
  for (const b of B.filter((x) => x.kind === 'device')) { assert.ok(b.min[1] >= 0 && b.max[1] <= 230 + 1e-9); assert.ok(b.min[2] >= 0 && b.max[2] <= 800); }
  for (const b of B.filter((x) => x.kind === 'door')) assert.equal(b.min[1], 0);
  const m = boxMesh(B.find((x) => x.kind === 'device'));
  assert.ok(checkClosed(m).closed);
  const dv = B.find((x) => x.kind === 'device');
  near(meshVolume(m), (dv.max[0] - dv.min[0]) * (dv.max[1] - dv.min[1]) * (dv.max[2] - dv.min[2]), 1e-6);
  assert.equal(boxTriangles(B).length, B.length * 12 * 9);
  // ölçek ve köken; gövdesiz + kapı levhalı seçenek
  const B2 = cabinet3dBoxes(VM, { k: 0.001, origin: [5, 6, 7], shell: false, door3d: true });
  assert.equal(boxSummary(B2).shell, undefined); assert.equal(boxSummary(B2).doorleaf, 1);
  const pl = B2.find((x) => x.kind === 'plate');
  near(pl.min[0], 5 + 0.035); near(pl.min[1], 6 + 0.23); near(pl.min[2], 7 + 0.035);
});

// ---------------------------------------------------------------- NC

test('holeStations: uçtan e, aralık ≤ pitch eşit bölüm; kısa parçada tek delik', () => {
  // L = 490, e = 25 → açıklık 440; n = ⌈440/150⌉ + 1 = 4; adım 146,667
  const s = holeStations(490, 150, 25);
  assert.equal(s.length, 4); near(s[0], 25); near(s[3], 465); near(s[1] - s[0], 440 / 3, 1e-3);
  assert.deepEqual(holeStations(40, 150, 25), [20]);
  assert.deepEqual(holeStations(350, 150, 25), [25, 175, 325]); // 300 / 150 = 2 → n = 3
  assert.deepEqual(holeStations(0, 150, 25), []);
  assert.equal(drillLayer(4.2), 'NC-DELIK-4.2'); assert.equal(drillLayer(5), 'NC-DELIK-5'); assert.equal(drillLayer(22.30), 'NC-DELIK-22.3');
});

test('kapı kesimi kuralları: katalog → IEC 61554 → 22 mm seri düğme → varsayım', () => {
  const s = normalizeNcSettings({});
  assert.deepEqual(doorCutout({ w: 30, h: 30, cutout: { d: 16 } }, s), { shape: 'circle', d: 16, src: 'katalog' });
  assert.deepEqual(doorCutout({ w: 30, h: 30, cutout: { W: 25, H: 20, r: 1 } }, s), { shape: 'rect', w: 25, h: 20, r: 1, src: 'katalog' });
  assert.deepEqual(doorCutout({ w: 96, h: 96 }, s), { shape: 'rect', w: 92, h: 92, r: 0, src: 'kural' });
  assert.deepEqual(doorCutout({ w: 96, h: 48 }, s), { shape: 'rect', w: 92, h: 45, r: 0, src: 'kural' });
  assert.equal(IEC61554_CUT[144], 138);
  assert.deepEqual(doorCutout({ w: 30, h: 30 }, s), { shape: 'circle', d: 22.3, src: 'kural' });
  assert.deepEqual(doorCutout({ w: 120, h: 60 }, s), { shape: 'rect', w: 116, h: 56, r: 0, src: 'varsayım' });
  assert.equal(doorCutout({ w: 0, h: 10 }, s), null);
});

test('NC modeli: delik sayısı ve çapları beklenen (ray, kanal, katalog şablonu, kapı kesimleri); G-code yok', () => {
  const { A } = sample({ extra: [{ name: 'Kompakt şalter', tag: '-Q9', catalogId: 'test-mccb' }] });
  const VM = viewModel(A, { lookup });
  const N = ncModel(VM, { lookup });
  const plate = N.parts.find((p) => p.face === 'plate'), door = N.parts.find((p) => p.face === 'door');
  // beklenen ray + kanal delikleri: her ray/kanal ekseni için holeStations
  const s = N.settings;
  let rails = 0, ducts = 0;
  for (const r of A.layout.rails.filter((x) => x.kind === 'rail')) rails += holeStations(r.x1 - r.x0, s.railPitch, s.railEnd).length;
  for (const d of A.layout.ducts) ducts += holeStations(d.orient === 'h' ? d.w : d.h, s.ductPitch, s.ductEnd).length;
  assert.equal(plate.holes.filter((h) => h.src === 'ray').length, rails);
  assert.equal(plate.holes.filter((h) => h.src === 'kanal').length, ducts);
  assert.ok(plate.holes.filter((h) => h.src === 'ray' || h.src === 'kanal').every((h) => h.d === 4.2));
  // katalog şablonu: 3 × Ø5,5 cihaz sol alt köşesine göre (plaka koordinatı)
  const q = A.pack.placed.find((p) => p.tag === '-Q9');
  assert.equal(q.mount, 'plate');
  const kat = plate.holes.filter((h) => h.src === 'katalog');
  assert.equal(kat.length, 3); assert.ok(kat.every((h) => h.d === 5.5));
  assert.ok(kat.some((h) => Math.abs(h.x - (q.x + 10)) < 1e-6 && Math.abs(h.y - (q.y + 10)) < 1e-6));
  assert.ok(kat.some((h) => Math.abs(h.x - (q.x + 52.5)) < 1e-6 && Math.abs(h.y - (q.y + 155)) < 1e-6));
  // kapı: -P1 92×92 kesim, -A1 116×56 varsayım kesim, -S1 Ø22,3, -H1 Ø16 (katalog)
  assert.equal(door.cuts.length, 2);
  const p1 = door.cuts.find((c) => c.ref === '-P1');
  assert.deepEqual([p1.w, p1.h, p1.x, p1.y], [92, 92, 148, 648]); // merkez 100 + 48, 600 + 48
  assert.deepEqual(door.holes.map((h) => [h.ref, h.d]).sort(), [['-H1', 16], ['-S1', 22.3]]);
  assert.ok(N.warnings.some((w) => w.code === 'NC.VARSAYIM' && w.ref === '-A1'));
  assert.ok(!N.warnings.some((w) => w.code === 'NC.SABLON'));
  // özet
  assert.equal(N.summary.byD['4.2'], rails + ducts); assert.equal(N.summary.byD['5.5'], 3);
  assert.equal(N.summary.byD['22.3'], 1); assert.equal(N.summary.byD['16'], 1);
  assert.equal(N.summary.holes, rails + ducts + 5); assert.equal(N.summary.cuts, 2);
  assert.ok(!N.warnings.some((w) => w.code === 'NC.DISARI'));
  // parça yerleşimi: plaka (0,0), kapı sağında partGap
  assert.deepEqual(plate.origin, [0, 0]); assert.deepEqual(door.origin, [plate.W + 100, 0]);
});

test('NC DXF (R12): katman başına daire sayısı ve yarıçaplar özetle aynı; kesimler NC-KESIM; libredwg okur', async () => {
  const { A } = sample({ extra: [{ name: 'Kompakt şalter', tag: '-Q9', catalogId: 'test-mccb' }] });
  const N = ncModel(viewModel(A, { lookup }), { lookup, settings: { cutRadius: 2 } });
  const txt = writeNcDxf(N);
  assert.match(txt, /^999\r\n/); assert.match(txt, /AC1009/); assert.match(txt, /G-code DEGILDIR/);
  assert.ok(!/^G0?[0-3]\b/m.test(txt) && !/^M0?[36]\b/m.test(txt), 'G-code satırı olmamalı');
  const S = scanNcDxf(txt);
  const byLayer = {};
  for (const c of S.circles) byLayer[c.layer] = (byLayer[c.layer] || 0) + 1;
  const exp = Object.fromEntries(Object.entries(N.summary.byD).map(([d, n]) => [drillLayer(+d), n]));
  assert.deepEqual(byLayer, exp);
  for (const c of S.circles) near(c.r * 2, +c.layer.slice(NC_LAYERS.drillPrefix.length), 1e-9, c.layer);
  assert.equal(S.polys.filter((p) => p.layer === NC_LAYERS.cut).length, 2);
  assert.equal(S.polys.filter((p) => p.layer === NC_LAYERS.part).length, 2);
  // yuvarlatılmış köşeli kesim: 8 köşe, 4 yay (bulge = tan 22,5°)
  const cut = S.polys.find((p) => p.layer === NC_LAYERS.cut);
  assert.equal(cut.vertices.length, 8); near(cut.vertices.filter((v) => v.b).length, 4); near(cut.vertices.find((v) => v.b).b, Math.tan(Math.PI / 8), 1e-6);
  for (const L of [NC_LAYERS.cut, NC_LAYERS.part, NC_LAYERS.info, 'NC-DELIK-4.2', 'NC-DELIK-5.5', 'NC-DELIK-22.3', 'NC-DELIK-16']) assert.ok(S.layers.includes(L), L);
  // kapı dairesi kapı parçasının ötelemesiyle: -S1 merkezi (315, 635) + kapı kökeni
  const door = N.parts.find((p) => p.face === 'door');
  assert.ok(S.circles.some((c) => c.layer === 'NC-DELIK-22.3' && Math.abs(c.x - (door.origin[0] + 315)) < 1e-6 && Math.abs(c.y - 635) < 1e-6));
  // bağımsız okuyucu (libredwg) da aynı varlıkları görür
  const lib = await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
  const buf = Buffer.from(txt, 'latin1');
  const ptr = lib.dwg_read_data(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length), Dwg_File_Type.DXF);
  const db = lib.convert(ptr);
  const circ = db.entities.filter((e) => e.type === 'CIRCLE');
  assert.equal(circ.length, N.summary.holes);
  assert.equal(circ.filter((e) => e.layer === 'NC-DELIK-5.5').length, 3);
});

test('NC seçenekleri: şablonsuz plaka cihazı (NC.SABLON / köşe varsayımı), yalnız plaka, elle delik, dışarı taşma ve et kalınlığı', () => {
  // katalogsuz, plakaya monte ek cihaz (mount: 'plate')
  const { A } = sample({ door: false, extra: [{ name: 'Trafo', tag: '-T1', mount: 'plate', W: 80, H: 100, D: 90 }] });
  const VM = viewModel(A, { lookup });
  const N0 = ncModel(VM, {});
  assert.ok(N0.warnings.some((w) => w.code === 'NC.SABLON' && w.ref === '-T1'));
  assert.equal(N0.parts.find((p) => p.face === 'plate').holes.filter((h) => h.ref === '-T1').length, 0);
  const N1 = ncModel(VM, { settings: { plateDevDefault: true, plateDevHoleD: 5 } });
  const t1 = N1.parts[0].holes.filter((h) => h.ref === '-T1');
  assert.equal(t1.length, 4); assert.ok(t1.every((h) => h.d === 5));
  const p = A.pack.placed.find((x) => x.tag === '-T1');
  assert.ok(t1.some((h) => Math.abs(h.x - (p.x + 10)) < 1e-6 && Math.abs(h.y - (p.y + 10)) < 1e-6));
  // yalnız plaka, raysız/kanalsız, elle delikler: biri dışarı taşar, ikisi birbirine çok yakın
  const N2 = ncModel(VM, {
    settings: { parts: 'plate', rails: false, ducts: false },
    extra: { holes: [{ face: 'plate', x: 100, y: 100, d: 6.5 }, { face: 'plate', x: 106, y: 100, d: 6.5 }, { face: 'plate', x: 2, y: 50, d: 8 }, { face: 'kapi', x: 50, y: 50, d: 10 }], cuts: [{ face: 'plate', x: 300, y: 300, w: 50, h: 40 }] },
  });
  assert.equal(N2.parts.length, 1); assert.equal(N2.parts[0].face, 'plate');
  assert.equal(N2.parts[0].holes.length, 3); assert.equal(N2.parts[0].cuts.length, 1);
  assert.ok(N2.warnings.some((w) => w.code === 'NC.DISARI'));
  assert.ok(N2.warnings.some((w) => w.code === 'NC.CAKISMA'));
  assert.equal(N2.summary.holes, 3); // kapı parçası çıktıda yok
  // yinelenen delik birleşir
  const N3 = ncModel(VM, { settings: { rails: false, ducts: false }, extra: { holes: [{ face: 'plate', x: 10, y: 10, d: 4 }, { face: 'plate', x: 10, y: 10, d: 4 }] } });
  assert.equal(N3.parts[0].holes.length, 1);
});

test('ncEntities ve roundedRect: çizim varlıkları katmanlarıyla, ölçek ve öteleme', () => {
  assert.deepEqual(roundedRect(0, 0, 10, 6), [[-5, -3, 0], [5, -3, 0], [5, 3, 0], [-5, 3, 0]]);
  assert.equal(roundedRect(0, 0, 10, 6, 1).length, 8);
  const { A } = sample();
  const N = ncModel(viewModel(A, { lookup }), { lookup });
  const E = ncEntities(N, { k: 0.001, at: [1, 2] });
  const circles = E.filter((e) => e.type === 'CIRCLE');
  assert.equal(circles.length, N.summary.holes);
  const c = circles.find((e) => e.layer === 'NC-DELIK-22.3');
  const door = N.parts.find((p) => p.face === 'door');
  near(c.center.x, 1 + (door.origin[0] + 315) * 0.001, 1e-9); near(c.radius, 0.01115, 1e-9);
  assert.equal(E.filter((e) => e.type === 'LWPOLYLINE' && e.layer === NC_LAYERS.cut).length, N.summary.cuts);
  assert.equal(ncEntities(N, { labels: false }).filter((e) => e.type === 'TEXT').length, 0);
});
