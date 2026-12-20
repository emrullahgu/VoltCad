// Fotometrik armatür → render ışığı (src/render/photolights.js).
// Kabul (plan §3.7 render-photolights): 1000 lm izotrop kaynak 79,58 cd verir; %50 kısma şiddeti yarıya indirir;
// spot yaklaşığının yarı açısı bilinen örneklerle tutar. Ayrıca konum / yön / ayna / L3D, çarpanlar, sahneye yazma.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  isotropicIntensity, dimmedIntensity, distributionStats, punctualApprox, cctFromPhotometry, l3dEmitter,
  photoLightFromInstance, photoLightsFromInstances, applyPhotoLights, photoLightFromText, beamFieldAngles, worldMToScene, EXTRAS_KEY,
  photoLightMeta, rotationFromDirection, c0AngleDeg,
} from '../src/render/photolights.js';
import { emptyScene, normalizeScene, validateScene, effectiveLights, serializeScene, LIMITS } from '../src/render/scene.js';
import { basisFromQuat } from '../src/render/camera.js';
import { parseLdt } from '../src/photometry.js';
import { parsePhotometryEx } from '../src/light/phfile.js';
import { ldtText, iesText, G19 } from './photometry-fixtures.js';

const D2R = Math.PI / 180;
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} ${a} ≠ ${b} (±${tol})`);
const G1 = Array.from({ length: 181 }, (_, i) => i); // 0…180°, 1°

/** Dönel simetrik EULUMDAT: I(γ) [cd/klm] fonksiyonu, Φ lamba akısı */
const rotLdt = (f, { flux = 1000, g = G1, sets = null, name = 'TEST' } = {}) => ldtText({ Isym: 1, Mc: 1, Dc: 0, cAngles: [0], gAngles: g, planes: [g.map(f)], flux, sets, name });
const cosN = (n) => (g) => (g <= 90 ? 1000 * Math.cos(g * D2R) ** n : 0);

test('İzotrop kaynak: 1000 lm → 79,58 cd (I = Φ/4π)', () => {
  near(isotropicIntensity(1000), 79.577, 0.001);
  assert.equal(+isotropicIntensity(1000).toFixed(2), 79.58);
  assert.equal(isotropicIntensity(0), 0);
  assert.equal(isotropicIntensity(-5), 0);
  assert.equal(isotropicIntensity('x'), 0);
  // dosyadan: 1000 lm lamba, her yöne 79,5775 cd (cd/klm = 79,5775) → nokta ışık, akı eşdeğeri 79,58 cd
  const ph = parseLdt(rotLdt(() => 1000 / (4 * Math.PI)), 'iso.ldt');
  const s = distributionStats(ph);
  near(s.flux, 1000, 1, 'akı');
  near(s.upward, 0.5, 0.001, 'yukarı akı oranı');
  const ap = punctualApprox(ph);
  assert.equal(ap.type, 'point');
  assert.equal(ap.reason, 'upward');
  assert.equal(+ap.intensity.toFixed(2), 79.58);
  const r = photoLightFromText(rotLdt(() => 1000 / (4 * Math.PI)), 'iso.ldt');
  assert.equal(r.light.type, 'point');
  assert.equal(+r.light.intensity.toFixed(2), 79.58);
  near(r.meta.flux, 1000, 1);
});

test('%50 kısma şiddeti yarıya indirir (ışık dim, sahne effectiveLights, dimmedIntensity)', () => {
  assert.equal(dimmedIntensity(200, 0.5), 100);
  assert.equal(dimmedIntensity(200, 2), 200);
  assert.equal(dimmedIntensity(200, -1), 0);
  assert.equal(dimmedIntensity(200, 'x'), 200);
  const txt = rotLdt(cosN(4));
  const full = photoLightFromText(txt, 'a.ldt');
  const half = photoLightFromText(txt, 'a.ldt', { dim: 0.5 });
  assert.equal(half.light.dim, 0.5);
  assert.equal(half.light.intensity, full.light.intensity, 'tasarım şiddeti değişmez, kısma dim alanındadır');
  const S = emptyScene('m');
  applyPhotoLights(S, { lights: [{ ...full.light, id: 'pl:a' }, { ...half.light, id: 'pl:b' }], meta: { 'pl:a': full.meta, 'pl:b': half.meta } });
  const eff = effectiveLights(normalizeScene(S));
  near(eff[1].effective, eff[0].effective / 2, 1e-9, 'etkin şiddet yarı');
  near(eff[1].effective, dimmedIntensity(full.light.intensity, 0.5), 1e-9);
});

test('Spot yaklaşığı: cosⁿ dağılımlarında ışın / alan yarı açısı analitik değerle tutar', () => {
  // I = I0·cosⁿγ → ışın yarı açısı acos(0,5^(1/n)), alan yarı açısı acos(0,1^(1/n))
  for (const n of [1, 2, 5, 10, 30]) {
    const ph = parseLdt(rotLdt(cosN(n)), `cos${n}.ldt`);
    const s = distributionStats(ph);
    const beam = Math.acos(0.5 ** (1 / n)) / D2R, field = Math.acos(0.1 ** (1 / n)) / D2R;
    near(s.beamHalf, beam, 0.3, `n=${n} ışın`);
    near(s.fieldHalf, field, 0.3, `n=${n} alan`);
    near(s.peakGamma, 0, 1e-9);
    const ap = punctualApprox(ph);
    assert.equal(ap.type, 'spot', `n=${n}`);
    near(ap.spot.innerConeAngle, beam * D2R, 0.3 * D2R);
    near(ap.spot.outerConeAngle, field * D2R, 0.3 * D2R);
    assert.ok(ap.spot.innerConeAngle < ap.spot.outerConeAngle && ap.spot.outerConeAngle <= Math.PI / 2);
    near(ap.intensity, 1000, 1e-9, 'spot şiddeti = tepe şiddet');
  }
  // bilinen örnek: n = 1 (Lambert) ışın açısı 120°, alan açısı 168,5°
  const bf = beamFieldAngles(parseLdt(rotLdt(cosN(1)), 'l.ldt'));
  near(bf.beam, 120, 0.5);
  near(bf.field, 168.5, 0.5);
});

test('Spot yaklaşığı: keskin koni (30° içinde düzgün) ve asimetrik dağılımda C ortalaması', () => {
  const G = Array.from({ length: 361 }, (_, i) => i / 2); // 0,5°
  const cone = parseLdt(rotLdt((g) => (g <= 30 ? 5000 : g <= 30.5 ? 0 : 0), { g: G }), 'cone.ldt');
  const s = distributionStats(cone);
  near(s.beamHalf, 30.25, 0.3, 'ışın');
  near(s.fieldHalf, 30.45, 0.3, 'alan');
  // asimetrik: C0'da cos², C90'da cos⁸ — her düzlemde ayrı yarı açı, ortalama ikisinin arasında
  const Mc = 24, C = Array.from({ length: Mc }, (_, i) => i * 15);
  const planesQ = C.slice(0, 7).map((c) => G19.map((g) => (g <= 90 ? 1000 * Math.cos(g * D2R) ** (2 + 6 * Math.sin(c * D2R) ** 2) : 0)));
  const ph = parseLdt(ldtText({ Isym: 4, Mc, Dc: 15, cAngles: C, gAngles: G19, planes: planesQ }), 'q.ldt');
  const sq = distributionStats(ph);
  const b2 = Math.acos(0.5 ** (1 / 2)) / D2R, b8 = Math.acos(0.5 ** (1 / 8)) / D2R;
  near(sq.beamHalfMax, b2, 1.5, 'C0 düzlemi (geniş)');
  near(sq.beamHalfMin, b8, 1.5, 'C90 düzlemi (dar)');
  assert.ok(sq.beamHalf > b8 && sq.beamHalf < b2);
});

test('Kötü spot yaklaşığı nokta ışığa düşer: yarasa kanadı (tepe γ > 30°) ve çok geniş dağılım', () => {
  const bat = parseLdt(rotLdt((g) => (g <= 90 ? 200 + 800 * Math.sin(g * D2R * 1.5) ** 2 * (g < 60 ? 1 : 0.3) : 0)), 'bat.ldt');
  const a = punctualApprox(bat);
  assert.equal(a.type, 'point');
  assert.equal(a.reason, 'peak');
  near(a.intensity, distributionStats(bat).flux / (4 * Math.PI), 1e-9, 'akı korunur');
  const wide = parseLdt(rotLdt((g) => (g <= 89 ? 1000 : 0)), 'wide.ldt');
  assert.equal(punctualApprox(wide).reason, 'wide');
  // zorla spot / zorla nokta ve şiddet seçimi
  assert.equal(punctualApprox(bat, { mode: 'spot' }).type, 'spot');
  const sp = parseLdt(rotLdt(cosN(6)), 's.ldt');
  assert.equal(punctualApprox(sp, { mode: 'point' }).type, 'point');
  near(punctualApprox(sp, { intensity: 'axial' }).intensity, 1000, 1e-9);
  near(punctualApprox(sp, { intensity: 'flux' }).intensity, distributionStats(sp).flux / (4 * Math.PI), 1e-9);
  assert.throws(() => distributionStats({}), /Fotometri/);
});

const typeFrom = (txt, extra = {}) => { const ph = parsePhotometryEx(txt, 't.ldt'); return { id: 'T1', name: 'Tip 1', ph, hash: 'phabc', ...extra }; };

test('Konum ve yön: birim / orijin, düz montaj aşağı bakar, eğim (tilt) ekseni döndürür, C0 ve ayna dördeyde', () => {
  const ty = typeFrom(rotLdt(cosN(4)));
  const inst = { x: 10, y: 20, z: 3, rotZ: 0, tilt: 0, roll: 0, s: 1, uid: 'E42' };
  const { light, meta } = photoLightFromInstance(inst, ty, { unitM: 0.001, origin: [10000, 20000, 0] });
  assert.equal(light.id, 'pl:E42');
  assert.equal(light.ref, 'E42');
  for (let i = 0; i < 3; i++) near(light.translation[i], [0, 3, -0][i], 1e-12);
  for (let i = 0; i < 3; i++) near(light.direction[i], [0, -1, 0][i], 1e-12);
  near(worldMToScene([1, 2, 3], { unitM: 1, origin: [0, 0, 0] })[2], -2, 1e-12);
  // 30° eğim (projektör): ışık ekseni +X'e doğru döner
  const tilted = photoLightFromInstance({ ...inst, tilt: 30 * D2R }, ty, { unitM: 1 }).light;
  near(tilted.direction[0], Math.sin(30 * D2R), 1e-12);
  near(tilted.direction[1], -Math.cos(30 * D2R), 1e-12);
  // dördey: yerel −Z = ışık yönü, yerel +X = C0 (rotZ = 90° → dünya +Y → sahne −Z)
  const rot = photoLightFromInstance({ ...inst, rotZ: 90 * D2R }, ty, { unitM: 1 });
  const B = basisFromQuat(rot.meta.rotation);
  for (let i = 0; i < 3; i++) near(-B.Z[i], rot.light.direction[i], 1e-9);
  for (let i = 0; i < 3; i++) near(B.X[i], [0, 0, -1][i], 1e-9);
  assert.equal(meta.mirror, false);
  assert.equal(photoLightFromInstance({ ...inst, s: -1 }, ty).meta.mirror, true);
  assert.equal(meta.profile, 'phabc');
  assert.equal(meta.approx, 'spot');
});

test('Çarpanlar: tip / örnek akı ölçeği, lamba seti ve TILT ışık şiddetine ve profil ölçeğine yansır', () => {
  const sets = [{ count: 1, flux: 1000, watt: 10 }, { count: 1, flux: 2500, watt: 20 }];
  const base = typeFrom(rotLdt(cosN(4), { sets }));
  const inst = { x: 0, y: 0, z: 2.8, s: 1 };
  const I0 = photoLightFromInstance(inst, base).light.intensity;
  near(photoLightFromInstance(inst, { ...base, fluxScale: 1.5 }).light.intensity, 1.5 * I0, 1e-9);
  near(photoLightFromInstance({ ...inst, fluxScale: 0.8 }, base).light.intensity, 0.8 * I0, 1e-9);
  const ls = photoLightFromInstance(inst, { ...base, lampSet: 1 });
  near(ls.light.intensity, 2.5 * I0, 1e-9);
  near(ls.meta.scale, 2.5, 1e-12);
  near(ls.meta.lampFlux, 2500, 1e-9);
  // TILT: 0° eğimde çarpan 1, 45°'de 0,8
  const v = [0, 30, 60, 90];
  const ies = iesText({ v, hz: [0], cd: [[100, 80, 40, 0]], tilt: 'INCLUDE' }).replace('TILT=INCLUDE\n', 'TILT=INCLUDE\n1\n2\n0 90\n1 0.6\n');
  const tIes = { id: 'TI', ph: parsePhotometryEx(ies, 'ti.ies') };
  const flat = photoLightFromInstance(inst, tIes);
  const tilted = photoLightFromInstance({ ...inst, tilt: 45 * D2R }, tIes);
  near(tilted.meta.scale / flat.meta.scale, 0.8, 1e-9);
  // sıfır çarpan uyarısı
  assert.ok(photoLightFromInstance(inst, { ...base, fluxScale: 0 }).warnings.some((w) => /sıfır/.test(w)));
  assert.throws(() => photoLightFromInstance(inst, { id: 'X' }), /fotometri/);
});

test('L3D: ışık yayan nesnelerin alan ağırlıklı merkezi ışık konumunu kaydırır (dönüş ve aynayla)', () => {
  const mesh = { leos: [
    { partName: 'a', center: [0.2, 0, -0.05], normal: [0, 0, -1], shape: { type: 'rect', sizeX: 0.1, sizeY: 0.1 } },
    { partName: 'b', center: [0.6, 0.1, -0.05], normal: [0, 0, -1], shape: { type: 'rect', sizeX: 0.1, sizeY: 0.3 } },
  ] };
  const e = l3dEmitter(mesh);
  near(e.center[0], (0.2 * 0.01 + 0.6 * 0.03) / 0.04, 1e-12);
  near(e.center[1], 0.075, 1e-12);
  near(e.area, 0.04, 1e-12);
  assert.equal(e.count, 2);
  assert.equal(l3dEmitter({ leos: [] }), null);
  const circ = l3dEmitter({ leos: [{ center: [0, 0, 0], shape: { type: 'circle', diameter: 0.2 } }] });
  near(circ.area, Math.PI * 0.01, 1e-12);
  const ty = typeFrom(rotLdt(cosN(4)), { mesh });
  const inst = { x: 1, y: 2, z: 3, rotZ: 90 * D2R, s: 1 };
  const r = photoLightFromInstance(inst, ty, { unitM: 1 });
  // rotZ 90°: yerel (cx, cy, cz) → dünya (−cy, cx, cz) → sahne (x, z, −y)
  near(r.light.translation[0], 1 - 0.075, 1e-12);
  near(r.light.translation[1], 3 - 0.05, 1e-12);
  near(r.light.translation[2], -(2 + e.center[0]), 1e-12);
  assert.equal(r.meta.emit.count, 2);
  const mir = photoLightFromInstance({ ...inst, s: -1 }, ty, { unitM: 1 });
  near(mir.light.translation[0], 1 + 0.075, 1e-12, 'aynada yerel Y ters');
  const off = photoLightFromInstance(inst, ty, { unitM: 1, l3d: false });
  near(off.light.translation[0], 1, 1e-12);
  assert.ok(photoLightFromInstance(inst, { ...ty, mesh: { leos: [] } }).warnings.some((w) => /L3D/.test(w)));
});

test('Toplu dönüşüm: kimlikler, eksik tip atlanır, sahneye yazma kullanıcı ışıklarını ve ayarlarını korur', () => {
  const ty = typeFrom(rotLdt(cosN(4)));
  const types = new Map([['T1', ty]]);
  const insts = [
    { x: 0, y: 0, z: 3, s: 1, typeId: 'T1', uid: 'A' },
    { x: 1, y: 0, z: 3, s: 1, typeId: 'T1', uid: 'A' },
    { x: 2, y: 0, z: 3, s: 1, typeId: 'T1' },
    { x: 3, y: 0, z: 3, s: 1, typeId: 'YOK' },
    { x: 4, y: 0, z: 3, s: 1, typeId: 'T1', group: 'C:TP1/3', dim: 0.25 },
  ];
  const res = photoLightsFromInstances(insts, types, { unitM: 1 });
  assert.deepEqual(res.lights.map((l) => l.id), ['pl:A', 'pl:A_', 'pl:3', 'pl:5']);
  assert.equal(res.skipped, 1);
  assert.ok(res.warnings.some((w) => /tip ya da fotometri yok/.test(w)));
  assert.equal(res.lights[3].group, 'C:TP1/3');
  assert.equal(res.lights[3].dim, 0.25);
  assert.equal(photoLightsFromInstances(insts, [ty], {}).lights.length, 4, 'tipler dizi olarak');
  assert.equal(photoLightsFromInstances(insts, { T1: ty }, {}).lights.length, 4, 'tipler nesne olarak');

  const S = emptyScene('m');
  S.lights.push({ id: 'user1', name: 'Elle', type: 'point', color: [1, 1, 1], intensity: 50, dim: 1, translation: [0, 2, 0], direction: [0, -1, 0], group: null, ref: null });
  applyPhotoLights(S, res);
  assert.equal(S.lights.length, 5);
  assert.equal(Object.keys(S.extras[EXTRAS_KEY].lights).length, 4);
  // kullanıcı bir fotometrik ışığı kısar, sonra ışıklar yeniden üretilir: kısma korunur, eski fazlalık silinir
  S.lights.find((l) => l.id === 'pl:A').dim = 0.4;
  applyPhotoLights(S, photoLightsFromInstances(insts.slice(0, 1), types, { unitM: 1 }));
  assert.deepEqual(S.lights.map((l) => l.id), ['user1', 'pl:A']);
  assert.equal(S.lights[1].dim, 0.4);
  applyPhotoLights(S, photoLightsFromInstances(insts.slice(0, 1), types, { unitM: 1 }), { keep: false });
  assert.equal(S.lights[1].dim, 1);
  // kullanıcı ışığıyla aynı kimlik çakışırsa yeni kimlik alır
  const S2 = emptyScene('m');
  S2.extras[EXTRAS_KEY] = { v: 2, types: [], lights: {} }; // fotometrik tablo var, 'pl:A' onda değil → kullanıcı ışığı
  S2.lights.push({ ...S.lights[0], id: 'pl:A' });
  applyPhotoLights(S2, photoLightsFromInstances(insts.slice(0, 1), types, { unitM: 1 }));
  assert.deepEqual(S2.lights.map((l) => l.id), ['pl:A', 'pl:A_']);
  assert.ok(S2.extras[EXTRAS_KEY].lights['pl:A_']);
});

test('Üretilen sahne şema doğrulamasından geçer ve .vcad gidiş-dönüşünde üst veri korunur', () => {
  const ty = typeFrom(rotLdt(cosN(8)));
  const res = photoLightsFromInstances([{ x: 1, y: 2, z: 3, s: 1, type: ty, uid: 'U1' }, { x: 5, y: 2, z: 3, s: -1, tilt: 0.3, type: typeFrom(rotLdt(() => 79.5775)), uid: 'U2' }], null, { unitM: 0.001 });
  const S = applyPhotoLights(emptyScene('mm'), res);
  const v = validateScene(S);
  assert.ok(v.ok, JSON.stringify(v.errors));
  const back = normalizeScene(JSON.parse(JSON.stringify(serializeScene(S))));
  assert.deepEqual(back.lights, S.lights);
  assert.deepEqual(back.extras[EXTRAS_KEY], S.extras[EXTRAS_KEY]);
  assert.equal(back.lights[0].type, 'spot');
  assert.equal(back.lights[1].type, 'point');
});

test('Renk sıcaklığı: "4000K" biçimi okunur, renk kodu (840) yorumlanmaz, elle verilebilir', () => {
  assert.equal(cctFromPhotometry({ info: { sets: [{ color: '3000 K', type: 'LED' }] } }), 3000);
  assert.equal(cctFromPhotometry({ info: { sets: [{ color: '840', type: 'T5' }] } }), null);
  assert.equal(cctFromPhotometry({ info: { keywords: { LAMP: 'LED 2700K CRI90' } } }), 2700);
  assert.equal(cctFromPhotometry({ info: { keywords: { LAMP: 'LED 99999K' } } }), null);
  assert.equal(cctFromPhotometry(null), null);
  const r = photoLightFromText(rotLdt(cosN(2)), 'a.ldt', { cct: 6500 });
  assert.equal(r.light.cct, 6500);
  assert.equal(photoLightFromText(rotLdt(cosN(2)), 'a.ldt').light.cct, 4000);
});

test('Eksen dışı tepe (≤ 30°): ışın kenarı tepenin dış yanında ölçülür, eksenden değil', () => {
  // dönel; tepe 20°'de, eksen şiddeti tepenin %40'ı: I = 400 + 600·exp(−((γ−20)/12)²) yaklaşığı yerine parçalı doğrusal
  const f = (g) => (g <= 20 ? 400 + 600 * (g / 20) : g <= 50 ? 1000 - 900 * ((g - 20) / 30) : g <= 90 ? 100 * (1 - (g - 50) / 40) : 0);
  const ph = parseLdt(rotLdt(f), 'off.ldt');
  const s = distributionStats(ph);
  near(s.peakGamma, 20, 0.5);
  // %50 eşiği (500 cd) tepeden sonra: 1000 − 900·(γ−20)/30 = 500 → γ = 36,67°
  near(s.beamHalf, 20 + (500 / 900) * 30, 0.3, 'ışın yarı açısı');
  // %10 eşiği (100 cd): γ = 50°'den sonra düşer
  near(s.fieldHalf, 50, 0.3, 'alan yarı açısı');
  const ap = punctualApprox(ph);
  assert.equal(ap.type, 'spot');
  assert.ok(ap.spot.innerConeAngle > 30 * D2R, 'iç koni sıfır değil');
});

test('Dönüş ışık yönü + C0 açısından yeniden kurulur', () => {
  const ty = typeFrom(rotLdt(cosN(4)));
  for (const pose of [{}, { rotZ: 90 * D2R }, { rotZ: -37 * D2R, tilt: 25 * D2R }, { tilt: 90 * D2R }, { rotZ: 0.3, tilt: 0.4, roll: 0.2, s: -1 }]) {
    const { light, meta } = photoLightFromInstance({ x: 0, y: 0, z: 3, rotZ: 0, tilt: 0, roll: 0, s: 1, ...pose }, ty, { unitM: 1 });
    const q = rotationFromDirection(light.direction, meta.c0Deg);
    const A = basisFromQuat(q), B = basisFromQuat(meta.rotation);
    for (const ax of ['X', 'Y', 'Z']) for (let i = 0; i < 3; i++) near(A[ax][i], B[ax][i], 1e-5, `${JSON.stringify(pose)} ${ax}`);
    assert.equal(c0AngleDeg(light.direction, B.X), meta.c0Deg);
  }
});

test('Büyük yapı (> 500 armatür): kaydet / aç / yeniden üret ışık sayısını ve extras\'ı korur', () => {
  const ty = typeFrom(rotLdt(cosN(4)));
  const ty2 = typeFrom(rotLdt(cosN(8)), { id: 'T2', name: 'Tip 2', hash: 'phdef' });
  const types = new Map([['T1', ty], ['T2', ty2]]);
  const insts = Array.from({ length: 1200 }, (_, i) => ({
    x: (i % 40) * 2.4, y: Math.floor(i / 40) * 2.4, z: 3, rotZ: (i % 4) * 90 * D2R, s: 1, typeId: i % 3 ? 'T1' : 'T2',
    uid: `E${100000 + i}`, group: `K${i % 7}`, ...(i % 5 === 0 ? { fluxScale: 0.8 } : {}),
  }));
  const res = photoLightsFromInstances(insts, types, { unitM: 1 });
  const S = emptyScene('m');
  S.extras.baska = { birim: 'veri' }; // başka birimin ek verisi
  S.lights.push({ id: 'user1', name: 'Elle', type: 'point', color: [1, 1, 1], intensity: 50, dim: 1, translation: [0, 2, 0], direction: [0, -1, 0], group: null, ref: null });
  applyPhotoLights(S, res);
  assert.ok(JSON.stringify(S.extras).length < LIMITS.extrasChars, `extras ${JSON.stringify(S.extras).length}`);
  let back = normalizeScene(JSON.parse(JSON.stringify(serializeScene(S))));
  assert.equal(back.lights.length, 1201);
  assert.deepEqual(back.extras.baska, { birim: 'veri' });
  assert.equal(Object.keys(back.extras[EXTRAS_KEY].lights).length, 1200);
  // üst veri açılır: profil, ölçek, akı, dönüş
  const id = 'pl:E100005';
  const m = photoLightMeta(back, id), full = res.meta[id];
  assert.equal(m.profile, full.profile);
  near(m.scale, full.scale, 1e-6 * full.scale);
  near(m.flux, full.flux, 1e-5 * full.flux);
  near(m.lampFlux ?? 0, full.lampFlux ?? 0, 1e-5 * (full.lampFlux || 1));
  const A = basisFromQuat(m.rotation), B = basisFromQuat(full.rotation);
  for (let i = 0; i < 3; i++) near(A.X[i], B.X[i], 1e-5);
  // yeniden üret: ışık sayısı sabit
  applyPhotoLights(back, photoLightsFromInstances(insts, types, { unitM: 1 }));
  assert.equal(back.lights.length, 1201);
  back = normalizeScene(JSON.parse(JSON.stringify(serializeScene(back))));
  applyPhotoLights(back, photoLightsFromInstances(insts, types, { unitM: 1 }));
  assert.equal(back.lights.length, 1201);
  assert.ok(back.extras[EXTRAS_KEY].types.length <= 4, 'tip tablosu ortak');
});

test('extras kaybolursa ışıklar pl: önekiyle tanınır (ikiye katlanmaz); ışık sınırı uyarıyla uygulanır', () => {
  const ty = typeFrom(rotLdt(cosN(4)));
  const insts = Array.from({ length: 20 }, (_, i) => ({ x: i, y: 0, z: 3, s: 1, type: ty, uid: `U${i}` }));
  const S = applyPhotoLights(emptyScene('m'), photoLightsFromInstances(insts, null, { unitM: 1 }));
  S.extras = {};
  applyPhotoLights(S, photoLightsFromInstances(insts, null, { unitM: 1 }));
  assert.equal(S.lights.length, 20);
  // sınır: LIMITS.lights − kullanıcı ışıkları kadar eklenir
  const S2 = emptyScene('m');
  for (let i = 0; i < LIMITS.lights - 5; i++) S2.lights.push({ id: `u${i}`, name: '', type: 'point', color: [1, 1, 1], intensity: 1, dim: 1, translation: [0, 0, 0], direction: [0, -1, 0], group: null, ref: null });
  const warnings = [];
  applyPhotoLights(S2, photoLightsFromInstances(insts, null, { unitM: 1 }), { warnings });
  assert.equal(S2.lights.length, LIMITS.lights);
  assert.ok(warnings.some((w) => /sınırı/.test(w) && /15/.test(w)), JSON.stringify(warnings));
  // ek alan sınırı: üst veri sığmazsa ışık tablosu bırakılır, başka birimlerin verisi korunur
  const S3 = emptyScene('m');
  S3.extras.baska = 'x'.repeat(LIMITS.extrasChars - 500);
  const w3 = [];
  applyPhotoLights(S3, photoLightsFromInstances(insts, null, { unitM: 1 }), { warnings: w3 });
  assert.ok(JSON.stringify(S3.extras).length <= LIMITS.extrasChars);
  assert.ok(w3.length >= 1);
  const back = normalizeScene(JSON.parse(JSON.stringify(serializeScene(S3))));
  assert.equal(back.extras.baska.length, LIMITS.extrasChars - 500);
  applyPhotoLights(back, photoLightsFromInstances(insts, null, { unitM: 1 }));
  assert.equal(back.lights.length, 20, 'önekle tanındı');
});

test('Yeniden üretim: çizimde değişen dim / grup / tip adı gelir; yalnız render sahnesinde düzenlenen değer korunur', () => {
  const ty = typeFrom(rotLdt(cosN(4)));
  const tyB = typeFrom(rotLdt(cosN(6)), { id: 'T9', name: 'Yeni tip', hash: 'phnew' });
  const inst = { x: 0, y: 0, z: 3, s: 1, type: ty, uid: 'A', group: 'G1', dim: 1 };
  const S = applyPhotoLights(emptyScene('m'), photoLightsFromInstances([inst], null, { unitM: 1 }));
  assert.equal(S.lights[0].group, 'G1');
  assert.equal(S.lights[0].name, 'Tip 1');
  // çizimde değişti: grup, kısma, tip
  applyPhotoLights(S, photoLightsFromInstances([{ ...inst, group: 'G2', dim: 0.5, type: tyB }], null, { unitM: 1 }));
  assert.equal(S.lights[0].group, 'G2');
  assert.equal(S.lights[0].dim, 0.5);
  assert.equal(S.lights[0].name, 'Yeni tip');
  // render sahnesinde kullanıcı adı ve kısmayı değiştirir; çizimde grup değişir → ad / kısma korunur, grup gelir
  S.lights[0].name = 'Vitrin';
  S.lights[0].dim = 0.2;
  const S1 = normalizeScene(JSON.parse(JSON.stringify(serializeScene(S))));
  applyPhotoLights(S1, photoLightsFromInstances([{ ...inst, group: 'G3', dim: 0.5, type: tyB }], null, { unitM: 1 }));
  assert.equal(S1.lights[0].name, 'Vitrin');
  assert.equal(S1.lights[0].dim, 0.2);
  assert.equal(S1.lights[0].group, 'G3');
});
