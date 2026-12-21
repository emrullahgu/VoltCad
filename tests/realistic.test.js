// "Gerçekçi" raster görsel stili: src/render/raster-setup.js, src/ext/realistic.js. Belge: docs/features/realistic.md
// Kabul (plan §3.7 render-realistic-raster): ışık seçimi (en yakın N) doğru; güneş vektörü src/pv/sun.js ile tutarlı;
// stil kapatılınca orijinal Lambert malzemeler geri gelir; src/view3d.js'e dokunulmaz.
import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import * as THREE from 'three';
import {
  STYLE_KEY, DEFAULT_OPTIONS, MAX_LIGHTS_LIMIT, SUN_NORMAL_LUX, normalizeOptions, sunDirection, sunFromScene, intensityScale,
  lightsToView, selectLights, lightSignature, illuminanceAt, exposureFor, backgroundLinear, makeKeyedColorOf, decodeKey,
  paramsForKey, needsPhysical, enterStyle, exitStyle, captureRenderState, restoreRenderState, buildRealisticGroup,
  buildLightGroup, disposeGroup,
} from '../src/render/raster-setup.js';
import { sunVector, sunPosition } from '../src/pv/sun.js';
import { VISUAL_STYLES } from '../src/model3d.js';
import { collect3D } from '../src/view3d.js';
import { CadDocument } from '../src/document.js';
import { emptyScene, effectiveLights, normalizeScene } from '../src/render/scene.js';
import { toScenePoint, zUpToYUp, maxLuminance, exposureScale } from '../src/render/camera.js';
import { emptyState, assignObjects, assignBlock, setLayerRule, resolveMaterialId, getMaterial, toThreeParams } from '../src/render/materials.js';
import { registry } from '../src/ext-api.js';

const near = (a, b, tol = 1e-9, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg || ''} ${a} ≠ ${b} (±${tol})`);
const nearV = (a, b, tol = 1e-9, msg) => { assert.equal(a.length, b.length); a.forEach((v, i) => near(v, b[i], tol, msg)); };

test('stil anahtarı VISUAL_STYLES içinde; view3d.js gerçekçi stile özgü kod içermez', () => {
  assert.equal(STYLE_KEY, 'realistic');
  assert.ok(VISUAL_STYLES.realistic, 'model3d.js tek anahtar');
  assert.deepEqual(Object.keys(VISUAL_STYLES), ['wire', 'shaded', 'shadedEdges', 'hidden', 'realistic']);
  const src = fs.readFileSync(new URL('../src/view3d.js', import.meta.url), 'utf8');
  assert.ok(!/realistic|raster-setup|GTAO|PMREM|RoomEnvironment/i.test(src), 'view3d.js değişmemeli');
});

test('seçenekler: varsayılanlar ve sınırlar', () => {
  assert.deepEqual(normalizeOptions({}), { ...DEFAULT_OPTIONS });
  const o = normalizeOptions({ maxLights: 99, ao: 0, shadows: 'x', edges: 1, envStrength: -3, northDeg: -90 });
  assert.equal(o.maxLights, MAX_LIGHTS_LIMIT); assert.equal(o.ao, false); assert.equal(o.shadows, true); assert.equal(o.edges, true);
  assert.equal(o.envStrength, 0); assert.equal(o.northDeg, 270);
  assert.equal(normalizeOptions({ maxLights: 'abc' }).maxLights, DEFAULT_OPTIONS.maxLights);
  assert.deepEqual(normalizeOptions(null), { ...DEFAULT_OPTIONS });
});

test('güneş vektörü src/pv/sun.js sunVector ile tutarlı (kuzey +Y)', () => {
  for (const az of [0, 37.5, 90, 135, 180, 224.2, 270, 359]) for (const el of [1, 15, 45, 60.3, 89]) nearV(sunDirection(az, el), sunVector(el, az), 1e-12, `az ${az} el ${el}`);
  // NREL SPA örneği (Reda & Andreas 2004; tests/pvlayout-sun.test.js): sunPosition → aynı yön
  const p = sunPosition({ year: 2003, month: 10, day: 17, hour: 12, minute: 30, second: 30, tz: -7 }, 39.742476, -105.1786, { refraction: false });
  nearV(sunDirection(p.azimuth, p.elevation), sunVector(p.elevation, p.azimuth), 1e-12);
  // öğlen güneyde (azimut 180) ve yukarıda: −Y ve +Z
  const s = sunDirection(180, 30);
  near(s[0], 0, 1e-12); near(s[1], -Math.cos(Math.PI / 6), 1e-12); near(s[2], 0.5, 1e-12);
  near(Math.hypot(...sunDirection(123, 45, 17)), 1, 1e-12);
});

test('güneş: kuzey açısı çizimde döndürür; sahne güneşi kapalı / ufkun altı', () => {
  // kuzey +X (northDeg = 0): doğu −Y olur
  nearV(sunDirection(90, 0, 0), [0, -1, 0], 1e-12);
  nearV(sunDirection(0, 0, 0), [1, 0, 0], 1e-12);
  // kuzey açısı θ: sonuç, sunVector'ün Z ekseni çevresinde (θ − 90°) döndürülmüşüdür
  const th = 120, r = ((th - 90) * Math.PI) / 180, b = sunVector(40, 200), a = sunDirection(200, 40, th);
  nearV(a, [b[0] * Math.cos(r) - b[1] * Math.sin(r), b[0] * Math.sin(r) + b[1] * Math.cos(r), b[2]], 1e-12);
  const S = emptyScene('m');
  assert.equal(sunFromScene(S).on, false, 'varsayılan kapalı');
  S.environment.sun = { on: true, azimuthDeg: 180, elevationDeg: 45 };
  const sun = sunFromScene(S);
  assert.equal(sun.on, true); assert.equal(sun.lux, SUN_NORMAL_LUX); nearV(sun.dir, sunVector(45, 180), 1e-12);
  S.environment.sun.elevationDeg = -5;
  assert.equal(sunFromScene(S).on, false, 'ufkun altı');
});

/** mm çizim, orijin (1000, 2000, 0): çizim noktasında nokta ışık */
function sceneWithLights(specs, unit = 'mm', origin = [1000, 2000, 0]) {
  const S = emptyScene(unit);
  S.origin = origin;
  S.lights = specs.map((L, i) => ({ id: L.id || `L${i + 1}`, name: L.id || `L${i + 1}`, type: L.type || 'point', color: [1, 1, 1], intensity: L.cd ?? 100, dim: L.dim ?? 1, translation: L.p ? toScenePoint(L.p, { unitM: S.unit.m, origin }) : [0, 0, 0], direction: L.dir ? zUpToYUp(L.dir) : [0, -1, 0], group: null, ref: null, ...(L.spot ? { spot: L.spot } : {}) }));
  return normalizeScene(S);
}

test('sahne ışığı → görüntüleyici koordinatı: konum, yön, şiddet ölçeği, kapalı ışık', () => {
  const S = sceneWithLights([
    { id: 'a', p: [1500, 2500, 2800], cd: 200 },
    { id: 'b', p: [0, 0, 3000], cd: 100, dim: 0 },
    { id: 'c', type: 'spot', p: [10, 20, 2500], dir: [0, 0, -1], cd: 400, spot: { innerConeAngle: 0.3, outerConeAngle: 0.6 } },
    { id: 'd', type: 'directional', dir: [0, 0, -1], cd: 5000 },
  ]);
  const v = lightsToView(effectiveLights(S), { unitM: S.unit.m, origin: S.origin });
  assert.deepEqual(v.map((L) => L.id), ['a', 'c', 'd'], 'dim = 0 atlanır');
  nearV(v[0].position, [1500, 2500, 2800], 1e-6);
  near(v[0].viewIntensity, 200 * 1e6, 1e-3, 'cd / s² (mm)');
  near(intensityScale(1), 1, 0); near(intensityScale(0.0254), 1 / 0.0254 ** 2, 1e-9);
  nearV(v[1].direction, [0, 0, -1], 1e-12);
  near(v[1].angle, 0.6, 1e-12); near(v[1].penumbra, 0.5, 1e-12);
  assert.equal(v[2].position, null); assert.equal(v[2].viewIntensity, 5000, 'lx birimden bağımsız');
  // ters kare tutarlılığı: three sahnesinde (mm) E = I_three / d_mm² = I / d_m²
  const d_mm = 2000; near(v[0].viewIntensity / d_mm ** 2, 200 / 2 ** 2, 1e-9);
});

test('ışık seçimi: en yakın N (kamera hedefine), eşitlikte şiddet ve sıra, yönlü ışık önce', () => {
  const S = sceneWithLights([
    { id: 'uzak', p: [10000, 0, 0], cd: 1000 },
    { id: 'yakin', p: [100, 0, 0] },
    { id: 'orta', p: [0, 2000, 0] },
    { id: 'esitA', p: [0, 0, 500], cd: 50 },
    { id: 'esitB', p: [0, 0, -500], cd: 80 },
    { id: 'esitC', p: [500, 0, 0], cd: 80 },
    { id: 'gunes-benzeri', type: 'directional', dir: [0, 1, -1], cd: 3000 },
  ], 'mm', [0, 0, 0]);
  const all = lightsToView(effectiveLights(S), { unitM: S.unit.m, origin: S.origin });
  const r = selectLights(all, [0, 0, 0], 4);
  assert.deepEqual(r.selected.map((L) => L.id), ['gunes-benzeri', 'yakin', 'esitB', 'esitC']);
  assert.equal(r.dropped, 3); assert.equal(r.total, 7);
  // kaba kuvvet denetimi: seçilenlerin en uzağı, dışarıda kalanların en yakınından uzak değildir
  for (const ref of [[0, 0, 0], [9000, 0, 0], [0, 1800, 0], [-300, 40, 200]]) for (const n of [0, 1, 2, 3, 5, 7, 20]) {
    const q = selectLights(all, ref, n);
    assert.equal(q.selected.length, Math.min(n, all.length, MAX_LIGHTS_LIMIT));
    const out = all.filter((L) => !q.selected.some((s) => s.id === L.id));
    const d = (L) => (L.position ? Math.hypot(L.position[0] - ref[0], L.position[1] - ref[1], L.position[2] - ref[2]) : 0);
    const maxIn = Math.max(-1, ...q.selected.map(d)), minOut = Math.min(Infinity, ...out.map(d));
    assert.ok(maxIn <= minOut, `ref ${ref} n ${n}`);
    for (let i = 1; i < q.selected.length; i++) assert.ok(q.selected[i - 1].dist <= q.selected[i].dist, 'uzaklık sırası');
  }
  assert.deepEqual(selectLights(all, [9000, 0, 0], 2).selected.map((L) => L.id), ['gunes-benzeri', 'uzak']);
  assert.equal(selectLights(all, [0, 0, 0], 99).selected.length, 7, 'sınır 16');
  assert.equal(selectLights([], [0, 0, 0], 8).selected.length, 0);
  // imza: aynı seçim aynı imza; şiddet değişince değişir
  const s1 = lightSignature(r.selected), s2 = lightSignature(selectLights(all, [0, 0, 0], 4).selected);
  assert.equal(s1, s2);
  const k = r.selected.map((L) => ({ ...L, viewIntensity: L.viewIntensity * 2 }));
  assert.notEqual(lightSignature(k), s1);
});

test('pozlama: stüdyo kipi, fotometrik otomatik / EV, aydınlık düzeyi', () => {
  const st = exposureFor({ lights: [], sun: { on: false } });
  assert.equal(st.mode, 'studio'); assert.equal(st.gain, 1);
  // 1000 cd, 2 m → 250 lx (ters kare); güneş 45° → E_n · sin 45°
  const L = [{ type: 'point', position: [0, 0, 2000], intensity: 1000 }];
  near(illuminanceAt(L, [0, 0, 0], { unitM: 0.001 }), 250, 1e-9);
  near(illuminanceAt([], [0, 0, 0], { sun: { on: true, lux: 100000, elevationDeg: 30 } }), 50000, 1e-6);
  near(illuminanceAt([{ type: 'directional', intensity: 300 }], [0, 0, 0]), 300, 0);
  const ex = exposureFor({ lights: L, target: [0, 0, 0], unitM: 0.001 });
  assert.equal(ex.mode, 'photometric');
  const avgL = (0.5 * 250) / Math.PI; // L̄ = ρ̄·E/π
  near(ex.ev100, Math.log2((avgL * 100) / 12.5), 1e-9, 'ISO 2720 K = 12,5');
  near(ex.gain, exposureScale(ex.ev100), 1e-15); near(ex.Lmax, maxLuminance(ex.ev100), 1e-9);
  const ev = exposureFor({ lights: L, camera: { exposure: { mode: 'ev', ev100: 7, compensation: 1 } } });
  near(ev.ev100, 6, 1e-12); near(ev.gain, 1 / (1.2 * 2 ** 6), 1e-12);
  // görüntü değeri: ρ·E·gain/π — ortalama (ρ 0,5) yüzeyde otomatik pozlama L̄/Lmax = K / (100 · 1,2) ≈ 0,104 (doğrusal)
  near((0.5 * 250 * ex.gain) / Math.PI, 12.5 / (100 * 1.2), 1e-12);
  assert.equal(backgroundLinear({ kind: 'color', color: [0.2, 0.3, 0.4], strength: 2 }, ex).map((v) => +v.toFixed(9)).join(), '0.4,0.6,0.8');
  assert.equal(backgroundLinear({ kind: 'none' }, ex), null);
  assert.equal(backgroundLinear({ kind: 'color', color: [1, 1, 1] }, st), null, 'stüdyoda görüntüleyici arka planı');
  assert.equal(backgroundLinear({ kind: 'sky', strength: 1 }, ex).length, 3);
});

/** Katmanlı küçük 3B sahne: iki kalınlıklı katı, bir blok eklemesi (içinde 0 katmanında 3DFACE) */
function matDoc() {
  const doc = new CadDocument();
  doc.layers.set('DUVAR', { name: 'DUVAR', color: '#ff0000' });
  doc.layers.set('ZEMIN', { name: 'ZEMIN', color: '#00ff00' });
  doc.layers.set('E-AYD', { name: 'E-AYD', color: '#0000ff' });
  doc.blocks.set('ARM', { name: 'ARM', basePoint: { x: 0, y: 0, z: 0 }, entities: [
    { type: '3DFACE', layer: '0', corner1: { x: 0, y: 0, z: 0 }, corner2: { x: 10, y: 0, z: 0 }, corner3: { x: 10, y: 10, z: 0 }, corner4: { x: 0, y: 10, z: 0 } },
  ] });
  const sq = (x, y, s) => [{ x, y }, { x: x + s, y }, { x: x + s, y: y + s }, { x, y: y + s }].map((p) => ({ ...p, bulge: 0 }));
  const ids = doc.addEntities('t', [
    { type: 'LWPOLYLINE', layer: 'DUVAR', flag: 1, vertices: sq(0, 0, 100), thickness: 50, elevation: 0 },
    { type: 'LWPOLYLINE', layer: 'ZEMIN', flag: 1, vertices: sq(200, 0, 100), thickness: 5, elevation: 0 },
    { type: 'INSERT', layer: 'E-AYD', name: 'ARM', insertionPoint: { x: 0, y: 300, z: 40 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 },
    { type: 'INSERT', layer: 'E-AYD', name: 'ARM', insertionPoint: { x: 50, y: 300, z: 40 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 },
  ]);
  const ents = ids.map((id) => doc.items.get(id).e);
  return { doc, ents };
}

test('malzeme anahtarları: collect3D üçgenleri malzemeye göre gruplanır (nesne > blok > katman; atanmamış → renk)', () => {
  const { doc, ents } = matDoc();
  const S = emptyState();
  const hex = (p) => doc.layers.get(p.layer)?.color || '#ffffff';
  const run = () => {
    const colorOf = makeKeyedColorOf(doc, (ent, ctx) => resolveMaterialId(ent, S, ctx), hex);
    const { faces } = collect3D(doc, colorOf);
    return new Map([...faces].map(([k, a]) => [k, a.length / 9]));
  };
  // atama yok: renk anahtarları (blok içi 0 katmanı eklemenin katmanının rengini alır — view3d ile aynı)
  let f = run();
  assert.deepEqual([...f.keys()].sort(), ['c:#0000ff', 'c:#00ff00', 'c:#ff0000']);
  assert.equal(f.get('c:#0000ff'), 4, 'iki ekleme × 2 üçgen');
  setLayerRule(S, 'DUV*', 'boya-beyaz');
  setLayerRule(S, 'E-*', 'pvc-gri');
  f = run();
  assert.equal(f.get('m:boya-beyaz'), 8); assert.equal(f.get('m:pvc-gri'), 4); assert.equal(f.get('c:#00ff00'), 8);
  // blok adı katman kuralını geçer; eklemenin uid'si blok adını geçer (blok içindeki nesne eklemenin bağlamını alır)
  assignBlock(S, 'ARM', 'aluminyum');
  f = run();
  assert.equal(f.get('m:aluminyum'), 4); assert.equal(f.has('m:pvc-gri'), false);
  assignObjects(S, [ents[3].uid], 'bakir-bara');
  f = run();
  assert.equal(f.get('m:aluminyum'), 2); assert.equal(f.get('m:bakir-bara'), 2);
  assignObjects(S, [ents[1].uid], 'beton-brut');
  f = run();
  assert.equal(f.get('m:beton-brut'), 8); assert.equal(f.has('c:#00ff00'), false);
  // tanımsız malzemeye başvuran atama alt düzeye düşer (resolveMaterialId kuralı)
  assert.deepEqual(decodeKey('m:boya-beyaz'), { kind: 'm', value: 'boya-beyaz' });
  assert.deepEqual(decodeKey('c:#abcdef'), { kind: 'c', value: '#abcdef' });
  // toplam üçgen sayısı view3d'nin renk gruplamasıyla aynı
  const plain = collect3D(doc, hex);
  assert.equal([...f.values()].reduce((a, b) => a + b, 0), plain.stats.faces);
});

test('malzeme parametreleri: vcmat → three, renk yüzeyi, fizik tabanlı gereksinim', () => {
  const S = emptyState();
  const get = (id) => getMaterial(S, id);
  const p = paramsForKey('m:bakir-bara', get);
  assert.deepEqual({ ...p, kind: undefined, id: undefined }, { ...toThreeParams(get('bakir-bara')), kind: undefined, id: undefined });
  assert.equal(p.kind, 'm');
  const c = paramsForKey('c:#ffffff', get);
  assert.equal(c.kind, 'c'); nearV(c.color, [1, 1, 1], 1e-12); assert.equal(c.metalness, 0);
  const missing = paramsForKey('m:yok-boyle', get);
  assert.equal(missing.kind, 'c'); nearV(missing.color, [0.5, 0.5, 0.5], 0);
  assert.equal(needsPhysical(paramsForKey('m:cam-seffaf', get)), true);
  assert.equal(needsPhysical(paramsForKey('m:boya-beyaz', get)), false);
});

/** view3d.js build() ile aynı biçimde kurulmuş, gerçek three nesneli sahte görüntüleyici */
function fakeViewer() {
  const scene = new THREE.Scene();
  const amb = new THREE.AmbientLight(0xffffff, 0.55), d = new THREE.DirectionalLight(0xffffff, 0.9);
  scene.add(amb, d);
  const bg = new THREE.Color(0xf4f6f8);
  scene.background = bg;
  const group = new THREE.Group(); scene.add(group);
  const meshes = [], edgeLines = [];
  for (const col of ['#ff0000', '#00ff00']) {
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0], 3));
    const mesh = new THREE.Mesh(g);
    mesh.userData = { col, lam: new THREE.MeshLambertMaterial({ color: col }), hid: new THREE.MeshBasicMaterial({ color: bg }) };
    mesh.material = mesh.userData.lam;
    group.add(mesh); meshes.push(mesh);
    const l = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: col })); l.userData.col = col;
    group.add(l); edgeLines.push(l);
  }
  return { scene, meshes, edgeLines, lights: [amb, d], bg };
}

test('stil kapatılınca orijinal Lambert malzemeler ve ışıklar geri gelir (bütün stillere dönüş)', () => {
  for (const back of ['wire', 'shaded', 'shadedEdges', 'hidden']) {
    const v = fakeViewer();
    const lams = v.meshes.map((m) => m.material);
    const saved = enterStyle(v, { edges: false });
    assert.ok(v.meshes.every((m) => !m.visible)); assert.ok(v.edgeLines.every((l) => !l.visible));
    assert.ok(v.lights.every((l) => !l.visible), 'görüntüleyicinin sabit ışıkları kapalı');
    assert.ok(v.meshes.every((m, i) => m.material === lams[i]), 'girişte malzemeye dokunulmaz');
    // gerçekçi grup (PBR) sahnede; sonra çıkış
    const faces = new Map([['c:#ff0000', [0, 0, 0, 1, 0, 0, 0, 1, 0]], ['m:boya-beyaz', [0, 0, 1, 1, 0, 1, 0, 1, 1]]]);
    const grp = buildRealisticGroup(THREE, faces, (id) => getMaterial(emptyState(), id));
    v.scene.add(grp);
    exitStyle(v, saved, back);
    disposeGroup(grp);
    assert.equal(v.scene.children.includes(grp), false);
    v.meshes.forEach((m, i) => {
      assert.equal(m.material, back === 'hidden' ? m.userData.hid : lams[i], back);
      if (back !== 'hidden') assert.ok(m.material.isMeshLambertMaterial);
      assert.equal(m.visible, back !== 'wire');
    });
    assert.ok(v.edgeLines.every((l) => l.visible === (back !== 'shaded')));
    assert.ok(v.lights.every((l) => l.visible), 'ışıklar geri');
  }
  // kenar seçeneği açıkken kenarlar görünür kalır
  const v = fakeViewer();
  enterStyle(v, { edges: true });
  assert.ok(v.edgeLines.every((l) => l.visible));
});

test('renderer / sahne durumu saklanır ve geri yüklenir', () => {
  const v = fakeViewer();
  const gl = { toneMapping: THREE.NoToneMapping, toneMappingExposure: 1, shadowMap: { enabled: false } };
  const s = captureRenderState(gl, v.scene);
  gl.toneMapping = THREE.NeutralToneMapping; gl.toneMappingExposure = 0.2; gl.shadowMap.enabled = true;
  v.scene.environment = new THREE.Texture(); v.scene.environmentIntensity = 0.03; v.scene.background = new THREE.Color(0, 0, 1);
  restoreRenderState(gl, v.scene, s);
  assert.equal(gl.toneMapping, THREE.NoToneMapping); assert.equal(gl.toneMappingExposure, 1); assert.equal(gl.shadowMap.enabled, false);
  assert.equal(v.scene.environment, null); assert.equal(v.scene.background, v.bg); assert.equal(v.scene.environmentIntensity, 1);
});

test('three donanımı: PBR grup ve ışık grubu (konum, şiddet × kazanç, spot konisi, güneş gölgesi)', () => {
  const st = emptyState();
  const faces = new Map([['m:cam-seffaf', [0, 0, 0, 1, 0, 0, 0, 1, 0]], ['m:bakir-bara', [0, 0, 0, 1, 0, 0, 0, 1, 0]], ['c:#808080', [0, 0, 0, 1, 0, 0, 0, 1, 0]], ['c:#000000', []]]);
  const g = buildRealisticGroup(THREE, faces, (id) => getMaterial(st, id), { shadows: true });
  assert.equal(g.children.length, 3, 'boş dizi atlanır');
  const byKey = Object.fromEntries(g.children.map((m) => [m.userData.key, m]));
  assert.ok(byKey['m:cam-seffaf'].material.isMeshPhysicalMaterial);
  assert.ok(byKey['m:bakir-bara'].material.isMeshStandardMaterial && !byKey['m:bakir-bara'].material.isMeshPhysicalMaterial);
  near(byKey['m:bakir-bara'].material.metalness, getMaterial(st, 'bakir-bara').metallic, 1e-12);
  const cu = getMaterial(st, 'bakir-bara').baseColor, mc = byKey['m:bakir-bara'].material.color;
  nearV([mc.r, mc.g, mc.b], cu, 1e-6, 'doğrusal renk');
  assert.ok(byKey['c:#808080'].castShadow && byKey['c:#808080'].receiveShadow);
  assert.ok(byKey['c:#808080'].geometry.getAttribute('normal'), 'normaller hesaplandı');
  disposeGroup(g);

  const S = sceneWithLights([
    { id: 'p', p: [100, 200, 3000], cd: 500 },
    { id: 's', type: 'spot', p: [0, 0, 2500], dir: [0, 0, -1], cd: 800, spot: { innerConeAngle: 0.2, outerConeAngle: 0.5 } },
  ], 'mm', [0, 0, 0]);
  const sel = selectLights(lightsToView(effectiveLights(S), { unitM: 0.001, origin: [0, 0, 0] }), [0, 0, 0], 8).selected;
  const box = { min: { x: 0, y: 0, z: 0 }, max: { x: 1000, y: 1000, z: 3000 } };
  const sun = { on: true, dir: sunDirection(180, 45), lux: SUN_NORMAL_LUX };
  const LG = buildLightGroup(THREE, sel, { sun, box, gain: 0.01 });
  const pts = LG.children.filter((o) => o.isPointLight), sps = LG.children.filter((o) => o.isSpotLight), dirs = LG.children.filter((o) => o.isDirectionalLight);
  assert.equal(pts.length, 1); assert.equal(sps.length, 1); assert.equal(dirs.length, 1);
  near(pts[0].intensity, 500 * 1e6 * 0.01, 1e-3); assert.equal(pts[0].decay, 2);
  nearV(pts[0].position.toArray(), [100, 200, 3000], 1e-6);
  near(sps[0].angle, 0.5, 1e-12); near(sps[0].penumbra, 0.6, 1e-12);
  nearV(sps[0].target.position.clone().sub(sps[0].position).normalize().toArray(), [0, 0, -1], 1e-12);
  near(dirs[0].intensity, SUN_NORMAL_LUX * 0.01, 1e-9);
  assert.equal(dirs[0].castShadow, true);
  // güneş ışığı hedefe doğru parlar: konum − hedef = güneş yönü
  nearV(dirs[0].position.clone().sub(dirs[0].target.position).normalize().toArray(), sunDirection(180, 45), 1e-9);
  const studio = buildLightGroup(THREE, [], { studio: true, box });
  assert.equal(studio.children.filter((o) => o.isDirectionalLight).length, 1);
  assert.equal(buildLightGroup(THREE, [], {}).children.length, 0);
});

test('eklenti: kayıtlı; stil gerçekçi değilken görüntüleyicinin özgün render yöntemi aynen çağrılır', async () => {
  const n0 = registry.view3dAddons.length;
  const mod = await import('../src/ext/realistic.js');
  assert.ok(registry.view3dAddons.length > n0 || registry.view3dAddons.length >= 1);
  assert.equal(typeof mod.commitSun, 'function');
  assert.deepEqual(mod.realisticOptions(), { ...DEFAULT_OPTIONS });
  let calls = 0;
  class FakeViewer { render() { calls++; } }
  const v = new FakeViewer();
  v.style = 'shadedEdges';
  const factory = registry.view3dAddons[registry.view3dAddons.length - 1];
  const api = factory(v);
  assert.ok(api && typeof api.dispose === 'function');
  assert.notEqual(v.render, FakeViewer.prototype.render, 'örnek düzeyinde sarıldı');
  v.render();
  assert.equal(calls, 1);
  assert.equal(api.active, false);
  api.dispose();
});

test('güneş ayarı render sahnesine tek geri alma adımı olarak yazılır', async () => {
  const { commitSun } = await import('../src/ext/realistic.js');
  const { sceneOf } = await import('../src/ext/renderscene.js');
  const doc = new CadDocument();
  const S = sceneOf(doc);
  const before = structuredClone(S.environment.sun);
  const n0 = doc.undoStack?.length ?? 0;
  assert.equal(commitSun(doc, { on: true, azimuthDeg: 370, elevationDeg: 30 }), true);
  assert.deepEqual(S.environment.sun, { on: true, azimuthDeg: 10, elevationDeg: 30 });
  assert.equal(commitSun(doc, { on: true, azimuthDeg: 10, elevationDeg: 30 }), false, 'değişiklik yok');
  assert.equal(commitSun(doc, { on: true, azimuthDeg: NaN, elevationDeg: 30 }), false);
  if (doc.undoStack) assert.equal(doc.undoStack.length, n0 + 1);
  doc.undo?.();
  assert.deepEqual(S.environment.sun, before);
});
