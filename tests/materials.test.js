// Render malzeme ve ışık rengi kütüphanesi (vcmat/1): src/render/materials.js, src/ext/materials.js. Belge: docs/features/materials.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  srgbToLinear, linearToSrgb, hexToLinear, linearToHex, luminanceY, Y_WEIGHTS, baseColorFromRho, rhoFromBaseColor, reflectanceOf,
  planckXY, planckUV, uvToXy, xyToLinearRgb, cctToRgb, xyToCct, checkReflectance, EN12464_RANGES, normalizeMaterial, builtinLibrary,
  RAW_LIBRARY, BUILTIN_NAMES, FALLBACK_ID, emptyState, normalizeState, serializeState, validateState, hasState, globMatch,
  resolveMaterialId, materialFor, usageSummary, reflectanceWarnings, danglingRefs, assignObjects, assignBlock, setLayerRule,
  removeLayerRule, moveLayerRule, setDefault, upsertMaterial, removeMaterial, uniqueMaterialId, renameLayer, exportLibrary, importLibrary,
  toGltfMaterial, toThreeParams, applyCctToLight, getMaterial, allMaterials, materialFromEdit, fitsScene, serializedChars, SCENE_CHARS,
} from '../src/render/materials.js';
import { newUid } from '../src/uid.js';
import { registry, setHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { sceneOf } from '../src/ext/renderscene.js';
import { materialsStateOf, materialForEntity, commitMaterials } from '../src/ext/materials.js';

const close = (a, b, tol, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} ${a} ≠ ${b} (±${tol})`);

// ------------------------------------------------------------------ renk ve ρ

test('sRGB aktarım işlevi gidiş-dönüş ve hex', () => {
  for (let i = 0; i <= 255; i++) close(linearToSrgb(srgbToLinear(i / 255)), i / 255, 1e-12, `kanal ${i}`);
  assert.deepEqual(hexToLinear('#fff'), [1, 1, 1]);
  assert.equal(hexToLinear('zzz'), null);
  assert.equal(linearToHex(hexToLinear('#3d7fc4')), '#3d7fc4');
  close(Y_WEIGHTS.reduce((a, b) => a + b, 0), 1, 1e-15);
  close(luminanceY([1, 1, 1]), 1, 1e-15);
});

test('difüz malzemede ρ ↔ baseColor gidiş-dönüşü 1e-6 içinde (tonlu ve gri)', () => {
  const tints = [null, [1, 1, 1], hexToLinear('#c9a27a'), hexToLinear('#3d7fc4'), hexToLinear('#4f7a32'), [1, 0, 0], [0, 0, 1], [0.2, 0.9, 0.1]];
  for (const tint of tints) {
    for (let k = 0; k <= 100; k++) {
      const rho = k / 100;
      const bc = baseColorFromRho(rho, tint);
      assert.ok(bc.every((v) => v >= 0 && v <= 1), `kanal aralığı ${bc}`);
      close(rhoFromBaseColor(bc), rho, 1e-6, `ρ ${rho} ton ${tint}`);
      // ikinci tur: baseColor → ρ → baseColor (aynı tonla) değişmez
      const bc2 = baseColorFromRho(rhoFromBaseColor(bc), bc);
      bc2.forEach((v, i) => close(v, bc[i], 1e-6, `baseColor ${rho}`));
    }
  }
  // metal ve geçirgen pay difüz ρ'ya katılmaz
  close(rhoFromBaseColor([0.8, 0.8, 0.8], { metallic: 1 }), 0, 1e-15);
  close(rhoFromBaseColor([0.8, 0.8, 0.8], { transmission: 0.5 }), 0.4, 1e-12);
  // malzeme normalleştirmede rho + hex: Y(baseColor) = ρ
  for (const raw of RAW_LIBRARY.materials.filter((m) => m.rho != null)) {
    const { mat } = normalizeMaterial(raw);
    close(reflectanceOf(mat).rho, raw.rho, 1e-6, raw.id);
  }
});

// ------------------------------------------------------------------ CCT

// Planck eğrisi kromatikliği (c2 = 1,4388e-2 m·K; CIE 15:2018 Planck tablosu değerleri — tablo no. doğrulanmalı)
const PLANCK_REF = { 2700: [0.45986, 0.41060], 4000: [0.38045, 0.37674], 6500: [0.31352, 0.32363] };

test('CCT 2700 / 4000 / 6500 K: xy ve doğrusal RGB referansla 0,01 içinde', () => {
  for (const [T, xy] of Object.entries(PLANCK_REF)) {
    const p = planckXY(+T);
    close(p[0], xy[0], 0.01, `${T} K x`); close(p[1], xy[1], 0.01, `${T} K y`);
    // daha sıkı: Krystek yaklaşımı tablo değerinden 1e-3'ten az sapar
    close(p[0], xy[0], 1e-3, `${T} K x sıkı`); close(p[1], xy[1], 1e-3, `${T} K y sıkı`);
    const ref = xyToLinearRgb(xy, 1).map((v) => Math.max(0, v));
    const m = Math.max(...ref);
    const c = cctToRgb(+T).color;
    c.forEach((v, i) => close(v, ref[i] / m, 0.01, `${T} K RGB ${i}`));
    assert.equal(Math.max(...c), 1);
    // ters yön
    close(xyToCct(xy).cct, +T, 0.01 * +T, `${T} K ters`);
  }
  // CIE A kaynağı: 2856 K (c2 = 1,435e-2) ≡ 2863,6 K (c2 = 1,4388e-2); x = 0,44757, y = 0,40745 (CIE 15:2018)
  const A = planckXY((2856 * 1.4388) / 1.435);
  close(A[0], 0.44757, 5e-4, 'A x'); close(A[1], 0.40745, 5e-4, 'A y');
  // sıcaklık arttıkça mavi / kırmızı oranı artar
  let prev = 0;
  for (const T of [2000, 2700, 3000, 4000, 5000, 6500, 10000]) { const c = cctToRgb(T).color; const r = c[2] / c[0]; assert.ok(r > prev, `${T}`); prev = r; }
  // Y normalizasyonu: Y = 1
  close(luminanceY(cctToRgb(4000, { normalize: 'Y' }).color), 1, 1e-12);
});

test('xy → CCT gidiş-dönüşü ve Duv işareti', () => {
  for (let T = 1500; T <= 12000; T += 250) close(xyToCct(planckXY(T)).cct, T, 0.05, `${T}`);
  const [u, v] = planckUV(4000);
  const up = xyToCct(uvToXy([u, v + 0.004])), dn = xyToCct(uvToXy([u, v - 0.004]));
  assert.ok(up.duv > 0 && dn.duv < 0, `${up.duv} ${dn.duv}`);
  assert.equal(xyToCct(uvToXy([u, v + 0.08])).valid, false);
});

// ------------------------------------------------------------------ EN 12464-1

test('EN 12464-1 yararlı yansıtma aralığı uyarıları', () => {
  assert.deepEqual(EN12464_RANGES.ceiling, [0.7, 0.9]);
  assert.deepEqual(EN12464_RANGES.wall, [0.5, 0.8]);
  assert.deepEqual(EN12464_RANGES.floor, [0.2, 0.4]);
  assert.equal(checkReflectance('ceiling', 0.8), null);
  assert.equal(checkReflectance('ceiling', 0.7), null);
  assert.equal(checkReflectance('ceiling', 0.5).code, 'MAT.RHO.LOW');
  assert.equal(checkReflectance('wall', 0.85).code, 'MAT.RHO.HIGH');
  assert.equal(checkReflectance('floor', 0.1).code, 'MAT.RHO.LOW');
  assert.equal(checkReflectance('object', 0.01), null); // aralıksız rol
  assert.match(checkReflectance('floor', 0.6).msg, /0\.60/);

  const S = emptyState();
  setLayerRule(S, 'A-TAVAN', 'beton-brut', 'ceiling'); // ρ 0,35 → tavan için düşük
  setLayerRule(S, 'A-ZEMIN', 'seramik-acik', 'floor'); // ρ 0,40 → uygun
  setLayerRule(S, 'A-DUVAR', 'boya-beyaz'); // rol malzemeden (duvar), ρ 0,80 → uygun
  upsertMaterial(S, { id: 'koyu-zemin', name: 'Koyu zemin', hex: '#202020', rho: 0.05, role: 'floor' });
  const W = reflectanceWarnings(S);
  assert.deepEqual(W.map((w) => [w.code, w.role, w.mat]).sort(), [['MAT.RHO.LOW', 'ceiling', 'beton-brut'], ['MAT.RHO.LOW', 'floor', 'koyu-zemin']]);
  // yerleşik rol atanmış malzemeler kendi aralıklarında; tek bilinçli istisna koyu halı (uyarı örneği olarak kütüphanede)
  const out = [...builtinLibrary().materials.values()].filter((m) => m.role && checkReflectance(m.role, reflectanceOf(m).rho)).map((m) => m.id);
  assert.deepEqual(out, ['hali-gri']);
});

// ------------------------------------------------------------------ kütüphane

test('yerleşik kütüphane: hatasız, adlar çeviri listesinde, kimlikler benzersiz, lisans notu', () => {
  const ids = new Set();
  for (const raw of RAW_LIBRARY.materials) {
    const { mat, errors } = normalizeMaterial(raw);
    assert.deepEqual(errors, [], raw.id);
    assert.ok(!ids.has(mat.id), raw.id); ids.add(mat.id);
    assert.ok(BUILTIN_NAMES.includes(raw.name), `çeviri listesinde yok: ${raw.name}`);
  }
  for (const L of RAW_LIBRARY.lights) assert.ok(BUILTIN_NAMES.includes(L.name), L.name);
  const B = builtinLibrary();
  assert.ok(B.materials.has(FALLBACK_ID));
  assert.ok(B.materials.size >= 30);
  assert.ok(Object.isFrozen(B.materials.get('bakir-bara')));
  assert.equal(B.lights.find((l) => l.cct === 4000).color[0], 1);
  // ticari renk sistemi adı ve dağıtılan doku yok
  const txt = fs.readFileSync(new URL('../data/render/materials.json', import.meta.url), 'utf8');
  assert.doesNotMatch(txt.replace(/ör\. RAL\)/g, ''), /\bRAL\s*\d/);
  assert.doesNotMatch(txt, /"maps"/);
});

test('malzeme doğrulama: aralık, renk, rol, doku adı (yol / adres reddedilir)', () => {
  assert.equal(normalizeMaterial(null).mat, null);
  assert.equal(normalizeMaterial({ name: 'x' }).mat, null);
  const r = normalizeMaterial({ id: 'a', roughness: 2, metallic: -1, hex: '#xyz', role: 'tavan', maps: { baseColor: { name: 'C:\\dokular\\a.png' }, normal: { name: 'https://x/y.png' }, roughness: { name: 'beton_rough.png', scaleM: 2 }, bilinmeyen: { name: 'x' } } });
  const paths = r.errors.map((e) => e.path).sort();
  for (const p of ['roughness', 'metallic', 'hex', 'role', 'maps.baseColor', 'maps.normal', 'maps.bilinmeyen']) assert.ok(paths.includes(p), p);
  assert.equal(r.mat.roughness, 1); assert.equal(r.mat.metallic, 0);
  assert.deepEqual(r.mat.maps, { roughness: { name: 'beton_rough.png', scaleM: 2 } });
  // ρ geçirgenlikle elde edilemiyorsa hata
  assert.ok(normalizeMaterial({ id: 'g', rho: 0.9, transmission: 0.9 }).errors.some((e) => e.path === 'rho'));
  // ışıyan yüzey CCT'den renk alır
  const e = normalizeMaterial({ id: 'e', emissiveCct: 2700 }).mat;
  assert.equal(e.emissiveStrength, 1);
  e.emissive.forEach((v, i) => close(v, cctToRgb(2700).color[i], 1e-12));
});

// ------------------------------------------------------------------ atama önceliği

test('atama önceliği: nesne > blok > katman deseni > varsayılan > yerleşik', () => {
  const S = emptyState();
  const lamp = { uid: 'U1', type: 'INSERT', name: 'ARMATUR-60', layer: 'E-AYDINLATMA' };
  assert.deepEqual(resolveMaterialId(lamp, S), { id: FALLBACK_ID, source: 'fallback' });
  setDefault(S, 'beton-brut');
  assert.deepEqual(resolveMaterialId(lamp, S), { id: 'beton-brut', source: 'default' });
  setLayerRule(S, 'E-*', 'pvc-gri');
  setLayerRule(S, 'E-AYD*', 'aluminyum');
  // sıradaki ilk eşleşen
  assert.deepEqual(resolveMaterialId(lamp, S), { id: 'pvc-gri', source: 'layer', rule: 0 });
  moveLayerRule(S, 1, -1);
  assert.deepEqual(resolveMaterialId(lamp, S), { id: 'aluminyum', source: 'layer', rule: 0 });
  assignBlock(S, 'ARMATUR-60', 'boya-beyaz');
  assert.deepEqual(resolveMaterialId(lamp, S), { id: 'boya-beyaz', source: 'block' });
  assignObjects(S, ['U1'], 'bakir-bara');
  assert.deepEqual(resolveMaterialId(lamp, S), { id: 'bakir-bara', source: 'object' });
  // geri sökme: her düzey kaldırılınca bir alttakine düşer
  assignObjects(S, ['U1'], null);
  assert.equal(resolveMaterialId(lamp, S).source, 'block');
  assignBlock(S, 'ARMATUR-60', null);
  assert.equal(resolveMaterialId(lamp, S).source, 'layer');
  removeLayerRule(S, 0); removeLayerRule(S, 0);
  assert.equal(resolveMaterialId(lamp, S).source, 'default');
  setDefault(S, null);
  assert.equal(resolveMaterialId(lamp, S).source, 'fallback');
});

test('blok içi nesne: eklemenin uid / blok adı / 0 katmanı devralma; tanımsız malzeme atlanır', () => {
  const S = emptyState();
  setLayerRule(S, 'E-PANO', 'pano-boya-acik-gri');
  setLayerRule(S, 'DETAY', 'paslanmaz-celik');
  const child0 = { uid: 'C1', layer: '0' }, childD = { uid: 'C2', layer: 'DETAY' };
  const ctx = { block: 'PANO-A', insertUid: 'INS1', insertLayer: 'E-PANO' };
  assert.equal(resolveMaterialId(child0, S, ctx).id, 'pano-boya-acik-gri'); // 0 → eklemenin katmanı
  assert.equal(resolveMaterialId(childD, S, ctx).id, 'paslanmaz-celik');
  assignBlock(S, 'PANO-A', 'pano-boya-koyu-gri');
  assert.equal(resolveMaterialId(childD, S, ctx).id, 'pano-boya-koyu-gri');
  assignObjects(S, ['INS1'], 'galvaniz-celik');
  assert.equal(resolveMaterialId(childD, S, ctx).id, 'galvaniz-celik');
  assignObjects(S, ['C2'], 'bakir-bara'); // çocuğun kendi ataması eklemeninkinden önce
  assert.equal(resolveMaterialId(childD, S, ctx).id, 'bakir-bara');
  // tanımsız malzeme: atama atlanır
  assignObjects(S, ['C2'], 'yok-boyle-bir-sey');
  assert.equal(resolveMaterialId(childD, S, ctx).id, 'galvaniz-celik');
  assert.deepEqual(danglingRefs(S).map((d) => d.id), ['yok-boyle-bir-sey']);
  assert.equal(validateState(serializeState(S)).ok, false);
  // her zaman bir malzeme
  assert.equal(materialFor({ uid: 'C2' }, S).source, 'fallback'); // bağlamsız: tanımsız atama atlanır, kural yok
  assert.equal(materialFor({ uid: 'X', layer: 'BILINMEZ' }, S).material.id, FALLBACK_ID);
});

test('katman deseni: joker, büyük / küçük harf ve Türkçe I / İ', () => {
  assert.ok(globMatch('E-KABLO*', 'e-kablo-güç'));
  assert.ok(globMatch('E-?ANO', 'E-PANO'));
  assert.ok(!globMatch('E-?ANO', 'E-PPANO'));
  assert.ok(globMatch('e-aydinlatma', 'E-AYDINLATMA'));
  assert.ok(globMatch('E-AYDİNLATMA', 'e-aydınlatma'));
  assert.ok(globMatch('A.B*', 'A.BC'));
  assert.ok(!globMatch('A.B*', 'AXBC')); // nokta düz karakter
  assert.ok(!globMatch('E-PANO', 'E-PANO-2'));
});

test('proje kütüphanesi: geçersiz kılma, silme, benzersiz kimlik, katman adı değişimi, kullanım özeti', () => {
  const S = emptyState();
  assert.equal(hasState(S), false);
  assert.deepEqual(serializeState(S), {});
  // yerleşik kimlikli proje kaydı yerleşiği geçersiz kılar
  assert.ok(upsertMaterial(S, { id: 'beton-brut', name: 'Bizim beton', hex: '#888888', rho: 0.3 }).ok);
  close(reflectanceOf(getMaterial(S, 'beton-brut')).rho, 0.3, 1e-9);
  assert.equal(allMaterials(S).filter((m) => m.id === 'beton-brut').length, 1);
  assert.equal(uniqueMaterialId(S, 'beton-brut'), 'beton-brut-2');
  assert.equal(uniqueMaterialId(S, 'Yeni Malzeme!'), 'yeni-malzeme');
  setLayerRule(S, 'A-DUVAR', 'beton-brut');
  setLayerRule(S, 'A-*', 'boya-beyaz');
  assert.equal(renameLayer(S, 'a-duvar', 'A-DUVAR-YENI'), 1);
  assert.equal(S.assign.layers[0].pattern, 'A-DUVAR-YENI');
  assert.equal(S.assign.layers[1].pattern, 'A-*');
  upsertMaterial(S, { id: 'ozel', name: 'Özel', hex: '#ff0000', rho: 0.2 });
  assignObjects(S, ['U9'], 'ozel');
  assert.equal(removeMaterial(S, 'ozel'), 1); // başvuru kalır
  assert.equal(removeMaterial(S, 'boya-beyaz'), -1); // yerleşik silinmez
  const ents = [{ uid: 'U1', layer: 'A-DUVAR-YENI' }, { uid: 'U2', layer: 'A-TAVAN' }, { uid: 'U3', layer: 'A-ZEMIN' }, { uid: 'U9', layer: 'X' }];
  const sum = usageSummary(ents, S);
  assert.deepEqual(sum.map((r) => [r.id, r.count]), [['boya-beyaz', 2], ['beton-brut', 1], [FALLBACK_ID, 1]]);
  assert.equal(sum[0].sources.layer, 2);
});

test('durum normalleştirme ve serileştirme: gidiş-dönüş, bozuk girdi hatası, sınırlar', () => {
  const S = emptyState();
  upsertMaterial(S, { id: 'k1', name: 'Kullanıcı 1', hex: '#336699', rho: 0.25, roughness: 0.3, role: 'wall', maps: { baseColor: { name: 'tugla.jpg', scaleM: 0.5 } } });
  assignObjects(S, ['A', 'B'], 'k1');
  assignBlock(S, 'PRIZ', 'plastik-beyaz');
  setLayerRule(S, 'E-*', 'pvc-gri', 'object');
  setDefault(S, 'boya-beyaz');
  const ser = serializeState(S);
  assert.equal(ser.format, 'vcmat'); assert.equal(ser.v, 1);
  const { state, errors } = normalizeState(JSON.parse(JSON.stringify(ser)));
  assert.deepEqual(errors, []);
  assert.equal(JSON.stringify(serializeState(state)), JSON.stringify(ser));
  assert.ok(validateState(ser).ok);
  const bad = normalizeState({ v: 7, library: { x: { id: 'x', roughness: 'çok' } }, assign: { objects: { A: 5 }, blocks: [], layers: [{ pattern: '', mat: 'a' }, { pattern: 'E', mat: 'b', role: 'tavan' }], default: 42 } });
  const paths = bad.errors.map((e) => e.path);
  for (const p of ['v', 'library.x.roughness', 'assign.objects.A', 'assign.blocks', 'assign.layers.0', 'assign.layers.1.role', 'assign.default']) assert.ok(paths.includes(p), p);
  assert.equal(bad.state.assign.layers.length, 1);
  assert.equal(normalizeState('metin').errors.length, 1);
  assert.deepEqual(normalizeState({}).errors, []);
});

test('içe / dışa aktarma (vcmatlib)', () => {
  const S = emptyState();
  upsertMaterial(S, { id: 'k1', name: 'K1', hex: '#ffcc00', rho: 0.6 });
  upsertMaterial(S, { id: 'k2', name: 'K2', metallic: 1, baseColor: [0.9, 0.9, 0.9], roughness: 0.2 });
  const pack = exportLibrary(Object.values(S.library));
  assert.equal(pack.format, 'vcmatlib');
  const r = importLibrary(JSON.stringify(pack));
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.materials.map((m) => m.id), ['k1', 'k2']);
  r.materials[0].baseColor.forEach((v, i) => close(v, S.library.k1.baseColor[i], 1e-12));
  assert.equal(importLibrary('{bozuk').materials.length, 0);
  assert.equal(importLibrary({ format: 'baska' }).materials.length, 0);
  const dup = importLibrary([{ id: 'a' }, { id: 'a' }]);
  assert.equal(dup.materials.length, 1); assert.equal(dup.errors.length, 1);
});

// ------------------------------------------------------------------ motor çıktıları

test('glTF 2.0 malzemesi ve KHR_materials_* eklentileri; three.js parametreleri', () => {
  const B = builtinLibrary().materials;
  const g = toGltfMaterial(B.get('cam-seffaf'));
  assert.deepEqual(g.extensionsUsed, ['KHR_materials_transmission']);
  assert.equal(g.material.extensions.KHR_materials_transmission.transmissionFactor, 0.9);
  assert.equal(g.material.pbrMetallicRoughness.metallicFactor, 0);
  const o = toGltfMaterial(B.get('difuzor-opal'));
  assert.deepEqual(o.extensionsUsed.sort(), ['KHR_materials_ior', 'KHR_materials_transmission']);
  assert.equal(o.material.extensions.KHR_materials_ior.ior, 1.49);
  const p = toGltfMaterial(B.get('pano-boya-acik-gri'));
  assert.ok(p.extensionsUsed.includes('KHR_materials_clearcoat'));
  close(p.material.extras.voltcad.rho, 0.6, 1e-6);
  const cu = toGltfMaterial(B.get('bakir-bara'));
  assert.deepEqual(cu.material.pbrMetallicRoughness.baseColorFactor, [0.955, 0.638, 0.538, 1]);
  assert.equal(cu.material.pbrMetallicRoughness.metallicFactor, 1);
  assert.deepEqual(cu.extensionsUsed, []);
  const led = toGltfMaterial({ ...B.get('led-panel-isik'), emissiveStrength: 20 });
  assert.equal(led.material.extensions.KHR_materials_emissive_strength.emissiveStrength, 20);
  assert.equal(led.material.emissiveFactor.length, 3);
  const th = toThreeParams(B.get('cam-seffaf'));
  assert.equal(th.transmission, 0.9); assert.equal(th.ior, 1.5); assert.equal(th.emissiveIntensity, 0);
  // JSON'a güvenle yazılır
  assert.doesNotThrow(() => JSON.parse(JSON.stringify(toGltfMaterial(B.get('boya-beyaz')))));
  const L = applyCctToLight({ color: [1, 1, 1] }, 3000);
  assert.equal(L.cct, 3000); assert.equal(Math.max(...L.color), 1);
});

// ------------------------------------------------------------------ eklenti: komut, .vcad, tek geri alma adımı

test('eklenti: komutlar kayıtlı, atama tek geri alma adımı, .vcad gidiş-dönüşü', () => {
  for (const c of ['MALZEME', 'RMAT', 'RMALZEME', 'RENDERMALZEME', 'MATERIALS']) assert.equal(registry.commands[c], 'rendermaterials', c);
  assert.ok(registry.actions.rendermaterials);

  const doc = new CadDocument();
  doc.units = 4;
  setHost({ get doc() { return doc; }, get modelDoc() { return doc; }, editor: { doc }, toast() {} });
  // boş durum .vcad'e yazılmaz
  assert.equal(doc.toNative().docExt.renderscene, undefined);
  const before = doc.undoStack.length;
  assert.ok(commitMaterials(doc, 'Malzeme ata', (s) => { assignObjects(s, ['U1', 'U2'], 'bakir-bara'); setLayerRule(s, 'E-*', 'pvc-gri'); return true; }));
  assert.equal(doc.undoStack.length, before + 1, 'tek geri alma adımı');
  assert.equal(materialForEntity(doc, { uid: 'U1', layer: 'E-KABLO' }).material.id, 'bakir-bara');
  assert.equal(materialForEntity(doc, { uid: 'U3', layer: 'E-KABLO' }).source, 'layer');
  // değişiklik yoksa adım eklenmez
  assert.equal(commitMaterials(doc, 'boş', (s) => assignObjects(s, ['U1'], 'bakir-bara') > 0), false);
  assert.equal(doc.undoStack.length, before + 1);

  const nat = JSON.parse(JSON.stringify(doc.toNative()));
  assert.equal(nat.docExt.renderscene.materials.format, 'vcmat');
  const d2 = new CadDocument();
  d2.loadNative(nat, 'kopya.vcad');
  assert.equal(JSON.stringify(sceneOf(d2).materials), JSON.stringify(nat.docExt.renderscene.materials));
  assert.equal(materialsStateOf(d2).assign.objects.U2, 'bakir-bara');
  assert.equal(JSON.stringify(JSON.parse(JSON.stringify(d2.toNative())).docExt.renderscene), JSON.stringify(nat.docExt.renderscene));

  // geri al / yinele
  doc.undo();
  assert.deepEqual(materialsStateOf(doc).assign.objects, {});
  assert.equal(materialForEntity(doc, { uid: 'U1', layer: 'E-KABLO' }).source, 'fallback');
  doc.redo();
  assert.equal(materialForEntity(doc, { uid: 'U1', layer: 'E-KABLO' }).material.id, 'bakir-bara');
});

// ------------------------------------------------------------------ gözden geçirme düzeltmeleri

test('büyük çizim: 5000 UID .vcad gidiş-dönüşünde korunur; sahne sınırını aşan işleme reddedilir', () => {
  const doc = new CadDocument();
  const toasts = [];
  setHost({ get doc() { return doc; }, get modelDoc() { return doc; }, editor: { doc }, toast(m, e) { toasts.push([m, e]); } });
  const uids = Array.from({ length: 5000 }, () => newUid());
  assert.equal(commitMaterials(doc, 'Malzeme ata', (s) => assignObjects(s, uids, 'galvanizli-celik') > 0), true);
  const ser = sceneOf(doc).materials;
  assert.ok(Array.isArray(ser.assign.objectsByMat['galvanizli-celik']), 'malzemeye göre gruplu kalıcı biçim');
  assert.ok(serializedChars(ser) <= SCENE_CHARS, `${serializedChars(ser)} karakter`);
  const nat = JSON.parse(JSON.stringify(doc.toNative()));
  const d2 = new CadDocument();
  d2.loadNative(nat, 'buyuk.vcad');
  const st = materialsStateOf(d2);
  assert.equal(Object.keys(st.assign.objects).length, 5000);
  assert.equal(st.assign.objects[uids[4999]], 'galvanizli-celik');
  // sınırı aşan değişiklik: null döner, uyarı verilir, durum ve geri alma yığını değişmez
  const undoN = doc.undoStack.length;
  const more = Array.from({ length: 4000 }, () => newUid());
  assert.equal(commitMaterials(doc, 'Malzeme ata', (s) => assignObjects(s, more, 'bakir-bara') > 0), null);
  assert.equal(doc.undoStack.length, undoN);
  assert.equal(Object.keys(materialsStateOf(doc).assign.objects).length, 5000);
  assert.ok(toasts.some(([, e]) => e === true));
  // eski biçim (objects {uid: id}) okunur ve gruplu biçime çevrilir
  const legacy = normalizeState({ v: 1, assign: { objects: { A: 'bakir-bara', B: 'bakir-bara', C: 'pvc-gri' } } });
  assert.deepEqual(legacy.errors, []);
  assert.deepEqual(serializeState(legacy.state).assign.objectsByMat, { 'bakir-bara': ['A', 'B'], 'pvc-gri': ['C'] });
  assert.equal(fitsScene({ x: 'a'.repeat(SCENE_CHARS) }), false);
});

test('katman deseni: çok yıldızlı kötü niyetli desen doğrusal sürede reddedilir', () => {
  const t0 = performance.now();
  assert.equal(globMatch('*A*A*A*A*A*A*A*B', 'A'.repeat(40)), false);
  assert.equal(globMatch('*A*A*A*A*A*A*A*A*B', 'A'.repeat(200)), false);
  assert.equal(globMatch('*'.repeat(200) + 'B', 'A'.repeat(250)), false);
  assert.ok(performance.now() - t0 < 50, `${performance.now() - t0} ms`);
  // anlam korunur
  assert.ok(globMatch('*A*B', 'XAYB')); assert.ok(globMatch('E-?AB*', 'e-kablo-1')); assert.ok(!globMatch('E-?AB*', 'E-AB')); assert.ok(globMatch('E-?AB*', 'E-KAB'));
  assert.ok(globMatch('**', '')); assert.ok(globMatch('a*', 'A')); assert.ok(!globMatch('?', ''));
});

test('ışık rengi: CCT değişiminde Y(renk)·şiddet sabit kalır', () => {
  const L = { color: [1, 1, 1], intensity: 1000 };
  const y0 = luminanceY(L.color) * L.intensity;
  for (const T of [2700, 6500, 4000, 1800, 12000, 3000]) {
    applyCctToLight(L, T);
    close(luminanceY(L.color) * L.intensity, y0, 1e-6 * y0, `${T} K`);
    close(Math.max(...L.color), 1, 1e-9);
  }
  // 2700 K: Y(max-normalize renk) ≈ 0,52 → şiddet ≈ 1000 / 0,52
  const W = applyCctToLight({ color: [1, 1, 1], intensity: 1000 }, 2700);
  close(W.intensity, 1000 / luminanceY(W.color), 1e-6);
  assert.ok(W.intensity > 1800);
  // şiddetsiz ışık bozulmaz
  assert.equal(applyCctToLight({ color: [1, 1, 1] }, 3000).intensity, undefined);
});

test('malzeme düzenleme formu: CCT\'siz ışıyan yerleşiğin kopyası ışımasını korur', () => {
  const S = emptyState();
  const src = getMaterial(S, 'acil-cikis-levha');
  assert.ok(src && src.emissive.some((v) => v > 0) && !src.emissiveCct);
  const f = { name: 'Levha kopya', hex: linearToHex(src.baseColor), rho: reflectanceOf(src).rho, metallic: src.metallic, roughness: src.roughness, transmission: src.transmission, ior: src.ior, cct: undefined, role: null };
  const raw = materialFromEdit(src, f, S);
  const r = upsertMaterial(S, raw);
  assert.ok(r.ok, JSON.stringify(r.errors));
  assert.deepEqual(r.mat.emissive, src.emissive);
  assert.equal(r.mat.emissiveStrength, src.emissiveStrength);
  assert.notEqual(r.mat.id, src.id);
  assert.equal(r.mat.category, 'kullanici');
  // CCT girilirse CCT rengi kullanılır
  const led = materialFromEdit(getMaterial(S, 'led-panel-isik'), { ...f, cct: 3000 }, S);
  assert.equal(led.emissiveCct, 3000); assert.equal(led.emissive, undefined);
});

test('kütüphane anahtarları: uzun ve __proto__ anahtarları reddedilir, prototip değişmez', () => {
  const o = JSON.parse('{"v":1,"library":{"__proto__":{"id":"x","rho":0.5},"' + 'k'.repeat(500) + '":{"rho":0.4},"iyi":{"rho":0.3}},"assign":{"objects":{"__proto__":"iyi"},"blocks":{"__proto__":"iyi"}}}');
  const { state, errors } = normalizeState(o);
  assert.deepEqual(Object.keys(state.library), ['iyi']);
  assert.equal(Object.getPrototypeOf(state.library), Object.prototype);
  assert.equal(Object.getPrototypeOf(state.assign.objects), Object.prototype);
  assert.equal(Object.getPrototypeOf(state.assign.blocks), Object.prototype);
  assert.ok(errors.length >= 3, JSON.stringify(errors));
  assert.ok(Object.keys(state.library).every((k) => k.length <= 64));
  // düzenleme yolları da reddeder
  const S = emptyState();
  assert.equal(upsertMaterial(S, { id: '__proto__', rho: 0.5 }).ok, false);
  assert.equal(assignObjects(S, ['__proto__'], 'iyi'), 0);
  assert.equal(assignBlock(S, '__proto__', 'iyi'), false);
  assert.equal(Object.getPrototypeOf(S.library), Object.prototype);
});
