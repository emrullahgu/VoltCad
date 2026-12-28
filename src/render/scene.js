// Render sahne tanımı vcrender/1 (saf, DOM'suz, motordan bağımsız). Belge: docs/features/renderscene.md
//
// Sahne; kameraları, ışıkları, ışık sahnesi bağını (SAHNE karartma düzeyleri), ortamı ve çıktı ayarlarını tutar.
// Geometri sahnede yoktur: tüketiciler (glTF/Blender paketi, gerçekçi raster) geometriyi aynı orijin ve birim ölçeğiyle
// kendileri üretir. Bütün sahne koordinatları metre ve glTF kuralıyla Y yukarıdır (bkz. src/render/camera.js).
//
//   {
//     format: 'vcrender', v: 1,
//     unit: {name: 'mm'|'cm'|'m'|'in'|'ft', m: metre karşılığı}, origin: [x, y, z] (çizim birimi),
//     cameras: [{id, name, type: 'perspective'|'orthographic', translation, rotation, targetDistance,
//                perspective?: {yfov, aspectRatio?, znear, zfar?}, orthographic?: {xmag, ymag, znear, zfar},
//                exposure: {mode: 'auto'|'ev'|'manual', ev100, aperture, shutter, iso, compensation}, extras?}],
//     activeCamera: id | null,
//     lights: [{id, name, type: 'point'|'spot'|'directional', color: [r, g, b] (doğrusal), intensity (point/spot: cd,
//               directional: lx), dim: 0…1, translation, direction, range?, spot?: {innerConeAngle, outerConeAngle},
//               group: kontrol grubu kimliği | null, ref: armatür UID | null, cct?: K}],
//     lightScene: {studyId, sceneId} | null,          SAHNE (src/ext/scenes.js) çalışması ve sahnesi
//     environment: {kind: 'none'|'color'|'sky', color: [r, g, b], strength, sun: {on, azimuthDeg, elevationDeg}},
//     output: {width, height, samples, format: 'png'|'exr', transparent},
//     materials: {…}  (render-materials birimine ayrılmış; olduğu gibi korunur),  extras: {…}
//   }
//
// Işık birimleri KHR_lights_punctual ile aynıdır (nokta/spot: candela, yönlü: lüks). Etkin şiddet:
//   I_etkin = I · dim · k_g      k_g: bağlı ışık sahnesinde grubun karartma düzeyi (src/light/scenes.js levelOf)
//
// v0 (taslak biçim, yalnız göç için okunur):
//   {version: 0, units: 'mm', camera: {eye, target, up?, fovDeg?, ortho?, height?, ev?}, lights: [{pos, dir?, cd, dimPct?, group?, ...}],
//    size?: [w, h], samples?}
//   v0 koordinatları çizim birimi ve Z yukarıdır; karartma yüzde (0–100) olarak tutulur.
import { t } from '../i18n.js';
import { UNIT_METERS, UNIT_NAMES } from '../units.js';
import { levelOf } from '../light/scenes.js';
import { cameraFromView, toScenePoint, zUpToYUp } from './camera.js';

export const FORMAT = 'vcrender';
export const VERSION = 1;
export const LIMITS = Object.freeze({ cameras: 64, lights: 4096, name: 80, size: 16384, samples: 65536, extrasChars: 200_000 });

/** Desteklenen birimler (metre karşılığı) */
export const UNITS = Object.freeze(Object.fromEntries(Object.entries(UNIT_METERS).map(([k, m]) => [UNIT_NAMES[k], m])));
/** DXF $INSUNITS → birim anahtarı (tanımsız: mm — uygulamanın geri kalanıyla aynı kabul) */
export function unitFromInsunits(n) { return UNIT_NAMES[n] || 'mm'; }
/** Birim anahtarı → {name, m} */
export function unitSpec(name) { const k = Object.prototype.hasOwnProperty.call(UNITS, name) ? name : 'mm'; return { name: k, m: UNITS[k] }; }

export const LIGHT_TYPES = ['point', 'spot', 'directional'];
export const CAMERA_TYPES = ['perspective', 'orthographic'];
export const EXPOSURE_MODES = ['auto', 'ev', 'manual'];
export const ENV_KINDS = ['none', 'color', 'sky'];
export const OUT_FORMATS = ['png', 'exr'];

const isObj = (o) => !!o && typeof o === 'object' && !Array.isArray(o);
const num = (v, d) => (v !== '' && v != null && Number.isFinite(+v) ? +v : d);
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const vec = (v, n, d) => (Array.isArray(v) && v.length >= n && v.slice(0, n).every((x) => Number.isFinite(+x)) ? v.slice(0, n).map(Number) : d);
const name = (s, d = '') => String(s ?? d).slice(0, LIMITS.name);
const id = (s, d) => (s != null && String(s).trim() ? String(s).trim().slice(0, 64) : d);
/** JSON'a güvenle yazılabilen düz veri kopyası (fonksiyon / döngü / dev veri atılır) */
function plain(o) {
  if (!isObj(o)) return {};
  try {
    const s = JSON.stringify(o);
    if (!s || s.length > LIMITS.extrasChars) return {};
    return JSON.parse(s);
  } catch { return {}; }
}

/** Varsayılan pozlama */
export const defaultExposure = () => ({ mode: 'auto', ev100: 0, aperture: 8, shutter: 1 / 125, iso: 100, compensation: 0 });
/** Boş vcrender/1 sahnesi */
export function emptyScene(unit = 'mm') {
  return {
    format: FORMAT, v: VERSION, unit: unitSpec(unit), origin: [0, 0, 0],
    cameras: [], activeCamera: null, lights: [], lightScene: null,
    environment: { kind: 'color', color: [0.05, 0.05, 0.05], strength: 1, sun: { on: false, azimuthDeg: 180, elevationDeg: 45 } },
    output: { width: 1920, height: 1080, samples: 128, format: 'png', transparent: false },
    materials: {}, extras: {},
  };
}

// ------------------------------------------------------------------ v0 → v1 göçü

/** Bilinen sürümü saptar: 1, 0 ya da null (tanınmaz) */
export function detectVersion(o) {
  if (!isObj(o)) return null;
  if (o.format === FORMAT && +o.v === 1) return 1;
  if (o.version === 0 || o.v === 0 || (o.format == null && (isObj(o.camera) || Array.isArray(o.lights)) && o.v == null)) return 0;
  return null;
}

/** v0 taslağını v1'e çevirir (normalleştirilmemiş ham v1 döner) */
export function migrateV0(o) {
  const u = unitSpec(o.units);
  const S = emptyScene(u.name);
  const conv = { unitM: u.m, origin: [0, 0, 0] };
  const c = o.camera;
  if (isObj(c) && vec(c.eye, 3) && vec(c.target, 3)) {
    try {
      const cam = cameraFromView({
        ortho: !!c.ortho, position: vec(c.eye, 3), target: vec(c.target, 3), up: vec(c.up, 3, [0, 0, 1]),
        fovDeg: num(c.fovDeg, 45), aspect: Array.isArray(o.size) && o.size[1] > 0 ? o.size[0] / o.size[1] : 16 / 9,
        orthoH: num(c.height, 100), zoom: 1,
      }, { ...conv, id: 'cam1', name: t('Kamera 1') });
      cam.exposure = Number.isFinite(+c.ev) ? { ...defaultExposure(), mode: 'ev', ev100: +c.ev } : defaultExposure();
      S.cameras.push(cam);
      S.activeCamera = cam.id;
    } catch { /* bozuk kamera atlanır */ }
  }
  let i = 0;
  for (const L of Array.isArray(o.lights) ? o.lights : []) {
    if (!isObj(L) || !vec(L.pos, 3)) continue;
    i++;
    const dir = vec(L.dir, 3, null);
    S.lights.push({
      id: id(L.id, `l${i}`), name: name(L.name), type: LIGHT_TYPES.includes(L.type) ? L.type : (dir ? 'spot' : 'point'),
      color: vec(L.color, 3, [1, 1, 1]), intensity: num(L.cd, 0), dim: clamp(num(L.dimPct, 100) / 100, 0, 1),
      translation: toScenePoint(vec(L.pos, 3), conv), direction: dir ? zUpToYUp(dir) : [0, -1, 0],
      group: L.group != null ? String(L.group) : null, ref: L.uid != null ? String(L.uid) : null,
      ...(L.angleDeg > 0 ? { spot: { innerConeAngle: 0, outerConeAngle: (Math.min(+L.angleDeg, 180) * Math.PI) / 360 } } : {}),
    });
  }
  if (Array.isArray(o.size)) { S.output.width = num(o.size[0], 1920); S.output.height = num(o.size[1], 1080); }
  if (o.samples != null) S.output.samples = num(o.samples, 128);
  return S;
}

/** Herhangi bir bilinen sürümü v1'e taşır; tanınmayan girdi null */
export function migrate(o) {
  const v = detectVersion(o);
  if (v === 1) return o;
  if (v === 0) return migrateV0(o);
  return null;
}

// ------------------------------------------------------------------ doğrulama

/**
 * vcrender/1 şema doğrulaması (normalleştirmeden önce, ham nesne üzerinde).
 * @returns {{ok: boolean, errors: {path: string, msg: string}[]}}
 */
export function validateScene(o) {
  const errors = [];
  const err = (path, msg) => errors.push({ path, msg });
  if (!isObj(o)) { err('', t('Sahne bir nesne olmalı')); return { ok: false, errors }; }
  if (o.format !== FORMAT) err('format', t('Biçim "vcrender" olmalı'));
  if (+o.v !== VERSION) err('v', t('Desteklenmeyen sürüm: {v}', { v: String(o.v) }));
  if (!isObj(o.unit) || !Object.prototype.hasOwnProperty.call(UNITS, o.unit.name)) err('unit', t('Bilinmeyen birim'));
  else if (Math.abs(+o.unit.m - UNITS[o.unit.name]) > 1e-12) err('unit.m', t('Birim ölçeği birim adıyla uyuşmuyor'));
  if (!vec(o.origin, 3)) err('origin', t('Orijin üç sayı olmalı'));
  const cams = Array.isArray(o.cameras) ? o.cameras : null;
  if (!cams) err('cameras', t('Kamera listesi yok'));
  else {
    if (cams.length > LIMITS.cameras) err('cameras', t('En çok {n} kamera', { n: LIMITS.cameras }));
    const ids = new Set();
    cams.forEach((c, i) => {
      const p = `cameras[${i}]`;
      if (!isObj(c)) { err(p, t('Kamera bir nesne olmalı')); return; }
      if (!c.id || ids.has(String(c.id))) err(`${p}.id`, t('Kamera kimliği boş ya da yinelenmiş'));
      ids.add(String(c.id));
      if (!CAMERA_TYPES.includes(c.type)) err(`${p}.type`, t('Kamera türü perspective ya da orthographic olmalı'));
      if (!vec(c.translation, 3)) err(`${p}.translation`, t('Kamera konumu üç sayı olmalı'));
      const q = vec(c.rotation, 4);
      if (!q) err(`${p}.rotation`, t('Kamera dönüşü dört sayıdan (kuaterniyon) oluşmalı'));
      else if (Math.abs(Math.hypot(...q) - 1) > 1e-6) err(`${p}.rotation`, t('Kamera dönüşü (kuaterniyon) birim uzunlukta değil'));
      if (!(c.targetDistance > 0)) err(`${p}.targetDistance`, t('Hedef uzaklığı > 0 olmalı'));
      if (c.type === 'perspective') {
        const P = c.perspective;
        if (!isObj(P) || !(P.yfov > 0 && P.yfov < Math.PI)) err(`${p}.perspective.yfov`, t('Görüş açısı 0 ile π arasında olmalı'));
        if (!isObj(P) || !(P.znear > 0)) err(`${p}.perspective.znear`, t('Yakın kırpma > 0 olmalı'));
        if (isObj(P) && P.zfar != null && !(P.zfar > P.znear)) err(`${p}.perspective.zfar`, t('Uzak kırpma yakın kırpmadan büyük olmalı'));
        if (isObj(P) && P.aspectRatio != null && !(P.aspectRatio > 0)) err(`${p}.perspective.aspectRatio`, t('En-boy oranı > 0 olmalı'));
      } else if (c.type === 'orthographic') {
        const O = c.orthographic;
        if (!isObj(O) || !(O.xmag > 0 && O.ymag > 0)) err(`${p}.orthographic`, t('Dik izdüşüm boyutları > 0 olmalı'));
        if (!isObj(O) || !(O.znear >= 0 && O.zfar > O.znear)) err(`${p}.orthographic.zfar`, t('Uzak kırpma yakın kırpmadan büyük olmalı'));
      }
      const E = c.exposure;
      if (E != null) {
        if (!isObj(E) || !EXPOSURE_MODES.includes(E.mode)) err(`${p}.exposure.mode`, t('Pozlama modu auto, ev ya da manual olmalı'));
        else if (E.mode === 'manual' && !(E.aperture > 0 && E.shutter > 0 && E.iso > 0)) err(`${p}.exposure`, t('Elle pozlamada diyafram, enstantane ve ISO > 0 olmalı'));
        else if (E.mode === 'ev' && !Number.isFinite(+E.ev100)) err(`${p}.exposure.ev100`, t('EV100 sayı olmalı'));
      }
    });
    if (o.activeCamera != null && !ids.has(String(o.activeCamera))) err('activeCamera', t('Etkin kamera listede yok'));
  }
  const lights = Array.isArray(o.lights) ? o.lights : null;
  if (!lights) err('lights', t('Işık listesi yok'));
  else {
    if (lights.length > LIMITS.lights) err('lights', t('En çok {n} ışık', { n: LIMITS.lights }));
    const ids = new Set();
    lights.forEach((L, i) => {
      const p = `lights[${i}]`;
      if (!isObj(L)) { err(p, t('Işık bir nesne olmalı')); return; }
      if (!L.id || ids.has(String(L.id))) err(`${p}.id`, t('Işık kimliği boş ya da yinelenmiş'));
      ids.add(String(L.id));
      if (!LIGHT_TYPES.includes(L.type)) err(`${p}.type`, t('Işık türü point, spot ya da directional olmalı'));
      if (!(L.intensity >= 0)) err(`${p}.intensity`, t('Işık şiddeti ≥ 0 olmalı'));
      if (L.dim != null && !(L.dim >= 0 && L.dim <= 1)) err(`${p}.dim`, t('Karartma düzeyi 0 ile 1 arasında olmalı'));
      const col = vec(L.color, 3);
      if (!col || col.some((v) => v < 0)) err(`${p}.color`, t('Renk üç negatif olmayan sayı olmalı'));
      if (L.type !== 'directional' && !vec(L.translation, 3)) err(`${p}.translation`, t('Işık konumu üç sayı olmalı'));
      if (L.type !== 'point') { const d = vec(L.direction, 3); if (!d || !(Math.hypot(...d) > 0)) err(`${p}.direction`, t('Işık yönü sıfır olmayan üç sayı olmalı')); }
      if (L.type === 'spot') {
        const s = L.spot;
        if (!isObj(s) || !(s.outerConeAngle > 0 && s.outerConeAngle <= Math.PI / 2 && s.innerConeAngle >= 0 && s.innerConeAngle < s.outerConeAngle)) {
          err(`${p}.spot`, t('Spot açıları: 0 ≤ iç < dış ≤ π/2'));
        }
      }
      if (L.range != null && !(L.range > 0)) err(`${p}.range`, t('Erim > 0 olmalı'));
    });
  }
  if (o.lightScene != null && !(isObj(o.lightScene) && o.lightScene.studyId && o.lightScene.sceneId)) err('lightScene', t('Işık sahnesi bağı çalışma ve sahne kimliği içermeli'));
  const env = o.environment;
  if (!isObj(env) || !ENV_KINDS.includes(env.kind)) err('environment.kind', t('Ortam türü none, color ya da sky olmalı'));
  const out = o.output;
  if (!isObj(out)) err('output', t('Çıktı ayarları yok'));
  else {
    for (const k of ['width', 'height']) if (!(Number.isInteger(+out[k]) && out[k] >= 1 && out[k] <= LIMITS.size)) err(`output.${k}`, t('Görüntü boyutu 1 ile {max} arasında tam sayı olmalı', { max: LIMITS.size }));
    if (!(Number.isInteger(+out.samples) && out.samples >= 1 && out.samples <= LIMITS.samples)) err('output.samples', t('Örnek sayısı 1 ile {max} arasında tam sayı olmalı', { max: LIMITS.samples }));
    if (!OUT_FORMATS.includes(out.format)) err('output.format', t('Çıktı biçimi png ya da exr olmalı'));
  }
  if (o.materials != null && !isObj(o.materials)) err('materials', t('Malzeme alanı bir nesne olmalı'));
  if (o.extras != null && !isObj(o.extras)) err('extras', t('Ek alanı bir nesne olmalı'));
  return { ok: errors.length === 0, errors };
}

// ------------------------------------------------------------------ normalleştirme / serileştirme

function normExposure(E) {
  const d = defaultExposure();
  if (!isObj(E)) return d;
  return {
    mode: EXPOSURE_MODES.includes(E.mode) ? E.mode : 'auto',
    ev100: num(E.ev100, d.ev100), aperture: num(E.aperture, d.aperture) > 0 ? +E.aperture : d.aperture,
    shutter: num(E.shutter, d.shutter) > 0 ? +E.shutter : d.shutter, iso: num(E.iso, d.iso) > 0 ? +E.iso : d.iso,
    compensation: clamp(num(E.compensation, 0), -20, 20),
  };
}

function normCamera(c, i) {
  if (!isObj(c)) return null;
  const type = CAMERA_TYPES.includes(c.type) ? c.type : 'perspective';
  const tr = vec(c.translation, 3);
  let q = vec(c.rotation, 4);
  if (!tr || !q) return null;
  const ql = Math.hypot(...q);
  if (!(ql > 0)) return null;
  if (Math.abs(ql - 1) > 1e-12) q = q.map((v) => v / ql);
  const dist = num(c.targetDistance, 0) > 0 ? +c.targetDistance : 1;
  const out = { id: id(c.id, `cam${i + 1}`), name: name(c.name), type, translation: tr, rotation: q, targetDistance: dist };
  if (type === 'perspective') {
    const P = isObj(c.perspective) ? c.perspective : {};
    const yfov = num(P.yfov, Math.PI / 4);
    out.perspective = { yfov: yfov > 0 && yfov < Math.PI ? yfov : Math.PI / 4, znear: num(P.znear, 0) > 0 ? +P.znear : dist / 1000 };
    if (num(P.aspectRatio, 0) > 0) out.perspective.aspectRatio = +P.aspectRatio;
    if (num(P.zfar, 0) > out.perspective.znear) out.perspective.zfar = +P.zfar;
  } else {
    const O = isObj(c.orthographic) ? c.orthographic : {};
    const ymag = num(O.ymag, 0) > 0 ? +O.ymag : 1;
    const znear = num(O.znear, 0) >= 0 ? num(O.znear, 0) : 0;
    out.orthographic = { xmag: num(O.xmag, 0) > 0 ? +O.xmag : ymag, ymag, znear, zfar: num(O.zfar, 0) > znear ? +O.zfar : Math.max(znear + 1, dist * 100) };
  }
  out.exposure = normExposure(c.exposure);
  if (isObj(c.extras) && Object.keys(c.extras).length) out.extras = plain(c.extras);
  return out;
}

function normLight(L, i) {
  if (!isObj(L)) return null;
  const type = LIGHT_TYPES.includes(L.type) ? L.type : 'point';
  const out = {
    id: id(L.id, `l${i + 1}`), name: name(L.name), type,
    color: vec(L.color, 3, [1, 1, 1]).map((v) => Math.max(0, v)),
    intensity: Math.max(0, num(L.intensity, 0)), dim: clamp(num(L.dim, 1), 0, 1),
    translation: vec(L.translation, 3, [0, 0, 0]),
    direction: (() => { const d = vec(L.direction, 3, [0, -1, 0]); const l = Math.hypot(...d); return !(l > 0) ? [0, -1, 0] : Math.abs(l - 1) > 1e-12 ? d.map((v) => v / l) : d; })(),
    group: L.group != null && String(L.group) !== '' ? String(L.group) : null,
    ref: L.ref != null && String(L.ref) !== '' ? String(L.ref) : null,
  };
  if (num(L.range, 0) > 0) out.range = +L.range;
  if (num(L.cct, 0) > 0) out.cct = +L.cct;
  if (type === 'spot') {
    const s = isObj(L.spot) ? L.spot : {};
    const outer = clamp(num(s.outerConeAngle, Math.PI / 4), 1e-6, Math.PI / 2);
    const inner = clamp(num(s.innerConeAngle, 0), 0, outer * (1 - 1e-9));
    out.spot = { innerConeAngle: inner, outerConeAngle: outer };
  }
  return out;
}

/**
 * Girdiyi (v0 ya da v1) geçerli, kanonik vcrender/1 sahnesine çevirir. Kurtarılamayan öğeler atılır.
 * Tanınmayan girdi boş sahne verir.
 */
export function normalizeScene(input, { unit = 'mm' } = {}) {
  const o = migrate(input);
  const S = emptyScene(unit);
  if (!o) return S;
  S.unit = unitSpec(o.unit?.name ?? unit);
  S.origin = vec(o.origin, 3, [0, 0, 0]);
  const seenC = new Set();
  for (const [i, c] of (Array.isArray(o.cameras) ? o.cameras : []).entries()) {
    if (S.cameras.length >= LIMITS.cameras) break;
    const n = normCamera(c, i);
    if (!n) continue;
    while (seenC.has(n.id)) n.id += '_';
    seenC.add(n.id);
    S.cameras.push(n);
  }
  S.activeCamera = o.activeCamera != null && seenC.has(String(o.activeCamera)) ? String(o.activeCamera) : (S.cameras[0]?.id ?? null);
  const seenL = new Set();
  for (const [i, L] of (Array.isArray(o.lights) ? o.lights : []).entries()) {
    if (S.lights.length >= LIMITS.lights) break;
    const n = normLight(L, i);
    if (!n) continue;
    while (seenL.has(n.id)) n.id += '_';
    seenL.add(n.id);
    S.lights.push(n);
  }
  if (isObj(o.lightScene) && o.lightScene.studyId && o.lightScene.sceneId) S.lightScene = { studyId: String(o.lightScene.studyId), sceneId: String(o.lightScene.sceneId) };
  const env = isObj(o.environment) ? o.environment : {};
  const sun = isObj(env.sun) ? env.sun : {};
  S.environment = {
    kind: ENV_KINDS.includes(env.kind) ? env.kind : S.environment.kind,
    color: vec(env.color, 3, S.environment.color).map((v) => Math.max(0, v)),
    strength: Math.max(0, num(env.strength, 1)),
    sun: { on: !!sun.on, azimuthDeg: ((num(sun.azimuthDeg, 180) % 360) + 360) % 360, elevationDeg: clamp(num(sun.elevationDeg, 45), -90, 90) },
  };
  const out = isObj(o.output) ? o.output : {};
  S.output = {
    width: clamp(Math.round(num(out.width, 1920)), 1, LIMITS.size), height: clamp(Math.round(num(out.height, 1080)), 1, LIMITS.size),
    samples: clamp(Math.round(num(out.samples, 128)), 1, LIMITS.samples),
    format: OUT_FORMATS.includes(out.format) ? out.format : 'png', transparent: !!out.transparent,
  };
  S.materials = plain(o.materials);
  S.extras = plain(o.extras);
  return S;
}

/** .vcad'e yazılacak kanonik JSON nesnesi (normalleştirilmiş ve doğrulanmış kopya) */
export function serializeScene(S) {
  return JSON.parse(JSON.stringify(normalizeScene(S)));
}
/** .vcad'den okur: göç + normalleştirme; {scene, errors} (errors göçten sonraki ham doğrulama) */
export function parseScene(data, opts = {}) {
  const m = migrate(data);
  const errors = m ? validateScene(m).errors : (data == null ? [] : [{ path: '', msg: t('Tanınmayan render sahnesi biçimi') }]);
  return { scene: normalizeScene(data, opts), errors };
}

// ------------------------------------------------------------------ ışıklar

/**
 * Etkin ışıklar: şiddet = intensity · dim · k_g (k_g: ışık sahnesindeki grup düzeyi; grupsuz ışık ya da sahne yoksa 1).
 * @param {object} S vcrender/1 sahnesi @param {object|null} lightScene SAHNE sahnesi {def, levels: {gid: k}}
 * @returns {object[]} ışık kopyaları + {level, effective, on}
 */
export function effectiveLights(S, lightScene = null) {
  return (S?.lights || []).map((L) => {
    const k = lightScene && L.group != null ? levelOf(lightScene, L.group) : 1;
    const dim = clamp(num(L.dim, 1), 0, 1);
    const eff = Math.max(0, num(L.intensity, 0)) * dim * k;
    return { ...L, level: k, effective: eff, on: eff > 0 };
  });
}

// ------------------------------------------------------------------ kamera listesi işlemleri

/** Yinelenmeyen kamera kimliği */
export function nextCameraId(S) {
  const ids = new Set((S?.cameras || []).map((c) => c.id));
  let i = (S?.cameras?.length || 0) + 1;
  while (ids.has(`cam${i}`)) i++;
  return `cam${i}`;
}

/** Görüntüleyici durumundan kamera ekler (etkin kamera olur); sahneyi yerinde değiştirir ve kamerayı döndürür */
export function addCameraFromView(S, viewState, { name: nm = '' } = {}) {
  if (S.cameras.length >= LIMITS.cameras) throw new Error(t('En çok {n} kamera', { n: LIMITS.cameras }));
  const camId = nextCameraId(S);
  const cam = cameraFromView(viewState, { unitM: S.unit.m, origin: S.origin, id: camId, name: nm || t('Kamera {n}', { n: S.cameras.length + 1 }) });
  cam.exposure = defaultExposure();
  S.cameras.push(normCamera(cam, S.cameras.length));
  S.activeCamera = camId;
  return S.cameras[S.cameras.length - 1];
}

/** Kamerayı siler; etkin kamera silindiyse ilk kamera etkin olur */
export function removeCamera(S, camId) {
  const i = S.cameras.findIndex((c) => c.id === camId);
  if (i < 0) return false;
  S.cameras.splice(i, 1);
  if (S.activeCamera === camId) S.activeCamera = S.cameras[0]?.id ?? null;
  return true;
}

/**
 * Sahne birimini değiştirir (ör. çizimin INSUNITS'i değişti). VoltCAD'de birim değişikliği yalnız etikettir: nesne
 * koordinatları aynı sayılarla kalır. Bu yüzden orijin (çizim birimi) olduğu gibi korunur; metre cinsinden bütün
 * uzunluklar k = u_yeni.m / u_eski.m ile ölçeklenir (kamera/ışık konumu, hedef uzaklığı, kırpma düzlemleri, dik
 * izdüşüm yarı boyutları, ışık erimi). Böylece kameralar ve ışıklar geometriye göre aynı yerde kalır.
 * Dönüşler, açılar, ışık şiddeti (cd / lx) ve pozlama birimsizdir; değişmez.
 */
export function setSceneUnit(S, unitName) {
  const u = unitSpec(unitName);
  const k = u.m / S.unit.m;
  S.unit = u;
  if (!(k > 0) || k === 1) return S;
  const sc = (v) => (Number.isFinite(v) ? v * k : v);
  const scV = (a) => (Array.isArray(a) ? a.map(sc) : a);
  for (const c of S.cameras || []) {
    c.translation = scV(c.translation);
    c.targetDistance = sc(c.targetDistance);
    const P = c.perspective;
    if (P) { P.znear = sc(P.znear); if (P.zfar != null) P.zfar = sc(P.zfar); }
    const O = c.orthographic;
    if (O) { O.xmag = sc(O.xmag); O.ymag = sc(O.ymag); O.znear = sc(O.znear); O.zfar = sc(O.zfar); }
  }
  for (const L of S.lights || []) {
    L.translation = scV(L.translation);
    if (L.range != null) L.range = sc(L.range);
  }
  return S;
}
