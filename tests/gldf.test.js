// GLDF ve L3D okuyucuları (src/light/gldf.js, src/light/l3d.js) — sentetik kaplarla
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { zipSync, strToU8 } from 'three/examples/jsm/libs/fflate.module.js';
import { readGldf, parseProductXml, resolveVariant, variantLabel, gldfMeta, localeText, locateEntry, photometryKind, isZip, decodeBytes } from '../src/light/gldf.js';
import { readL3d, buildMesh, parseObj, parseMtl, parseStructureXml, packMesh, unpackMesh, emitDimsOf, l3dToRecord, localMatrix, applyPt, placementMatrix, MAX_STORED_TRIS, UNIT_SCALE } from '../src/light/l3d.js';
import { parsePhotometryEx } from '../src/light/phfile.js';
import { poseMatrix } from '../src/light/illum.js';
import { parseXml } from '../src/catalog-import.js';
import { gldfBytes, productXml, l3dBytes, structureXml, boxObj } from './gldf-fixtures.js';

const near = (a, b, tol = 1e-9, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} beklenen ${b}, bulunan ${a}`);

test('product.xml: başlık, tanımlar ve varyantlar (sortOrder sırası, çok dilli ad)', () => {
  const M = parseProductXml(productXml());
  assert.equal(M.header.manufacturer, 'Örnek Armatür AŞ (kurgusal)');
  assert.equal(M.header.formatVersion, '1.0-rc3');
  assert.equal(M.files.size, 4);
  assert.equal(M.photometries.get('ph1').fileId, 'ldt1');
  near(M.photometries.get('ph1').descriptive.efficacy, 120);
  assert.equal(M.lightSources.get('ls1').cct, 4000);
  assert.equal(M.lightSources.get('ls1').name, 'LED modül'); // tr önceliği
  const cg = M.controlGears.get('cg1');
  assert.deepEqual(cg.interfaces, ['DALI-2']);
  assert.equal(cg.dimmable, true);
  assert.deepEqual(cg.voltage, { min: 220, max: 240, fixed: null, type: 'AC', frequency: '50/60' });
  assert.equal(M.emitters.get('em2').items[0].emergencyBehaviour, 'Combined');
  assert.equal(M.emitters.get('em3').items[0].kind, 'sensor');
  assert.deepEqual(M.sensors.get('s1').detectorTypes, ['PIR']);
  assert.equal(M.geometries.get('sg1').shape.type, 'cuboid');
  assert.equal(M.geometries.get('mg1').files[0].lod, 'Medium');
  assert.deepEqual(M.variants.map((v) => v.id), ['v1', 'v2', 'v3']);
  assert.equal(M.variants[0].name, 'Panel 600 840 (TR)');
  assert.equal(M.product.name, 'Örnek panel');
  assert.equal(M.product.attrs.ip, 'IP40');
  near(M.product.attrs.powerFactor, 0.95);
  assert.deepEqual(M.product.attrs.usefulLife, ['L80B10 50000h']);
  assert.equal(M.variants[0].geometry[0].kind, 'model');
  assert.equal(M.variants[0].geometry[0].emitters[0].externalName, 'LEO1');
});

test('localeText dil önceliği ve yedekler', () => {
  const n = parseXml('<N><Locale language="de">A</Locale><Locale language="en-GB">B</Locale></N>').children[0];
  assert.equal(localeText(n), 'B');
  assert.equal(localeText(n, ['de']), 'A');
  assert.equal(localeText(n, ['fr']), 'A');
  assert.equal(localeText(parseXml('<N>düz</N>').children[0]), 'düz');
  assert.equal(localeText(null), '');
});

test('readGldf: ZIP kabı, dosyaların klasörden bulunması', () => {
  const M = readGldf(gldfBytes());
  assert.equal(M.files.get('ldt1').path, 'ldc/panel.ldt');
  assert.equal(M.files.get('geo1').path, 'geo/panel.l3d');
  assert.ok(M.files.get('geo1').bytes.length > 100);
  assert.deepEqual(M.warnings, []);
  assert.equal(M.entryCount, 5);
});

test('varyant v1: fotometri, akı, güç, CCT, sürücü, sensör ve L3D başvurusu', () => {
  const M = readGldf(gldfBytes());
  const r = resolveVariant(M, 'v1');
  assert.equal(r.photometry.kind, 'ldt');
  const ph = parsePhotometryEx(r.photometry.text, r.photometry.name);
  assert.equal(ph.format, 'EULUMDAT');
  assert.equal(ph.info.lumName, 'ORNEK PANEL 600');
  assert.equal(r.flux, 3600);
  assert.equal(r.power, 28); // ışık kaynağı RatedInputPower × 1
  assert.equal(r.cct, 4000); assert.equal(r.cri, 80);
  assert.equal(r.driver.name, 'DALI driver');
  near(r.driver.standbyPower, 0.3);
  assert.equal(r.sensors.length, 1);
  assert.deepEqual(r.sensors[0].detectionMethods, ['Presence']);
  assert.equal(r.sensors[0].hasFile, true);
  assert.equal(r.emergency, null);
  assert.equal(r.geometry.kind, 'model');
  assert.equal(r.geometry.fileName, 'panel.l3d');
  assert.ok(isZip(r.geometry.bytes));
  assert.deepEqual(r.geometry.emitterNames, ['LEO1']);
  // ürün boyutu: Width (C0–C180) → L, Length (C90–C270) → W
  assert.deepEqual(r.dims, { L: 0.6, W: 0.6, H: 0.05 });
  assert.equal(r.attrs.ip, 'IP40'); // üründen devralınır
  assert.deepEqual(r.warnings, []);
  const lab = variantLabel(r);
  assert.ok(lab.includes('3600 lm') && lab.includes('sensörlü') && lab.includes('L3D'), lab);
  const meta = gldfMeta(M, r, { geoHash: 'gx', sourceName: 'a.gldf' });
  assert.equal(meta.efficacy, 128.6);
  assert.equal(meta.geometry.hash, 'gx');
  assert.equal(meta.sensors[0].detectorTypes[0], 'PIR');
  assert.ok(!JSON.stringify(meta).includes('"bytes"'));
});

test('varyant v2: acil durum (Combined, BLF, süre–akı), basit geometri ve ışık yayan alan, IES mutlak fotometri', () => {
  const M = readGldf(gldfBytes());
  const r = resolveVariant(M, M.variants.find((v) => v.id === 'v2'));
  assert.equal(r.photometry.kind, 'ies');
  assert.equal(parsePhotometryEx(r.photometry.text, r.photometry.name).absolute, true);
  assert.equal(r.emergency.behaviour, 'Combined');
  near(r.emergency.blf, 0.15);
  assert.deepEqual(r.emergency.durations, [{ hours: 1, flux: 320 }, { hours: 3, flux: 300 }]);
  assert.deepEqual(r.emergency.dedicatedType, ['Evacuation Light']);
  assert.equal(r.geometry.kind, 'simple');
  assert.deepEqual(r.dims, { L: 0.3, W: 0.1, H: 0.04 });
  near(r.emit.L, 0.28); near(r.emit.W, 0.08);
  assert.equal(r.name, 'Emergency bar');
});

test('bozuk varyant ve hatalar: eksik emitter, URL fotometri, ZIP değil, product.xml yok', () => {
  const M = readGldf(gldfBytes());
  const r = resolveVariant(M, 'v3');
  assert.ok(r.warnings.some((w) => w.includes('yok')));
  assert.equal(r.photometry, null);
  assert.throws(() => resolveVariant(M, 'zz'), /varyant bulunamadı/);
  const U = readGldf(gldfBytes({ urlPhotometry: true }));
  const ru = resolveVariant(U, 'v1');
  assert.equal(ru.photometry.text, null);
  assert.ok(ru.warnings.some((w) => w.includes('bağlantıyla')));
  assert.throws(() => readGldf(strToU8('not zip')), /ZIP dosyası değil/);
  assert.throws(() => readGldf(zipSync({ 'a.txt': strToU8('x') })), /product\.xml bulunamadı/);
  assert.throws(() => parseProductXml('<Foo/>'), /Root/);
  assert.throws(() => parseProductXml('<Root><Header/></Root>'), /GeneralDefinitions/);
});

test('sürüm toleransı: ad alanı önekleri ve bilinmeyen öğeler yok sayılır', () => {
  const xml = productXml().replace(/<(\/?)(Root|Header|Variant)\b/g, '<$1g:$2').replace('<g:Root ', '<g:Root xmlns:g="urn:x" ').replace('<GeneralDefinitions>', '<GeneralDefinitions><GelecekOge a="1"><Alt/></GelecekOge>');
  const M = parseProductXml(xml);
  assert.equal(M.variants.length, 3);
  assert.equal(resolveVariant(M, 'v2').emergency.behaviour, 'Combined');
});

test('yardımcılar: locateEntry, photometryKind, decodeBytes (UTF-8 / Windows-1252)', () => {
  const m = new Map([['ldc/A.LDT', 1], ['geo/x.l3d', 2], ['other/a.ldt', 3]]);
  assert.equal(locateEntry(m, 'a.ldt', 'ldc/eulumdat'), 'ldc/A.LDT');
  assert.equal(locateEntry(m, 'x.l3d', ''), 'geo/x.l3d');
  assert.equal(locateEntry(m, 'yok.ies', 'ldc/ies'), null);
  assert.equal(photometryKind('ldc/eulumdat', ''), 'ldt');
  assert.equal(photometryKind('', 'a.IES'), 'ies');
  assert.equal(photometryKind('ldc/tm33', 'a.xml'), null);
  assert.equal(decodeBytes(new Uint8Array([0xef, 0xbb, 0xbf, 0x61])), 'a');
  assert.equal(decodeBytes(new Uint8Array([0x47, 0xfc])), 'Gü');
});

test('OBJ: negatif indeks, gruplar, geçersiz yüzler; MTL Kd', () => {
  const o = parseObj('v 0 0 0\nv 1 0 0\nv 0 1 0\nv 1 1 0\ng a\nf -4 -3 -2\nf 1/1/1 2/2/2 4/4/4 3/3/3\ng b\nf 1 2 9\nf 2 4 3\n');
  assert.equal(o.faces.length, 3);
  assert.deepEqual(o.faces[0].idx, [0, 1, 2]);
  assert.deepEqual(o.faces[1].idx, [0, 1, 3, 2]);
  assert.deepEqual(o.groups, ['a', 'b']);
  assert.equal(o.faces[2].group, 1); assert.equal(o.faces[2].gi, 0);
  assert.ok(o.warnings[0].includes('1 geçersiz'));
  assert.deepEqual(parseMtl('newmtl k\nKd 1 0.5 2\n'), { k: [1, 0.5, 1] });
});

test('L3D: birim (mm → m), ışık yayan yüz ataması, LEO merkezi ve normali, sınır kutusu', () => {
  const l3d = readL3d(l3dBytes());
  assert.equal(l3d.structure.defs.get('govde').scale, UNIT_SCALE.mm);
  assert.equal(l3d.structure.header.formatVersion, '0.11');
  const m = buildMesh(l3d);
  assert.deepEqual(m.warnings, []);
  near(m.bbox.min[0], -0.3, 1e-12); near(m.bbox.max[1], 0.3, 1e-12); near(m.bbox.min[2], -0.05, 1e-12); near(m.bbox.max[2], 0, 1e-12);
  assert.equal(m.triCount, 12);
  assert.equal(m.emissive.length, 2 * 9); // alt dörtgen = 2 üçgen
  for (let i = 2; i < m.emissive.length; i += 3) near(m.emissive[i], -0.05, 1e-12);
  assert.equal(m.parts.length, 1);
  assert.equal(m.parts[0].color, '#e6e6e6'); // MTL Kd 0.9
  assert.equal(m.parts[0].tris.length, 10 * 9);
  near(m.leos[0].center[2], -0.05); near(m.leos[0].normal[2], -1);
  assert.deepEqual(emitDimsOf(m), { L: 0.58, W: 0.56 });
});

test('L3D: yüz ataması yoksa LEO dikdörtgeni ışık yayan yüzey olur; eklem varsayılan dönüşü uygulanır', () => {
  const m = buildMesh(readL3d(l3dBytes({ withSurface: false, units: 'm', joint: true, mtl: false })));
  assert.equal(m.parts[0].color, '#c7ccd1'); // MTL yok → varsayılan gri
  // gövde 600 m'lik (birim m) — kutu metre ölçeğinde
  near(m.bbox.max[0], 300, 1e-9);
  // 2 (LEO1 dikdörtgen) + 22 (LEO2 daire, 24 kenar → 22 üçgen)
  assert.equal(m.emissive.length / 9, 2 + 22);
  const leo2 = m.leos.find((l) => l.partName === 'LEO2');
  // eklem z = −0,05'te, X ekseninde 90°: yerel (0,0,−0,1) → (0, 0,1, −0,05)
  near(leo2.center[0], 0, 1e-12); near(leo2.center[1], 0.1, 1e-12); near(leo2.center[2], -0.05, 1e-12);
  near(leo2.normal[1], 1, 1e-12);
  assert.deepEqual(m.joints[0].angle, { x: 90, y: 0, z: 0 });
  // açı sınıra kırpılır
  const m2 = buildMesh(readL3d(l3dBytes({ joint: true })), { jointAngles: { mafsal: { x: 120 } } });
  assert.equal(m2.joints[0].angle.x, 90);
  const m3 = buildMesh(readL3d(l3dBytes({ joint: true })), { jointAngles: { mafsal: { x: 0 } } });
  near(m3.leos.find((l) => l.partName === 'LEO2').center[2], -0.15, 1e-12);
});

test('L3D hataları: structure.xml yok, kök yanlış, eksik OBJ uyarısı', () => {
  assert.throws(() => readL3d(zipSync({ 'a.obj': strToU8('v 0 0 0') })), /structure\.xml/);
  assert.throws(() => parseStructureXml('<Foo/>'), /Luminaire/);
  const l3d = readL3d(zipSync({ 'structure.xml': strToU8(structureXml()) }));
  assert.ok(l3d.warnings.some((w) => w.includes('Geometri dosyası yok')));
  const m = buildMesh(l3d);
  assert.ok(m.warnings.some((w) => w.includes('yüklenemedi')));
  assert.equal(m.emissive.length, 18); // LEO yine çizilir
});

test('packMesh / unpackMesh: nicemleme hatası < sınır kutusu/65535, büyük ağda yalnız kutu', () => {
  const r = l3dToRecord(l3dBytes());
  assert.equal(r.rec.v, 1);
  assert.equal(r.rec.simplified, false);
  const back = unpackMesh(JSON.parse(JSON.stringify(r.rec)));
  const a = r.mesh.parts[0].tris, b = back.parts[0].tris;
  assert.equal(a.length, b.length);
  for (let i = 0; i < a.length; i++) near(b[i], a[i], 0.6 / 65535 + 1e-7);
  assert.equal(back.emissive.length, r.mesh.emissive.length);
  const big = { ...r.mesh, triCount: MAX_STORED_TRIS + 1 };
  const pk = packMesh(big);
  assert.equal(pk.simplified, true);
  assert.equal(unpackMesh(pk).parts[0].tris.length, 12 * 9);
  assert.throws(() => packMesh({ bbox: null }), /boş/);
  assert.throws(() => unpackMesh({ v: 2 }), /geçersiz/);
});

test('yerleşim matrisi: illum.js duruşu (dönüş + eğim + ayna) ve çizim birimi ölçeği', () => {
  // L3D yerel (ZXY) matrisi: tek eksen
  const L = localMatrix({ x: 1, y: 0, z: 0 }, { x: 0, y: 0, z: 90 });
  const p = applyPt(L, 1, 0, 0); near(p[0], 1, 1e-12); near(p[1], 1, 1e-12);
  // 90° dönüş, mm çizim: armatür +X (C0) → dünya +Y, 1 m → 1000 birim
  const M = placementMatrix(poseMatrix(Math.PI / 2, 0, 0), { x: 5000, y: 0, z: 2800 }, 0.001, 1);
  const q = applyPt(M, 1, 0, 0); near(q[0], 5000, 1e-9); near(q[1], 1000, 1e-9); near(q[2], 2800, 1e-9);
  // eğim: nadir (0,0,−1) C0 yönüne kalkar
  const T = placementMatrix(poseMatrix(0, Math.PI / 2, 0), { x: 0, y: 0, z: 0 }, 1, 1);
  const d = applyPt(T, 0, 0, -1); near(d[0], 1, 1e-12); near(d[2], 0, 1e-12);
  // ayna: yerel +Y → dünya −Y
  const S = placementMatrix(poseMatrix(0, 0, 0), { x: 0, y: 0, z: 0 }, 1, -1);
  near(applyPt(S, 0, 1, 0)[1], -1);
});

test('kutu OBJ fikstürü 6 yüz', () => { assert.equal(parseObj(boxObj()).faces.length, 6); });
