// "Gerçekçi" raster görsel stili (WebGL) için kurulum mantığı. Belge: docs/features/realistic.md
//
// İki bölüm vardır:
//   1) Saf işlevler (DOM'suz, three.js'siz): ışık seçimi (en yakın N), sahne ışığı → görüntüleyici koordinatı, güneş yönü,
//      pozlama, malzeme anahtarları, stil giriş / çıkış durumu. Doğrudan `node --test` ile sınanır (tests/realistic.test.js).
//   2) createRig(THREE, jsm, viewer): three.js nesnelerini kuran "donanım". three ve examples/jsm modülleri DIŞARIDAN verilir
//      (bu dosya three'yi içe aktarmaz); böylece saf bölüm testte three'siz yüklenir. WebGL bağlamı gerektiren kısım
//      (EffectComposer + GTAOPass + OutputPass) yalnız tarayıcıda çalışır.
//
// Koordinatlar: 3B görüntüleyici (src/view3d.js) çizim biriminde ve Z yukarı çalışır. Render sahnesi (vcrender/1,
// src/render/scene.js) metre ve Y yukarıdır; dönüşüm src/render/camera.js fromScenePoint / yUpToZUp ile yapılır.
//
// Işık birimleri (three.js r155+ fiziksel ışık birimleri; useLegacyLights kaldırıldı):
//   nokta / spot: candela, yönlü: lüks. three uzaklığı sahne biriminde ölçer ve ters kare yasasıyla zayıflatır (decay = 2):
//   E = I / d². Sahne birimi metre değilse (ör. mm) d_birim = d_m / s olduğundan, aynı aydınlık düzeyi için şiddet
//   I_three = I / s² ile ölçeklenir (s = çizim biriminin metre karşılığı). Yönlü ışık (lx) uzaklıktan bağımsızdır.
//   three'nin Lambert BRDF'i ρ/π olduğundan çıktı ışıklılığı L = ρ·E/π (cd/m²) olur; pozlama çarpanı
//   (src/render/camera.js exposureScale, ISO 12232 / ISO 2720) bunu [0, 1] görüntü değerine çevirir. Çarpan ışık şiddetlerine
//   uygulanır (exposureFor gain); renderer pozlaması 1 kalır, ton eşleme Khronos PBR Neutral'dır (taban renkleri korur).
// Not: bu stil görselleştirmedir; fotometrik hesap değildir (aydınlık düzeyi için src/photometry.js, src/light/*).
import { fromScenePoint, yUpToZUp, resolveExposure, maxLuminance } from './camera.js';
import { toThreeParams, hexToLinear, luminanceY } from './materials.js';

/** Görsel stil anahtarı (src/model3d.js VISUAL_STYLES) */
export const STYLE_KEY = 'realistic';
/** WebGL ileri (forward) gölgelendiricide makul ışık sınırı: her ışık her piksel gölgelendiricisine eklenir */
export const MAX_LIGHTS_LIMIT = 16;
/** Varsayılan seçenekler (kullanıcı başına, tarayıcıda saklanır) */
export const DEFAULT_OPTIONS = Object.freeze({ maxLights: 8, ao: true, shadows: true, edges: false, envStrength: 1, northDeg: 90 });
/**
 * Güneşin dik (normal) aydınlık düzeyi, açık gök [lx]. Yalnız görselleştirme için yaklaşık değerdir (**doğrulanmalı**;
 * açık gökte doğrudan normal güneş aydınlığı tipik olarak 10⁵ lx mertebesindedir). Gün ışığı hesabı src/daylight/*'tadır.
 */
export const SUN_NORMAL_LUX = 100000;
/** Stüdyo kipi (sahnede ışık ve güneş yoksa): ana yönlü ışığın göreli şiddeti ve yönü (Viewer3D'nin varsayılan ışığıyla aynı yön) */
export const STUDIO = Object.freeze({ keyIntensity: 1.2, keyDir: [1, -1.4, 2], envIntensity: 0.8 });
/** Fotometrik kipte ortam (IBL) dolgusunun pozlama doygunluk ışıklılığına oranı (görsel; çok kutulu odada köşeler kapkara kalmasın) */
export const PHOTO_FILL = 0.03;

const num = (v, d) => (Number.isFinite(+v) ? +v : d);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const D2R = Math.PI / 180;

/** Seçenekleri sınırlar içine alır */
export function normalizeOptions(o = {}) {
  const d = DEFAULT_OPTIONS;
  const src = o && typeof o === 'object' ? o : {};
  return {
    maxLights: clamp(Math.round(num(src.maxLights, d.maxLights)), 0, MAX_LIGHTS_LIMIT),
    ao: src.ao === undefined ? d.ao : !!src.ao,
    shadows: src.shadows === undefined ? d.shadows : !!src.shadows,
    edges: src.edges === undefined ? d.edges : !!src.edges,
    envStrength: clamp(num(src.envStrength, d.envStrength), 0, 10),
    northDeg: ((num(src.northDeg, d.northDeg) % 360) + 360) % 360,
  };
}

// ------------------------------------------------------------------ güneş

/**
 * Güneşe doğru birim vektör, çizim koordinatlarında (Z yukarı).
 * azimuthDeg: kuzeyden saat yönünde (K = 0°, D = 90°; src/pv/sun.js kuralı), elevationDeg: ufuktan yukarı.
 * northDeg: kuzeyin çizimdeki açısı, +X ekseninden saat yönünün tersine (çizimde kuzey yukarıysa 90°; src/pv/layout.js
 * arrayFrame ile aynı kural). northDeg = 90 iken sonuç src/pv/sun.js sunVector(elevation, azimuth) ile birebir aynıdır
 * (x = doğu, y = kuzey, z = yukarı).
 */
export function sunDirection(azimuthDeg, elevationDeg, northDeg = 90) {
  const e = num(elevationDeg, 45) * D2R, a = num(azimuthDeg, 180) * D2R, n = num(northDeg, 90) * D2R;
  const east = Math.cos(e) * Math.sin(a), north = Math.cos(e) * Math.cos(a), up = Math.sin(e);
  // kuzey birim vektörü N = (cos n, sin n), doğu E = N'nin saat yönünde 90° döndürülmüşü = (sin n, −cos n)
  const N = [Math.cos(n), Math.sin(n)], E = [Math.sin(n), -Math.cos(n)];
  const v = [east * E[0] + north * N[0], east * E[1] + north * N[1], up];
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return v.map((c) => (Math.abs(c / l) < 1e-15 ? 0 : c / l));
}

/** Render sahnesinin güneşi: {on, dir, azimuthDeg, elevationDeg, lux} — kapalıysa ya da ufkun altındaysa on = false */
export function sunFromScene(S, { northDeg = 90 } = {}) {
  const sun = S?.environment?.sun || {};
  const az = num(sun.azimuthDeg, 180), el = num(sun.elevationDeg, 45);
  const on = !!sun.on && el > 0;
  return { on, azimuthDeg: az, elevationDeg: el, dir: sunDirection(az, el, northDeg), lux: on ? SUN_NORMAL_LUX : 0 };
}

// ------------------------------------------------------------------ ışıklar

/** Şiddet ölçeği: candela (metre için) → three sahne birimi (ters kare yasası, E = I/d²) */
export const intensityScale = (unitM) => (unitM > 0 ? 1 / (unitM * unitM) : 1);

/**
 * vcrender/1 etkin ışıklarını (src/render/scene.js effectiveLights; {effective, on, …}) görüntüleyici koordinatına çevirir.
 * @returns {{id, name, type, color, intensity (cd ya da lx; karartma ve sahne düzeyi dahil), viewIntensity (three girdisi),
 *            position: [x,y,z] | null (çizim birimi), direction: [x,y,z] (Z yukarı, birim), distance (three, 0 = sonsuz),
 *            angle?, penumbra?, index}[]}  — kapalı (on = false) ışıklar atlanır
 */
export function lightsToView(lights, { unitM = 0.001, origin = [0, 0, 0] } = {}) {
  const out = [];
  const k = intensityScale(unitM);
  (lights || []).forEach((L, index) => {
    if (!L || !['point', 'spot', 'directional'].includes(L.type)) return;
    const I = num(L.effective ?? L.intensity, 0);
    if (L.on === false || !(I > 0)) return;
    const d0 = Array.isArray(L.direction) && L.direction.length >= 3 ? yUpToZUp(L.direction.map(Number)) : [0, 0, -1];
    const dl = Math.hypot(d0[0], d0[1], d0[2]);
    const direction = dl > 0 ? d0.map((c) => c / dl) : [0, 0, -1];
    const color = Array.isArray(L.color) && L.color.length >= 3 ? L.color.slice(0, 3).map((c) => clamp(num(c, 1), 0, 1e3)) : [1, 1, 1];
    const rec = { id: L.id, name: L.name || L.id, type: L.type, color, intensity: I, direction, index };
    if (L.type === 'directional') {
      rec.position = null; rec.viewIntensity = I; rec.distance = 0;
    } else {
      const tr = Array.isArray(L.translation) && L.translation.length >= 3 ? L.translation.map(Number) : [0, 0, 0];
      rec.position = fromScenePoint(tr, { unitM, origin });
      rec.viewIntensity = I * k;
      rec.distance = L.range > 0 ? L.range / unitM : 0;
      if (L.type === 'spot') {
        const outer = clamp(num(L.spot?.outerConeAngle, Math.PI / 4), 1e-4, Math.PI / 2);
        const inner = clamp(num(L.spot?.innerConeAngle, 0), 0, outer);
        rec.angle = outer; rec.penumbra = clamp(1 - inner / outer, 0, 1);
      }
    }
    out.push(rec);
  });
  return out;
}

/**
 * En yakın N ışığı seçer (WebGL ileri gölgelendiricide ışık sayısı sınırlıdır). Yönlü ışıkların konumu yoktur, uzaklıkları 0
 * sayılır (her zaman önce gelir). Eşit uzaklıkta etkin şiddeti büyük olan, o da eşitse sahnedeki sırası önce olan seçilir.
 * @param {object[]} lights lightsToView çıktısı  @param {number[]} ref başvuru noktası (çizim birimi; kamera hedefi)
 * @returns {{selected: object[], dropped: number, total: number}}  selected başvuruya uzaklık sırasındadır (+ dist alanı)
 */
export function selectLights(lights, ref, n = DEFAULT_OPTIONS.maxLights) {
  const R = Array.isArray(ref) && ref.length >= 3 ? ref.map((v) => num(v, 0)) : [0, 0, 0];
  const lim = clamp(Math.round(num(n, DEFAULT_OPTIONS.maxLights)), 0, MAX_LIGHTS_LIMIT);
  const all = (lights || []).map((L) => ({ ...L, dist: L.position ? Math.hypot(L.position[0] - R[0], L.position[1] - R[1], L.position[2] - R[2]) : 0 }));
  all.sort((a, b) => a.dist - b.dist || b.intensity - a.intensity || a.index - b.index);
  const selected = all.slice(0, lim);
  return { selected, dropped: all.length - selected.length, total: all.length };
}

/** Seçimin kimlik imzası (three ışıkları yalnız değişince yeniden kurulur) */
export function lightSignature(selected) {
  return (selected || []).map((L) => [L.id, L.type, L.viewIntensity.toPrecision(6), ...(L.position || []).map((v) => v.toPrecision(9)), ...L.direction.map((v) => v.toFixed(6)), ...L.color.map((v) => v.toFixed(4)), L.angle ?? '', L.penumbra ?? '', L.distance].join(',')).join(';');
}

/**
 * Bir noktadaki yaklaşık aydınlık düzeyi [lx] (otomatik pozlama için): nokta / spot ışıklarda E = I/d² (yatay yüzey varsayılmaz,
 * ışığa dik yüzey), yönlü ışıkta E = lx, güneşte E = E_n · sin(yükseklik). Spot konisi ve gölge ihmal edilir.
 */
export function illuminanceAt(lights, p, { unitM = 0.001, sun = null } = {}) {
  let E = 0;
  for (const L of lights || []) {
    if (L.type === 'directional' || !L.position) { E += L.intensity; continue; }
    const d = Math.hypot(L.position[0] - p[0], L.position[1] - p[1], L.position[2] - p[2]) * unitM;
    E += L.intensity / Math.max(d * d, 0.01); // 10 cm'den yakın ışık tek noktada sonsuza gitmesin
  }
  if (sun?.on) E += sun.lux * Math.sin(sun.elevationDeg * D2R);
  return E;
}

/**
 * Görüntü kipi ve pozlama.
 *  - 'photometric': sahnede yanan ışık ya da ufkun üstünde güneş var. Pozlama etkin kameradan (src/render/camera.js
 *    resolveExposure): otomatik kipte ortalama ışıklılık L̄ = ρ̄·E/π (ρ̄ = 0,5 varsayımı; E kamera hedefinde) alınır.
 *  - 'studio': ışık ve güneş yok. Ortam (IBL) ve sabit ana ışık, kazanç 1 (görsel önizleme).
 * Pozlama çarpanı (1 / L_max) renderer'ın toneMappingExposure'una DEĞİL ışık şiddetlerine uygulanır (gain): görüntü değeri
 * yine ρ·E·gain/π olur, ama ışıksız çizgiler, kesit düzlemi ve ölçü işaretleri pozlamadan etkilenmez (kararmaz).
 * @returns {{mode, ev100, gain (ışık şiddeti çarpanı), envIntensity, Lmax, E (hedefte yaklaşık lx)}}
 */
export function exposureFor({ lights = [], sun = null, camera = null, target = [0, 0, 0], unitM = 0.001, envStrength = 1 } = {}) {
  const photometric = (lights && lights.length > 0) || !!sun?.on;
  if (!photometric) return { mode: 'studio', ev100: null, gain: 1, envIntensity: STUDIO.envIntensity * envStrength, Lmax: null, E: null };
  const E = illuminanceAt(lights, target, { unitM, sun });
  const avgL = (0.5 * E) / Math.PI;
  const r = resolveExposure(camera?.exposure || { mode: 'auto' }, { avgLuminance: avgL });
  return { mode: 'photometric', ev100: r.ev100, gain: r.scale, envIntensity: PHOTO_FILL * envStrength, Lmax: maxLuminance(r.ev100), E };
}

/**
 * Arka plan rengi (doğrusal): 'color' → ortam rengi × güç, 'sky' → sabit gök mavisi × güç; 'none' ya da stüdyo kipinde null
 * (görüntüleyicinin kendi arka planı kalır). Kazanç ışıklara uygulandığından arka plan pozlamadan bağımsızdır.
 */
export function backgroundLinear(env, ex) {
  if (!env || env.kind === 'none' || ex?.mode !== 'photometric') return null;
  const base = env.kind === 'sky' ? [0.32, 0.52, 0.85] : Array.isArray(env.color) ? env.color.slice(0, 3).map((c) => clamp(num(c, 0), 0, 1)) : null;
  if (!base) return null;
  const s = clamp(num(env.strength, 1), 0, 100);
  return base.map((c) => Math.min(1, c * s));
}

// ------------------------------------------------------------------ malzemeler

/**
 * collect3D (src/view3d.js) için renk işlevi: üçgenleri renk yerine MALZEME ANAHTARINA göre gruplar.
 * Anahtar 'm:<id>' (atanmış malzeme) ya da 'c:<#rrggbb>' (atama yoksa nesnenin görüntü rengi; her şey griye dönmesin).
 * Blok içindeki nesneler en dıştaki eklemenin bağlamını alır ({block, insertUid, insertLayer}; src/render/materials.js
 * resolveMaterialId). collect3D üst düzey nesneleri doc.order sırasıyla gezer ve her üst düzey nesne için renk işlevini önce
 * o nesneyle çağırır; işlev bu sırayla bağlamı izler.
 * @param {object} doc CadDocument  @param {(ent, ctx) => {id, source}} resolve malzeme çözücü
 * @param {(p) => string} displayHex nesnenin görüntü rengi (#rrggbb)
 */
export function makeKeyedColorOf(doc, resolve, displayHex) {
  const top = new Map();
  for (const id of doc?.order || []) { const it = doc.items?.get(id); if (it?.e) top.set(it.e, it.e); }
  let ctx = null; // en dıştaki eklemenin bağlamı
  return (p) => {
    const e = p?.e || null;
    if (e && top.has(e)) ctx = e.type === 'INSERT' ? { block: e.name, insertUid: e.uid ?? null, insertLayer: e.layer ?? null, top: e } : { top: e };
    const isTop = e && ctx?.top === e;
    const ent = e || { layer: p?.layer };
    const c = isTop || !ctx?.block ? {} : { block: ctx.block, insertUid: ctx.insertUid, insertLayer: ctx.insertLayer };
    if (!isTop && ctx && !ctx.block && !e) c.insertUid = ctx.top?.uid ?? null; // tesselasyon ilkelleri: üst nesnenin uid'si
    let r;
    try { r = resolve(ent, c); } catch { r = null; }
    if (r && r.source !== 'fallback' && r.id) return 'm:' + r.id;
    return 'c:' + String(displayHex(p) || '#bfbfbf').toLowerCase();
  };
}

/** Anahtarı çözer: {kind: 'm' | 'c', value} */
export function decodeKey(key) {
  const s = String(key || '');
  return s.startsWith('m:') ? { kind: 'm', value: s.slice(2) } : { kind: 'c', value: s.startsWith('c:') ? s.slice(2) : s };
}

/** Atanmamış (renkten) yüzeylerin varsayılan PBR değerleri: mat boya benzeri dielektrik */
export const COLOR_SURFACE = Object.freeze({ roughness: 0.7, metalness: 0 });

/**
 * Anahtar için three.js malzeme parametreleri (renkler doğrusal [r, g, b]; tüketici setRGB ile verir).
 * getMat(id) → vcmat/1 malzemesi ya da null. Malzeme bulunamazsa renk anahtarı gibi davranılır (gri).
 */
export function paramsForKey(key, getMat) {
  const k = decodeKey(key);
  if (k.kind === 'm') {
    const m = getMat?.(k.value);
    if (m) return { kind: 'm', id: k.value, ...toThreeParams(m) };
  }
  const lin = (k.kind === 'c' && hexToLinear(k.value)) || [0.5, 0.5, 0.5];
  return { kind: 'c', id: null, name: k.value, color: lin, opacity: 1, transparent: false, metalness: COLOR_SURFACE.metalness, roughness: COLOR_SURFACE.roughness, ior: 1.5, transmission: 0, clearcoat: 0, clearcoatRoughness: 0, emissive: [0, 0, 0], emissiveIntensity: 0 };
}

/** Fizik tabanlı malzeme gerekir mi (MeshPhysicalMaterial; aksi halde daha ucuz MeshStandardMaterial) */
export const needsPhysical = (p) => p.transmission > 0 || p.clearcoat > 0 || Math.abs((p.ior ?? 1.5) - 1.5) > 1e-9;

/** Parametrelerin ρ'su (ekranda bilgi için): Y(color)·(1 − metalness)·(1 − transmission) */
export const paramsRho = (p) => luminanceY(p.color) * (1 - p.metalness) * (1 - (p.transmission || 0));

// ------------------------------------------------------------------ stil giriş / çıkış (ördek tipleme)

/**
 * Gerçekçi stile girer: görüntüleyicinin Lambert yüzeyleri gizlenir (gerçekçi grup onların yerine çizilir), kenar çizgileri
 * seçeneğe göre gizlenir ya da koyu ince çizgi kalır, görüntüleyicinin sabit ışıkları kapatılır. Önceki görünürlükler saklanır.
 * Yüzey malzemelerine DOKUNULMAZ (mesh.material Lambert olarak kalır), bu yüzden çıkışta orijinal malzeme kesin geri gelir.
 * @param {{meshes, edgeLines, scene}} v  @returns {object} saklanan durum
 */
export function enterStyle(v, { edges = false, ownLights = new Set() } = {}) {
  const saved = { meshes: [], edges: [], lights: [] };
  for (const m of v.meshes || []) { saved.meshes.push([m, m.visible, m.material]); m.visible = false; }
  for (const l of v.edgeLines || []) { saved.edges.push([l, l.visible]); l.visible = !!edges; }
  for (const o of v.scene?.children || []) if (o?.isLight && !ownLights.has(o)) { saved.lights.push([o, o.visible]); o.visible = false; }
  return saved;
}

/**
 * Gerçekçi stilden çıkar. Yeni stil (wire | shaded | shadedEdges | hidden) için yüzeyler ve kenarlar Viewer3D.setStyle ile
 * aynı kurala göre ayarlanır; yüzeylerin malzemesi orijinal Lambert (hidden stilinde arka plan rengi) malzemesine döner.
 * Görüntüleyicinin ışıkları önceki görünürlüğüne döner.
 */
export function exitStyle(v, saved, style = 'shadedEdges') {
  for (const m of v.meshes || []) {
    m.visible = style !== 'wire';
    m.material = style === 'hidden' ? (m.userData?.hid || m.material) : (m.userData?.lam || m.material);
  }
  for (const l of v.edgeLines || []) l.visible = style !== 'shaded';
  for (const [o, vis] of saved?.lights || []) o.visible = vis;
}

/** Renderer / sahne durumunu saklar (gerçekçi stil tone mapping, pozlama, gölge, ortam ve arka planı değiştirir) */
export function captureRenderState(gl, scene) {
  return {
    toneMapping: gl?.toneMapping, toneMappingExposure: gl?.toneMappingExposure, shadow: gl?.shadowMap?.enabled,
    environment: scene?.environment ?? null, environmentIntensity: scene?.environmentIntensity, background: scene?.background ?? null,
  };
}
/** Saklanan durumu geri yükler */
export function restoreRenderState(gl, scene, s) {
  if (!s) return;
  if (gl) {
    gl.toneMapping = s.toneMapping; gl.toneMappingExposure = s.toneMappingExposure;
    if (gl.shadowMap) gl.shadowMap.enabled = !!s.shadow;
  }
  if (scene) {
    scene.environment = s.environment;
    if (s.environmentIntensity !== undefined) scene.environmentIntensity = s.environmentIntensity;
    scene.background = s.background;
  }
}

// ------------------------------------------------------------------ three.js donanımı (THREE dışarıdan verilir)

/**
 * Malzeme anahtarlı yüz verisinden (collect3D faces: anahtar → [x,y,z,…]) gerçekçi ağ grubu kurar.
 * @returns {THREE.Group} userData.materials: anahtar → malzeme
 */
export function buildRealisticGroup(THREE, faces, getMat, { shadows = true } = {}) {
  const group = new THREE.Group();
  group.name = 'voltcad-realistic';
  group.userData.materials = new Map();
  for (const [key, arr] of faces) {
    if (!arr?.length) continue;
    const p = paramsForKey(key, getMat);
    const Ctor = needsPhysical(p) ? THREE.MeshPhysicalMaterial : THREE.MeshStandardMaterial;
    const mat = new Ctor({ side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1, metalness: p.metalness, roughness: p.roughness, transparent: p.transparent, opacity: p.opacity });
    mat.color.setRGB(p.color[0], p.color[1], p.color[2], THREE.LinearSRGBColorSpace);
    if (p.emissiveIntensity > 0) { mat.emissive.setRGB(p.emissive[0], p.emissive[1], p.emissive[2], THREE.LinearSRGBColorSpace); mat.emissiveIntensity = p.emissiveIntensity; }
    if (Ctor === THREE.MeshPhysicalMaterial) Object.assign(mat, { ior: p.ior, transmission: p.transmission, clearcoat: p.clearcoat, clearcoatRoughness: p.clearcoatRoughness });
    mat.name = p.name || key;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3));
    g.computeVertexNormals();
    const mesh = new THREE.Mesh(g, mat);
    mesh.castShadow = !!shadows; mesh.receiveShadow = !!shadows;
    mesh.userData.key = key;
    group.add(mesh);
    group.userData.materials.set(key, mat);
  }
  return group;
}

/** Grubun GPU kaynaklarını bırakır */
export function disposeGroup(group) {
  if (!group) return;
  group.traverse?.((o) => { o.geometry?.dispose?.(); if (o.material) for (const m of [].concat(o.material)) m.dispose?.(); });
  group.removeFromParent?.();
}

/**
 * Seçilen ışıklardan three ışık grubu kurar. sun: sunFromScene; studio: stüdyo ana ışığı; box: {min, max} (gölge kamerası).
 */
export function buildLightGroup(THREE, selected, { sun = null, studio = false, box = null, shadows = true, gain = 1 } = {}) {
  const g = new THREE.Group();
  g.name = 'voltcad-realistic-lights';
  const c = box ? [(box.min.x + box.max.x) / 2, (box.min.y + box.max.y) / 2, (box.min.z + box.max.z) / 2] : [0, 0, 0];
  const R = box ? Math.max(1e-6, Math.hypot(box.max.x - box.min.x, box.max.y - box.min.y, box.max.z - box.min.z) / 2) : 100;
  const color = (L) => new THREE.Color().setRGB(L.color[0], L.color[1], L.color[2], THREE.LinearSRGBColorSpace);
  const dirLight = (dir, intensity, col, cast) => {
    const d = new THREE.DirectionalLight(col, intensity);
    d.position.set(c[0] + dir[0] * R * 2, c[1] + dir[1] * R * 2, c[2] + dir[2] * R * 2);
    d.target.position.set(c[0], c[1], c[2]);
    if (cast && shadows) {
      d.castShadow = true;
      const s = d.shadow.camera;
      s.left = -R; s.right = R; s.top = R; s.bottom = -R; s.near = R * 0.01; s.far = R * 4;
      d.shadow.mapSize.set(2048, 2048);
      d.shadow.bias = -0.0005; d.shadow.normalBias = R * 0.002;
    }
    g.add(d, d.target);
    return d;
  };
  for (const L of selected || []) {
    if (L.type === 'directional') {
      // vcrender yönü ışığın gittiği yön; three yönlü ışığı konumdan hedefe parlar → konum = merkez − yön
      dirLight(L.direction.map((v) => -v), L.viewIntensity * gain, color(L), false);
    } else if (L.type === 'spot') {
      const s = new THREE.SpotLight(color(L), L.viewIntensity * gain, L.distance, L.angle, L.penumbra, 2);
      s.position.set(...L.position);
      s.target.position.set(L.position[0] + L.direction[0], L.position[1] + L.direction[1], L.position[2] + L.direction[2]);
      g.add(s, s.target);
    } else {
      const p = new THREE.PointLight(color(L), L.viewIntensity * gain, L.distance, 2);
      p.position.set(...L.position);
      g.add(p);
    }
  }
  if (sun?.on) dirLight(sun.dir, sun.lux * gain, new THREE.Color(1, 1, 1), true);
  else if (studio) { const k = STUDIO.keyDir, l = Math.hypot(...k); dirLight(k.map((v) => v / l), STUDIO.keyIntensity, new THREE.Color(1, 1, 1), true); }
  return g;
}
