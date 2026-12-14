// Render kamerası (saf, DOM'suz, three.js'siz): 3B görüntüleyici (src/view3d.js) durumu ↔ vcrender/1 kamerası.
// Belge: docs/features/renderscene.md
//
// Kamera modeli glTF 2.0 kamerasıdır (Khronos glTF 2.0 Specification §3.10 "Cameras"; ISO/IEC 12113:2022 aynı metindir):
//   - Kamera yerel −Z yönüne bakar, yerel +Y yukarıdır, +X sağdır.
//   - perspective: {yfov (radyan), aspectRatio?, znear, zfar?};  orthographic: {xmag, ymag (yarı genişlik / yükseklik), znear, zfar}.
//   - Konum ve yön düğüm dönüşümüyle verilir: translation [x, y, z] (metre) + rotation birim dördey [x, y, z, w].
// glTF hedef noktası taşımaz; yörünge merkezi için targetDistance (metre) ayrıca saklanır.
//
// Eksen ve birim: VoltCAD Z yukarıdır, glTF Y yukarıdır. Dönüşüm src/export3d.js ile aynıdır:
//   p_gltf = ((x − ox)·s, (z − oz)·s, −(y − oy)·s)     s = çizim biriminin metre karşılığı, o = sahne orijini (çizim birimi)
//
// Pozlama (EV) ISO 12232:2019 ve ISO 2720:1974 kavramlarıyla:
//   EV100 = log2(N² / t) − log2(S / 100)                     N: diyafram, t: enstantane (s), S: ISO duyarlığı
//   EV100 = log2(L̄ · 100 / K),  K = 12,5 cd·s/m²           yansıyan ışık ölçer kalibrasyon sabiti (ISO 2720)
//   L_max = 78 / (q · S) · 2^EV100 / 100 · 100 = 1,2 · 2^EV100   q = 0,65 (ISO 12232 doygunluk tabanlı duyarlık)
//   pozlama çarpanı = 1 / L_max                               (motor girdisi: cd/m² × çarpan → [0, 1] görüntü değeri)
// Not: bu çarpan yalnız görselleştirme içindir; fotometrik hesap değildir (src/photometry.js, src/light/*).

import { t } from '../i18n.js';

const EPS = 1e-12;

// ------------------------------------------------------------------ vektör yardımcıları
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const norm = (a) => { const l = len(a); return l > EPS ? mul(a, 1 / l) : null; };
const vec3 = (v, d = null) => (Array.isArray(v) && v.length >= 3 && v.slice(0, 3).every((x) => Number.isFinite(+x)) ? [+v[0], +v[1], +v[2]] : d);

// ------------------------------------------------------------------ eksen / birim dönüşümü

/** Z-yukarı yön vektörü → glTF Y-yukarı (ölçeksiz) */
export const zUpToYUp = (v) => [v[0], v[2], -v[1]];
/** glTF Y-yukarı yön vektörü → Z-yukarı */
export const yUpToZUp = (v) => [v[0], -v[2], v[1]];

/** Çizim noktası (çizim birimi, Z yukarı) → sahne noktası (metre, Y yukarı) */
export function toScenePoint(p, { unitM = 0.001, origin = [0, 0, 0] } = {}) {
  return zUpToYUp(mul(sub(p, origin), unitM));
}
/** Sahne noktası (metre, Y yukarı) → çizim noktası */
export function fromScenePoint(p, { unitM = 0.001, origin = [0, 0, 0] } = {}) {
  return add(mul(yUpToZUp(p), 1 / unitM), origin);
}

// ------------------------------------------------------------------ dördey

/** Dikgen matris sütunları (x, y, z eksenleri) → birim dördey [x, y, z, w] (w ≥ 0 kanonik) */
export function quatFromBasis(X, Y, Z) {
  const m00 = X[0], m10 = X[1], m20 = X[2], m01 = Y[0], m11 = Y[1], m21 = Y[2], m02 = Z[0], m12 = Z[1], m22 = Z[2];
  const tr = m00 + m11 + m22;
  let q;
  if (tr > 0) {
    const s = 0.5 / Math.sqrt(tr + 1);
    q = [(m21 - m12) * s, (m02 - m20) * s, (m10 - m01) * s, 0.25 / s];
  } else if (m00 > m11 && m00 > m22) {
    const s = 2 * Math.sqrt(1 + m00 - m11 - m22);
    q = [0.25 * s, (m01 + m10) / s, (m02 + m20) / s, (m21 - m12) / s];
  } else if (m11 > m22) {
    const s = 2 * Math.sqrt(1 + m11 - m00 - m22);
    q = [(m01 + m10) / s, 0.25 * s, (m12 + m21) / s, (m02 - m20) / s];
  } else {
    const s = 2 * Math.sqrt(1 + m22 - m00 - m11);
    q = [(m02 + m20) / s, (m12 + m21) / s, 0.25 * s, (m10 - m01) / s];
  }
  const l = Math.hypot(...q) || 1;
  const sg = q[3] < 0 ? -1 : 1;
  return q.map((v) => (v / l) * sg);
}

/** Birim dördey → eksen sütunları {X, Y, Z} */
export function basisFromQuat(q) {
  const l = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
  const x = q[0] / l, y = q[1] / l, z = q[2] / l, w = q[3] / l;
  return {
    X: [1 - 2 * (y * y + z * z), 2 * (x * y + z * w), 2 * (x * z - y * w)],
    Y: [2 * (x * y - z * w), 1 - 2 * (x * x + z * z), 2 * (y * z + x * w)],
    Z: [2 * (x * z + y * w), 2 * (y * z - x * w), 1 - 2 * (x * x + y * y)],
  };
}

/**
 * Bakış dördeyi (glTF kamera kuralı: yerel −Z ileri, +Y yukarı). forward ∥ up ise yedek yukarı yönü kullanılır.
 * @param {number[]} forward ileri yön (Y-yukarı) @param {number[]} up yukarı ipucu (Y-yukarı)
 */
export function lookRotation(forward, up = [0, 1, 0]) {
  const f = norm(forward);
  if (!f) throw new Error(t('Kamera konumu ile hedefi aynı'));
  const Z = mul(f, -1);
  let X = norm(cross(up, Z));
  if (!X) X = norm(cross([0, 0, -1], Z)) || norm(cross([1, 0, 0], Z));
  const Y = cross(Z, X);
  return quatFromBasis(X, Y, Z);
}

// ------------------------------------------------------------------ view3d ↔ vcrender kamerası

/** view3d'nin varsayılan perspektif açısı (src/view3d.js FOV) */
export const VIEW3D_FOV_DEG = 45;

/**
 * Görüntüleyici durumunu (çizim birimi, Z yukarı) vcrender/1 kamerasına çevirir.
 * @param {object} s {ortho, position, target, up?, fovDeg?, aspect?, near?, far?, orthoH?, zoom?}
 * @param {object} o {unitM: çizim biriminin metre karşılığı, origin: sahne orijini (çizim birimi), id?, name?}
 */
export function cameraFromView(s, { unitM = 0.001, origin = [0, 0, 0], id = 'cam1', name = '' } = {}) {
  const pos = vec3(s?.position), tgt = vec3(s?.target);
  if (!pos || !tgt) throw new Error(t('3B görünümün kamera konumu ya da hedefi okunamadı'));
  if (!(unitM > 0)) throw new Error(t('Çizim birimi geçersiz'));
  const P = toScenePoint(pos, { unitM, origin }), T = toScenePoint(tgt, { unitM, origin });
  const dir = sub(T, P);
  const dist = len(dir);
  if (!(dist > EPS)) throw new Error(t('Kamera konumu ile hedefi aynı'));
  const upZ = vec3(s.up, [0, 0, 1]);
  const rotation = lookRotation(dir, zUpToYUp(upZ));
  const aspect = s.aspect > 0 ? +s.aspect : 1;
  const fovDeg = s.fovDeg > 0 && s.fovDeg < 180 ? +s.fovDeg : VIEW3D_FOV_DEG;
  const znear = s.near > 0 ? s.near * unitM : dist / 1000;
  const zfar = s.far > 0 && s.far * unitM > znear ? s.far * unitM : null;
  const cam = { id: String(id), name: String(name || ''), type: s.ortho ? 'orthographic' : 'perspective', translation: P, rotation, targetDistance: dist };
  if (s.ortho) {
    const zoom = s.zoom > 0 ? +s.zoom : 1;
    const orthoH = s.orthoH > 0 ? +s.orthoH : 100;
    const ymag = (orthoH / zoom / 2) * unitM;
    cam.orthographic = { xmag: ymag * aspect, ymag, znear, zfar: zfar ?? Math.max(znear * 2, dist * 100) };
    cam.extras = { zoom, fovDeg };
  } else {
    cam.perspective = { yfov: (fovDeg * Math.PI) / 180, aspectRatio: aspect, znear };
    if (zfar != null) cam.perspective.zfar = zfar;
  }
  return cam;
}

/**
 * vcrender/1 kamerasını görüntüleyici durumuna çevirir (cameraFromView'in tersi).
 * Yukarı yön: kameranın sağ ekseni yataysa (yuvarlanma yok) dünya Z'si; değilse kameranın kendi yukarı ekseni.
 */
export function viewFromCamera(cam, { unitM = 0.001, origin = [0, 0, 0] } = {}) {
  if (!cam || !(unitM > 0)) throw new Error(t('Render kamerası okunamadı'));
  const { X, Y, Z } = basisFromQuat(cam.rotation || [0, 0, 0, 1]);
  const fwd = mul(Z, -1);
  const dist = cam.targetDistance > 0 ? +cam.targetDistance : 1;
  const P = vec3(cam.translation, [0, 0, 0]);
  const position = fromScenePoint(P, { unitM, origin });
  const target = fromScenePoint(add(P, mul(fwd, dist)), { unitM, origin });
  const up = Math.abs(X[1]) < 1e-9 ? [0, 0, 1] : yUpToZUp(Y);
  const ortho = cam.type === 'orthographic';
  const pr = ortho ? cam.orthographic || {} : cam.perspective || {};
  const s = { ortho, position, target, up, near: (pr.znear > 0 ? pr.znear : dist / 1000) / unitM };
  if (pr.zfar > 0) s.far = pr.zfar / unitM;
  if (ortho) {
    const zoom = cam.extras?.zoom > 0 ? +cam.extras.zoom : 1;
    const ymag = pr.ymag > 0 ? +pr.ymag : 1;
    s.orthoH = ((2 * ymag) / unitM) * zoom;
    s.zoom = zoom;
    s.aspect = pr.xmag > 0 ? pr.xmag / ymag : 1;
    s.fovDeg = cam.extras?.fovDeg > 0 ? +cam.extras.fovDeg : VIEW3D_FOV_DEG;
  } else {
    s.fovDeg = ((pr.yfov > 0 ? pr.yfov : (VIEW3D_FOV_DEG * Math.PI) / 180) * 180) / Math.PI;
    s.aspect = pr.aspectRatio > 0 ? +pr.aspectRatio : 1;
  }
  return s;
}

/**
 * Canlı Viewer3D örneğinden durum okur (ördek tipleme: three nesnelerinin x/y/z alanları ve yöntemleri).
 * @returns {{ortho, position, target, up, fovDeg, aspect, near, far, orthoH, zoom}}
 */
export function captureViewState(v) {
  const c = v.camera, t = v.controls.target;
  const a = (p) => [p.x, p.y, p.z];
  return {
    ortho: !!v.isOrtho, position: a(c.position), target: a(t), up: a(c.up),
    fovDeg: v.persp?.fov ?? VIEW3D_FOV_DEG, aspect: v.persp?.aspect ?? 1, near: c.near, far: c.far,
    orthoH: v.orthoH, zoom: v.ortho?.zoom ?? 1,
  };
}

/** Durumu canlı Viewer3D örneğine uygular (izdüşüm, konum, hedef, yukarı, açı, dik yükseklik); yeniden çizer */
export function applyViewState(v, s) {
  v.setProjection?.(!!s.ortho, false);
  const c = v.camera;
  c.position.set(...s.position);
  c.up.set(...(s.up || [0, 0, 1]));
  v.controls.target.set(...s.target);
  if (s.near > 0) c.near = s.near;
  if (s.far > 0) c.far = s.far;
  if (s.ortho) {
    if (s.orthoH > 0) v.orthoH = s.orthoH;
    if (s.zoom > 0) c.zoom = s.zoom;
    v._fitOrtho?.();
  } else if (s.fovDeg > 0) {
    c.fov = s.fovDeg;
  }
  c.updateProjectionMatrix?.();
  v.controls.update?.();
  v.render?.();
}

// ------------------------------------------------------------------ pozlama (EV)

/** Yansıyan ışık ölçer kalibrasyon sabiti K (cd·s/m², ISO 2720) */
export const METER_K = 12.5;
/** Doygunluk tabanlı en büyük parlaklık çarpanı 78 / (100 · q), q = 0,65 */
export const SAT_FACTOR = 78 / (100 * 0.65);

/** Diyafram N, enstantane t (s), ISO S → EV100 */
export function ev100FromSettings({ aperture = 8, shutter = 1 / 125, iso = 100 } = {}) {
  const N = +aperture, t = +shutter, S = +iso;
  if (!(N > 0 && t > 0 && S > 0)) return NaN;
  return Math.log2((N * N) / t) - Math.log2(S / 100);
}
/** Ortalama parlaklık L̄ (cd/m²) → EV100 */
export function ev100FromLuminance(L) { return L > 0 ? Math.log2((L * 100) / METER_K) : NaN; }
/** EV100 → doygunluktaki parlaklık L_max (cd/m²) */
export function maxLuminance(ev100) { return SAT_FACTOR * 2 ** ev100; }
/** EV100 → pozlama çarpanı (1 / L_max) */
export function exposureScale(ev100) { return 1 / maxLuminance(ev100); }

/**
 * Kamera pozlamasını çözer. exp = {mode: 'auto'|'ev'|'manual', ev100?, aperture?, shutter?, iso?, compensation?}
 * auto: ortalama sahne parlaklığından (verilmezse EV100 = 0 yedeği); compensation EV olarak eklenir (pozitif = daha parlak).
 * @returns {{ev100, scale, mode}}
 */
export function resolveExposure(exp = {}, { avgLuminance = null } = {}) {
  const mode = ['auto', 'ev', 'manual'].includes(exp?.mode) ? exp.mode : 'auto';
  let ev;
  if (mode === 'manual') ev = ev100FromSettings(exp);
  else if (mode === 'ev') ev = +exp.ev100;
  else ev = avgLuminance > 0 ? ev100FromLuminance(avgLuminance) : 0;
  if (!Number.isFinite(ev)) ev = 0;
  const comp = Number.isFinite(+exp?.compensation) ? +exp.compensation : 0;
  const e = ev - comp;
  return { ev100: e, scale: exposureScale(e), mode };
}
