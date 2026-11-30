// Işık sahneleri saf mantığı (src/light/scenes.js): DALI karartma eğrisi, kontrol grupları, doğrusal süperpozisyon,
// bayatlama parmak izi, saklama ve DALI denetimi. Veriler sentetiktir.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  arcToFraction, fractionToArc, clampLevel, controlGroupOf, collectGroups, computeGroupFields, superpose, fieldStats, levelOf, sceneResult,
  sceneArcTable, lumFingerprint, typesFingerprint, checkStale, staleText, touches, encodeF32, decodeF32, normalizeState, serializeState,
  emptyState, sanitizeLgrp, busDrop, minBusSection, daliSummary, daliFindings, normalizeLine, newScene, reconcileScenes, fieldWithValues,
  fieldPoints, DALI_LIMITS,
} from '../src/light/scenes.js';
import { prepareScene, illuminanceAt } from '../src/light/illum.js';
import { gridField } from '../src/photometry.js';

const near = (a, b, tol = 1e-9, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} beklenen ${b}, bulunan ${a}`);
/** İzotrop 1000 cd (mutlak) armatür tipi */
const isoType = (I = 1000) => ({ id: 'ISO', ph: { format: 'elle', sym: 'rot', planes: [{ a: 0, v: [I, I] }], pa: [0], gAngles: [0, 180], absolute: true, info: {}, warnings: [] } });

test('DALI logaritmik karartma eğrisi: n = 254 → %100, n = 1 → %0,1, n = 0 → kapalı; ters dönüşüm', () => {
  near(arcToFraction(254), 1, 1e-12);
  near(arcToFraction(1), 0.001, 1e-12);
  assert.equal(arcToFraction(0), 0);
  assert.equal(arcToFraction(-5), 0);
  near(arcToFraction(300), 1, 1e-12); // 254'e kırpılır
  // her ~84,3 adımda on kat: n = 1 + 253/3 → %1
  near(arcToFraction(1 + 253 / 3), 0.01, 1e-3);
  assert.equal(fractionToArc(1), 254);
  assert.equal(fractionToArc(0), 0);
  assert.equal(fractionToArc(0.001), 1);
  assert.equal(fractionToArc(1e-6), 1);
  for (let n = 1; n <= 254; n += 17) assert.equal(fractionToArc(arcToFraction(n)), n);
  // %50 ≈ 229 (logaritmik eğride yarı ışık üst bölgededir)
  assert.equal(fractionToArc(0.5), 229);
  assert.equal(clampLevel(1.4), 1); assert.equal(clampLevel(-1), 0); assert.equal(clampLevel('x', 0.3), 0.3);
});

test('kontrol grubu: elle grup > elektrik devresi > devresiz; doğal sıralı liste', () => {
  assert.deepEqual(controlGroupOf({ group: 'Pencere', pano: 'P1', devre: '3' }), { id: 'G:PENCERE', name: 'Pencere', src: 'elle' });
  assert.deepEqual(controlGroupOf({ pano: 'P1', devre: '3' }), { id: 'C:P1/3', name: 'P1/3', src: 'devre' });
  assert.deepEqual(controlGroupOf({ pano: 'P1' }), { id: 'N:', name: 'Devresiz', src: 'yok' });
  const gs = collectGroups([
    { group: controlGroupOf({ pano: 'P1', devre: '10' }) }, { group: controlGroupOf({ pano: 'P1', devre: '2' }) },
    { group: controlGroupOf({}) }, { group: controlGroupOf({ group: 'koridor' }) }, { group: controlGroupOf({ pano: 'P1', devre: '2' }), n: 3 },
  ]);
  assert.deepEqual(gs.map((g) => [g.name, g.n]), [['koridor', 1], ['P1/2', 4], ['P1/10', 1], ['Devresiz', 1]]);
  // armatür ek verisi süzgeci
  assert.deepEqual(sanitizeLgrp({ g: ' A ', l: 'D1', a: '5', n: 2, junk: 1 }), { g: 'A', l: 'D1', a: 5, n: 2 });
  assert.equal(sanitizeLgrp({ a: 1.5, n: 0 }), null);
  assert.equal(sanitizeLgrp(null), null);
});

test('doğrusal süperpozisyon: Σ k_g·E_g, armatür akısını k ile çarparak doğrudan hesaplanan değere eşit', () => {
  const T = isoType();
  const A = [{ x: 1, y: 1, z: 3, typeId: 'ISO', type: T }, { x: 3, y: 1, z: 3, typeId: 'ISO', type: T }];
  const B = [{ x: 2, y: 3, z: 2.5, typeId: 'ISO', type: T }];
  const ring = [0, 0, 4, 0, 4, 4, 0, 4];
  const field = gridField(ring, 0.5);
  const per = computeGroupFields(field, [{ id: 'gA', scene: prepareScene(A, [T], { MF: 0.8 }) }, { id: 'gB', scene: prepareScene(B, [T], { MF: 0.8 }) }, { id: 'bos', scene: [] }], { toM: 1, z: 0.85 });
  assert.equal(per.gA.length, field.nx * field.ny);
  assert.ok(per.bos.every((v) => v === 0));
  const scene = { levels: { gA: 0.5, gB: 0.2 }, def: 1 };
  const vals = superpose(per, scene, field.nx * field.ny);
  // doğrudan: akı çarpanlı tek sahne
  const direct = prepareScene([...A.map((i) => ({ ...i, fluxScale: 0.5 })), ...B.map((i) => ({ ...i, fluxScale: 0.2 }))], [T], { MF: 0.8 });
  for (let j = 0; j < field.ny; j++) for (let i = 0; i < field.nx; i++) {
    const k = j * field.nx + i;
    const E = illuminanceAt(direct, [field.ox + field.sx * i, field.oy + field.sy * j, 0.85], 'Eh');
    near(vals[k], E, 1e-4 * Math.max(1, E), `nokta ${k}`);
  }
  // düzey varsayılanı ve kırpma
  assert.equal(levelOf({ levels: {}, def: 0.3 }, 'x'), 0.3);
  assert.equal(levelOf({ levels: { x: 7 } }, 'x'), 1);
  assert.equal(levelOf({}, 'x'), 1);
  // kapalı sahne → 0
  const off = superpose(per, { levels: {}, def: 0 }, field.nx * field.ny);
  assert.ok(off.every((v) => v === 0));
  // sceneResult / istatistik
  const study = { field: { ...field }, perGroup: per, groups: [{ id: 'gA', name: 'A' }, { id: 'gB', name: 'B' }] };
  const r = sceneResult(study, scene);
  const st = fieldStats(vals, field.mask);
  near(r.stats.Eavg, st.Eavg, 1e-9);
  near(st.U0, st.Emin / st.Eavg, 1e-12);
  near(st.g2, st.Emin / st.Emax, 1e-12);
  assert.deepEqual(sceneArcTable(study, scene).map((x) => [x.gid, x.arc]), [['gA', fractionToArc(0.5)], ['gB', fractionToArc(0.2)]]);
  assert.equal(sceneResult({ field: null }, scene), null);
  // çizim yardımcıları
  assert.equal(fieldPoints(field, vals).length, st.n);
  const fw = fieldWithValues(field, vals);
  assert.ok(Number.isNaN(fw.values.find((_, k) => !field.mask[k]) ?? NaN));
  assert.deepEqual(fieldStats(new Float64Array(0), null), { n: 0, Emin: 0, Eavg: 0, Emax: 0, U0: 0, g2: 0 });
});

test('bayatlama: parmak izi konum / tip / grup değişiminde değişir, katmanda değişmez; nedenler', () => {
  const e = { type: 'INSERT', name: 'VC_ARMATUR_PANEL', layer: 'E-AYD', insertionPoint: { x: 1000, y: 2000, z: 0 }, rotation: 0, xScale: 1, yScale: 1, zScale: 1, attribs: [{ tag: 'PANO', text: 'P1' }] };
  const fp = lumFingerprint(e);
  assert.equal(lumFingerprint({ ...e, layer: 'BASKA', colorIndex: 3 }), fp);
  assert.notEqual(lumFingerprint({ ...e, insertionPoint: { x: 1001, y: 2000, z: 0 } }), fp);
  assert.notEqual(lumFingerprint({ ...e, rotation: 0.1 }), fp);
  assert.notEqual(lumFingerprint({ ...e, _illum: { t: 'B' } }), fp);
  assert.notEqual(lumFingerprint({ ...e, _lgrp: { g: 'X' } }), fp);
  assert.notEqual(lumFingerprint({ ...e, attribs: [{ tag: 'PANO', text: 'P2' }] }), fp);
  const live = new Map([['u1', e], ['u2', { ...e, insertionPoint: { x: 5, y: 5, z: 0 } }]]);
  const study = { lums: [{ uid: 'u1', fp }, { uid: 'u2', fp: 'eski' }, { uid: 'u3', fp: 'x' }], excluded: ['u9'], typesFp: 'T1', perGroup: {} };
  const r = checkStale(study, { lookup: (u) => live.get(u) || null, inside: ['u1', 'u2', 'u4', 'u9'], typesFp: 'T2' });
  assert.equal(r.stale, true);
  assert.deepEqual(r.counts, { deleted: 1, changed: 1, added: 1, types: 1, params: 0, missing: 0 });
  assert.ok(staleText(r).includes('1 armatür silindi'));
  assert.ok(staleText(r).includes('armatür tipleri değişti'));
  const ok = checkStale({ lums: [{ uid: 'u1', fp }], typesFp: 'T', perGroup: {} }, { lookup: (u) => live.get(u), inside: ['u1'], typesFp: 'T' });
  assert.equal(ok.stale, false);
  assert.equal(staleText(ok), '');
  assert.equal(checkStale({ lums: [], perGroup: null }, {}).counts.missing, 1);
  assert.equal(checkStale({ lums: [], perGroup: {}, paramsDirty: true }, {}).counts.params, 1);
  // ön süzgeç
  assert.equal(touches(study, { added: [], modified: [], deleted: [] }), false);
  assert.equal(touches(study, { added: [], modified: [], deleted: ['zz'] }), false);
  assert.equal(touches(study, { added: [], modified: ['u9'], deleted: [] }), false); // hariç tutulan
  // çalışma dışındaki armatür değişti → alana taşınmış olabilir, yeniden denetlenir
  assert.equal(touches(study, { added: [], modified: ['zz'], deleted: [] }), true);
  assert.equal(touches(study, { added: [], modified: ['u2'], deleted: [] }), true);
  assert.equal(touches(study, { added: ['yeni'], modified: [], deleted: [] }), true);
  assert.equal(touches(study, { added: [], modified: [], deleted: ['u9'] }), true);
  // tip özeti
  const S = { types: [{ id: 'A', hash: 'ph1', phi: '' }], blockMap: {}, params: { defType: '' } };
  const t1 = typesFingerprint(S);
  assert.equal(typesFingerprint(structuredClone(S)), t1);
  assert.notEqual(typesFingerprint({ ...S, types: [{ id: 'A', hash: 'ph1', phi: 3000 }] }), t1);
  assert.notEqual(typesFingerprint({ ...S, blockMap: { X: { type: 'A' } } }), t1);
});

test('saklama: Float32 sıkıştırma, durum gidiş-dönüş, sınır aşımında diziler bırakılır, bozuk veri', () => {
  const a = Float32Array.from({ length: 1000 }, (_, i) => Math.sin(i) * 300);
  const s = encodeF32(a);
  assert.equal(typeof s, 'string');
  assert.deepEqual(decodeF32(s, 1000), a);
  assert.equal(decodeF32(s, 999), null);
  assert.equal(decodeF32('!!bozuk!!'), null);
  const field = gridField([0, 0, 4, 0, 4, 4, 0, 4], 1);
  const n = field.nx * field.ny;
  const st = emptyState();
  st.studies.push({
    id: 'st1', name: 'Ofis', ring: [0, 0, 4, 0, 4, 4, 0, 4], params: { wp: 0.85 }, toM: 0.001, lums: [{ uid: 'u1', fp: 'f', n: 2 }], excluded: [], typesFp: 'T',
    groups: [{ id: 'C:P1/1', name: 'P1/1', src: 'devre', n: 2 }], scenes: [newScene('Tam', 1), newScene('Sunum', 1, { 'C:P1/1': 0.25 })], activeScene: null,
    computedAt: '2026-11-30T10:00:00Z', issues: [], stale: null, field: { ...field }, perGroup: { 'C:P1/1': Float32Array.from({ length: n }, (_, i) => i) },
  });
  st.dali.lines.push(normalizeLine({ id: 'D1', name: 'Kat 1', psuMA: 240, lenM: 120, mm2: 1.5 }));
  st.dali.groupLine['C:P1/1'] = 'D1';
  const data = serializeState(st);
  const json = JSON.parse(JSON.stringify(data));
  const back = normalizeState(json);
  assert.equal(back.studies.length, 1);
  const b = back.studies[0];
  assert.equal(b.name, 'Ofis');
  assert.equal(b.scenes[1].levels['C:P1/1'], 0.25);
  assert.deepEqual([...b.perGroup['C:P1/1']], [...st.studies[0].perGroup['C:P1/1']]);
  assert.deepEqual([...b.field.mask], [...field.mask]);
  assert.deepEqual(back.dali.lines[0], { id: 'D1', name: 'Kat 1', psuMA: 240, lenM: 120, mm2: 1.5, otherMA: 0, gearMA: 2 });
  assert.equal(back.dali.groupLine['C:P1/1'], 'D1');
  // sınır: diziler bırakılır, tanım kalır → "önbellek yok"
  const small = serializeState(st, { maxChars: 10 });
  assert.equal(small.studies[0].perGroup, undefined);
  const b2 = normalizeState(JSON.parse(JSON.stringify(small))).studies[0];
  assert.equal(b2.perGroup, null);
  assert.ok(b2.field);
  assert.equal(checkStale(b2, {}).counts.missing, 1);
  // boş durum yazılmaz; bozuk veri
  assert.equal(serializeState(emptyState()), undefined);
  assert.deepEqual(normalizeState('x').studies, []);
  const bad = normalizeState({ studies: [{ ring: [0, 0, 1] }, { ring: [0, 0, 1, 0, 1, 1], field: { nx: 2, ny: 2, sx: 1, sy: 1, ox: 0, oy: 0, mask: 'bozuk' }, perGroup: { x: 'y' } }], dali: { lines: [{ psuMA: 'abc' }] } });
  assert.equal(bad.studies.length, 1);
  assert.equal(bad.studies[0].field, null);
  assert.equal(bad.studies[0].scenes.length, 1); // varsayılan sahne
  assert.equal(bad.dali.lines[0].psuMA, 250);
  // grup kalkınca sahne düzeyi silinir
  const scs = [newScene('a', 1, { g1: 0.5, g2: 0.1 })];
  reconcileScenes(scs, [{ id: 'g1' }]);
  assert.deepEqual(scs[0].levels, { g1: 0.5 });
});

test('DALI: bus gerilim düşümü ΔU = 2·L·I/(κ·A) ve en küçük kesit', () => {
  // 300 m, 1,5 mm², 250 mA: 2·300·0,25/(56·1,5) = 1,786 V (≤ 2 V)
  near(busDrop(300, 1.5, 250), 150 / 84, 1e-12);
  near(busDrop(300, 1.5, 250), 1.7857, 1e-4);
  near(minBusSection(300, 250), 150 / 112, 1e-12);
  assert.equal(busDrop(0, 1.5, 250), 0);
  assert.equal(busDrop(100, 0, 250), Infinity);
});

test('DALI denetimi: 64 adres, 16 grup, kısa adres çakışması, akım bütçesi, gerilim düşümü, atanmamış / tanımsız hat', () => {
  assert.deepEqual(daliFindings([], [{ gid: 'a', line: 'D1' }]), []); // DALI kullanılmıyor
  const L = (o) => normalizeLine({ id: 'D1', name: 'Hat', psuMA: 250, lenM: 100, mm2: 1.5, ...o });
  const mem = (n, f = (i) => ({})) => Array.from({ length: n }, (_, i) => ({ uid: `u${i}`, gid: `g${i % 4}`, line: 'D1', gears: 1, ...f(i) }));
  // 64 cihaz × 2 mA = 128 mA: uygun
  const ok = daliFindings([L()], mem(64));
  assert.deepEqual(ok.map((f) => f.code), []);
  // 65 cihaz → adres hatası; akım 130 mA uygun
  const f65 = daliFindings([L()], mem(65));
  assert.deepEqual(f65.map((f) => f.code), ['DALI.ADRES']);
  assert.equal(f65[0].severity, 'error');
  assert.ok(f65[0].message.includes('65'));
  // cihaz sayısı (n) sayılır
  assert.deepEqual(daliFindings([L()], mem(33, () => ({ gears: 2 }))).map((f) => f.code), ['DALI.ADRES']);
  // 17 grup
  const g17 = daliFindings([L()], mem(17, (i) => ({ gid: `g${i}` })));
  assert.deepEqual(g17.map((f) => f.code), ['DALI.GRUP']);
  // kısa adres çakışması ve aralık dışı
  const dup = daliFindings([L()], [{ uid: 'a', gid: 'g', line: 'D1', addr: 5 }, { uid: 'b', gid: 'g', line: 'D1', addr: 5 }, { uid: 'c', gid: 'g', line: 'D1', addr: 70 }]);
  assert.deepEqual(dup.map((f) => f.code).sort(), ['DALI.ADRESARALIK', 'DALI.ADRESCIFT']);
  assert.deepEqual(dup.find((f) => f.code === 'DALI.ADRESCIFT').refs.uids, ['a', 'b']);
  // akım bütçesi: 40 × 2 + 30 = 110 mA > 100 mA kaynak
  const cur = daliFindings([L({ psuMA: 100, otherMA: 30 })], mem(40));
  assert.deepEqual(cur.map((f) => f.code), ['DALI.AKIM']);
  // rezerv uyarısı: 46 × 2 = 92 mA, kaynak 100 mA, rezerv %10 → > 90 mA
  assert.deepEqual(daliFindings([L({ psuMA: 100 })], mem(46), { reservePct: 10 }).map((f) => f.code), ['DALI.AKIMREZERV']);
  assert.deepEqual(daliFindings([L({ psuMA: 100 })], mem(44), { reservePct: 10 }).map((f) => f.code), []);
  // kaynak > 250 mA
  assert.ok(daliFindings([L({ psuMA: 300 })], mem(2)).some((f) => f.code === 'DALI.KAYNAK'));
  // gerilim düşümü: 400 m, 1,5 mm², 250 mA → 2,38 V > 2 V; uzunluk > 300 m uyarısı
  const gd = daliFindings([L({ lenM: 400 })], mem(2));
  assert.deepEqual(gd.map((f) => f.code), ['DALI.GD', 'DALI.UZUNLUK']);
  assert.ok(gd[0].fix.includes('1,79'));
  assert.equal(daliFindings([L({ lenM: 400, mm2: 2.5 })], mem(2)).filter((f) => f.code === 'DALI.GD').length, 0);
  // atanmamış ve tanımsız hat
  const un = daliFindings([L()], [{ uid: 'a', gid: 'g', line: null }, { uid: 'b', gid: 'g', line: 'X9' }]);
  assert.deepEqual(un.map((f) => [f.code, f.severity]), [['DALI.HATYOK', 'warning'], ['DALI.ATANMAMIS', 'info']]);
  // sahne sayısı
  assert.deepEqual(daliFindings([L()], [], { scenes: [{ id: 's', study: 'Ofis', n: 17 }, { id: 't', study: 'B', n: 16 }] }).map((f) => f.code), ['DALI.SAHNE']);
  // hat kimliği büyük/küçük harf duyarsız; özet
  const S = daliSummary([L()], [{ uid: 'a', gid: 'g1', line: 'd1', gears: 3 }, { uid: 'b', gid: 'g2', line: 'D1' }]);
  assert.equal(S.rows[0].gears, 4);
  assert.equal(S.rows[0].groups.size, 2);
  assert.equal(S.rows[0].loadMA, 8);
  assert.equal(DALI_LIMITS.addresses, 64);
  assert.equal(DALI_LIMITS.groups, 16);
});
