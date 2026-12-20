// Fotometrik armatür → render ışığı (saf, DOM'suz). Dalga 4B, iş birimi render-photolights. Belge: docs/features/photolights.md
//
// Girdi: hesap çekirdeğinin armatür örnekleri ve tipleri (src/light/illum.js; fotometri EULUMDAT / IES LM-63, isteğe bağlı
// L3D geometrisi — src/light/l3d.js). Çıktı: vcrender/1 ışıkları (src/render/scene.js; KHR_lights_punctual birimleri:
// nokta / spot şiddeti candela) ve ışık başına fotometrik üst veri (IES profili anahtarı, profil ölçeği, akı, yön dördeyi).
//
// > Görselleştirme — fotometrik hesap değildir. Punctual ışık dağılımı yaklaşıktır; hesap değerleri FOTOMETRİ / radyozite
// > motorlarından gelir. IES profilini destekleyen motor (Blender Cycles) tam dağılımı `meta.profile` + `meta.scale` ile kurar.
//
// Bağıntılar:
//   Akı (armatür):       Φ = ∫∫ I(C, γ) sin γ dγ dC              (src/photometry.js luminousFlux; LM-63 / EULUMDAT tip C)
//   İzotrop eşdeğeri:    I_eş = Φ / (4π)  [cd]                  (1000 lm → 79,577 cd; CIE S 017:2020 "ışık şiddeti" tanımı)
//   Toplam çarpan:       k = fluxScale_tip · lampSetScale · fluxScale_örnek · TILT çarpanı   (illum.js prepareInstance, MF = 1)
//   Etkin şiddet:        I_etkin = intensity · dim · k_g         (src/render/scene.js effectiveLights)
//   Işın / alan açısı:   I(γ) = 0,5 · I_max / 0,1 · I_max olduğu açılar (CIE 121:1996 tanımları, madde no. doğrulanmalı;
//                        IES RP-16 "beam angle / field angle" ile aynı eşikler)
//
// Spot yaklaşığı (KHR_lights_punctual §spot: innerConeAngle < outerConeAngle ≤ π/2):
//   innerConeAngle = C düzlemleri ortalamasında ışın yarı açısı (%50), outerConeAngle = alan yarı açısı (%10).
//   Yukarı akı oranı > %5, tepe şiddetin γ'sı > 30° (yarasa kanadı / asimetrik yol armatürü) ya da alan yarı açısı > 85° ise
//   spot yaklaşığı kötüdür; o zaman akıyı koruyan nokta ışık (I_eş) verilir ve `meta.approx = 'point'` işaretlenir.
//
// Koordinatlar: armatür yerel çerçevesi tip C — nadir (ışık ekseni) −Z, C0 +X, C90 +Y. Dünya ← yerel: R·S (illum.js
// poseMatrix, S = diag(1, s, 1) aynalı eklemede). Sahne: metre, Y yukarı — p_sahne = (x − ox·m, z − oz·m, −(y − oy·m)).
import { t } from '../i18n.js';
import { prepareInstance, intensityC, lampSetFlux } from '../light/illum.js';
import { luminousFlux } from '../photometry.js';
import { parsePhotometryEx } from '../light/phfile.js';
import { quatFromBasis, zUpToYUp } from './camera.js';

const D2R = Math.PI / 180;
const FOUR_PI = 4 * Math.PI;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

/** Eşikler (spot yaklaşığı seçimi) */
export const SPOT_RULES = Object.freeze({ maxUpward: 0.05, maxPeakGamma: 30, maxFieldHalf: 85, beam: 0.5, field: 0.1 });
/** Sahne extras anahtarı: ışık kimliği → fotometrik üst veri */
export const EXTRAS_KEY = 'photolights';

// ------------------------------------------------------------------ temel bağıntılar

/** İzotrop (her yöne eşit) kaynağın ışık şiddeti [cd]: I = Φ / 4π */
export function isotropicIntensity(flux) {
  const f = +flux;
  return Number.isFinite(f) && f > 0 ? f / FOUR_PI : 0;
}
/** Kısmalı şiddet [cd]: I · dim (dim 0…1'e kırpılır) */
export function dimmedIntensity(I, dim = 1) {
  const d = Number.isFinite(+dim) ? clamp(+dim, 0, 1) : 1;
  return Math.max(0, +I || 0) * d;
}

// ------------------------------------------------------------------ dağılım çözümlemesi

const statsCache = new WeakMap(); // ph → istatistik (k = 1)

/**
 * Dağılım istatistikleri (k = 1, dosyadaki mutlak şiddetler):
 * {flux, upFlux, upward, Imax, peakGamma, peakC, axial, beamHalf, fieldHalf, beamHalfMin, beamHalfMax, perPlane: [{C, beam, field}]}
 * Açılar derece. Işın / alan yarı açısı her C düzleminde γ = 0'dan dışa doğru şiddetin eşiğin altına ilk düştüğü açıdır
 * (doğrusal enterpolasyon); eşiğe hiç düşmezse 180°.
 * @param {object} ph tip C fotometri @param {{dC?: number, dG?: number}} [o] örnekleme adımları (derece)
 */
export function distributionStats(ph, { dC = 15, dG = 0.25 } = {}) {
  if (!ph?.planes?.length) throw new Error(t('Fotometri verisi yok'));
  const key = `${dC}|${dG}`;
  let byKey = statsCache.get(ph);
  if (byKey?.[key]) return byKey[key];
  const flux = luminousFlux(ph);
  // yukarı akı: γ ∈ [90, 180]
  let up = 0;
  {
    const nC = 180, nG = 180, dCr = (2 * Math.PI) / nC;
    for (let j = 0; j < nG; j++) {
      const g0 = 90 + (j * 90) / nG, g1 = 90 + ((j + 1) * 90) / nG;
      const zone = Math.cos(g0 * D2R) - Math.cos(g1 * D2R);
      let s = 0;
      for (let i = 0; i < nC; i++) s += intensityC(ph, (i + 0.5) * (360 / nC), (g0 + g1) / 2);
      up += s * zone * dCr;
    }
  }
  const rot = ph.sym === 'rot' || ph.planes.length === 1;
  const Cs = rot ? [0] : Array.from({ length: Math.round(360 / dC) }, (_, i) => i * dC);
  const nG = Math.round(180 / dG);
  let Imax = 0, peakGamma = 0, peakC = 0;
  const profiles = Cs.map((C) => {
    const v = new Float64Array(nG + 1);
    for (let j = 0; j <= nG; j++) {
      v[j] = intensityC(ph, C, j * dG);
      if (v[j] > Imax + 1e-12) { Imax = v[j]; peakGamma = j * dG; peakC = C; }
    }
    return v;
  });
  const cross = (v, thr) => {
    for (let j = 1; j <= nG; j++) {
      if (v[j] < thr) {
        const a = v[j - 1], b = v[j];
        // a ≥ thr > b: doğrusal kesişim
        return (j - 1) * dG + (a > b ? ((a - thr) / (a - b)) * dG : 0);
      }
    }
    return 180;
  };
  const perPlane = Cs.map((C, i) => ({ C, beam: Imax > 0 ? cross(profiles[i], SPOT_RULES.beam * Imax) : 0, field: Imax > 0 ? cross(profiles[i], SPOT_RULES.field * Imax) : 0 }));
  const mean = (k) => perPlane.reduce((s, p) => s + p[k], 0) / perPlane.length;
  const res = {
    flux, upFlux: up, upward: flux > 0 ? clamp(up / flux, 0, 1) : 0, Imax, peakGamma, peakC,
    axial: intensityC(ph, 0, 0),
    beamHalf: mean('beam'), fieldHalf: mean('field'),
    beamHalfMin: Math.min(...perPlane.map((p) => p.beam)), beamHalfMax: Math.max(...perPlane.map((p) => p.beam)),
    perPlane,
  };
  if (!byKey) statsCache.set(ph, (byKey = {}));
  byKey[key] = res;
  return res;
}

/**
 * Punctual ışık yaklaşığı (k = 1): {type: 'spot'|'point', intensity [cd], spot?, approx, reason?}.
 * @param {object} ph @param {{mode?: 'auto'|'point'|'spot', intensity?: 'auto'|'peak'|'axial'|'flux'}} [o]
 *   intensity: auto → spot için tepe şiddet, nokta için akı eşdeğeri Φ/4π
 */
export function punctualApprox(ph, { mode = 'auto', intensity = 'auto', stats = null } = {}) {
  const s = stats || distributionStats(ph);
  const R = SPOT_RULES;
  let type = mode === 'point' || mode === 'spot' ? mode : 'spot', reason = null;
  if (mode === 'auto') {
    if (s.upward > R.maxUpward) { type = 'point'; reason = 'upward'; } else if (s.peakGamma > R.maxPeakGamma) { type = 'point'; reason = 'peak'; } else if (s.fieldHalf > R.maxFieldHalf) { type = 'point'; reason = 'wide'; }
  }
  const pick = intensity === 'auto' ? (type === 'spot' ? 'peak' : 'flux') : intensity;
  const I = pick === 'peak' ? s.Imax : pick === 'axial' ? s.axial : isotropicIntensity(s.flux);
  const out = { type, intensity: I, approx: type, reason };
  if (type === 'spot') {
    const outer = clamp(s.fieldHalf * D2R, 1e-4, Math.PI / 2);
    const inner = clamp(s.beamHalf * D2R, 0, outer * (1 - 1e-6));
    out.spot = { innerConeAngle: inner, outerConeAngle: outer };
  }
  return out;
}

/** Lamba rengi: dosyadaki "4000K" / "4000 K" biçimli renk sıcaklığı [K] ya da null (renk kodları — ör. 840 — yorumlanmaz) */
export function cctFromPhotometry(ph) {
  const cands = [];
  for (const s of ph?.info?.sets || []) cands.push(s.color, s.type);
  const kw = ph?.info?.keywords || {};
  cands.push(kw.COLORTEMP, kw.CCT, kw.LAMP, kw.LAMPCAT);
  for (const c of cands) {
    const m = /(?:^|[^\d])(\d{4,5})\s*K\b/i.exec(String(c ?? ''));
    if (m) { const k = +m[1]; if (k >= 1000 && k <= 25000) return k; }
  }
  return null;
}

// ------------------------------------------------------------------ L3D ışık yayan nesneler

/**
 * L3D ağından (buildMesh / unpackMesh) ışık yayan nesnelerin armatür çerçevesindeki alan ağırlıklı merkezi ve boyutu [m].
 * @returns {{center: number[], area: number, shape: object|null, count: number}|null}
 */
export function l3dEmitter(mesh) {
  const leos = (mesh?.leos || []).filter((L) => L && Array.isArray(L.center));
  if (!leos.length) return null;
  const areaOf = (sh) => (sh?.type === 'rect' ? Math.abs(sh.sizeX * sh.sizeY) : sh?.type === 'circle' ? (Math.PI * sh.diameter * sh.diameter) / 4 : 0);
  let A = 0;
  const c = [0, 0, 0];
  for (const L of leos) { const a = areaOf(L.shape); A += a; for (let i = 0; i < 3; i++) c[i] += L.center[i] * (a || 0); }
  if (A > 0) for (let i = 0; i < 3; i++) c[i] /= A;
  else { for (let i = 0; i < 3; i++) c[i] = leos.reduce((s, L) => s + L.center[i], 0) / leos.length; }
  return { center: c, area: A, shape: leos.length === 1 ? leos[0].shape : null, count: leos.length };
}

// ------------------------------------------------------------------ armatür örneği → ışık

const mulR = (R, s, v) => {
  const x = v[0], y = v[1] * s, z = v[2];
  return [R[0] * x + R[1] * y + R[2] * z, R[3] * x + R[4] * y + R[5] * z, R[6] * x + R[7] * y + R[8] * z];
};
/** −0 → 0 (JSON gidiş-dönüşünde −0 kaybolur; kanonik değer) */
const nz = (v) => v.map((x) => (x === 0 ? 0 : x));
const norm = (v) => { const l = Math.hypot(...v); return l > 0 ? v.map((x) => x / l) : v; };
const cross3 = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
/** Dünya (m, Z yukarı) → sahne (m, Y yukarı) */
export function worldMToScene(p, { unitM = 0.001, origin = [0, 0, 0] } = {}) {
  return nz(zUpToYUp([p[0] - origin[0] * unitM, p[1] - origin[1] * unitM, p[2] - origin[2] * unitM]));
}

/**
 * Tek armatür örneği → vcrender/1 ışığı + üst veri.
 * @param {object} inst illum.js armatür örneği (x, y, z m; rotZ, tilt, roll rad; s; fluxScale) — {dim?, group?, ref?, uid?, id?} isteğe bağlı
 * @param {object} [type] armatür tipi (inst.type yoksa) — {id, name?, ph, fluxScale?, lampSet?, c0?, hash?, mesh?: L3D ağı}
 * @param {object} [o]
 * @param {number} [o.unitM=0.001] çizim birimi → m (sahne orijini çizim biriminde) @param {number[]} [o.origin=[0,0,0]]
 * @param {'auto'|'point'|'spot'} [o.mode='auto'] @param {'auto'|'peak'|'axial'|'flux'} [o.intensity='auto']
 * @param {number} [o.dim] kısma 0…1 (yoksa inst.dim, o da yoksa 1)
 * @param {string} [o.id] ışık kimliği (yoksa 'pl:' + ref ya da sıra)
 * @param {boolean} [o.l3d=true] tipte L3D ağı varsa ışık konumunu ışık yayan nesnelerin merkezine taşı
 * @returns {{light: object, meta: object, warnings: string[]}}
 */
export function photoLightFromInstance(inst, type = null, o = {}) {
  const ty = inst?.type || type;
  const warnings = [];
  const prep = prepareInstance(inst, ty, { MF: 1 });
  const ph = ty.ph;
  const stats = distributionStats(ph);
  const ap = punctualApprox(ph, { mode: o.mode || 'auto', intensity: o.intensity || 'auto', stats });
  const k = prep.k;
  if (!(k > 0)) warnings.push(t('"{name}": ışık çarpanı sıfır (akı ölçeği, lamba seti ya da TILT); ışık kapalı', { name: ty.name || ty.id || '' }));
  const R = prep.R, s = prep.s;
  // konum: ekleme noktası (+ L3D ışık yayan nesne merkezi)
  let pW = [inst.x, inst.y, inst.z];
  let emit = null;
  if (o.l3d !== false && ty.mesh) {
    emit = l3dEmitter(ty.mesh);
    if (emit) { const d = mulR(R, s, emit.center); pW = [pW[0] + d[0], pW[1] + d[1], pW[2] + d[2]]; } else warnings.push(t('"{name}": L3D ağında ışık yayan nesne yok; ışık ekleme noktasında', { name: ty.name || ty.id || '' }));
  }
  // eksenler (dünya, Z yukarı): nadir = R·S·(0,0,−1), C0 = R·S·(1,0,0)
  const nadirW = norm(mulR(R, s, [0, 0, -1]));
  const c0W = norm(mulR(R, s, [1, 0, 0]));
  const conv = { unitM: +o.unitM > 0 ? +o.unitM : 0.001, origin: Array.isArray(o.origin) ? o.origin : [0, 0, 0] };
  const direction = nz(zUpToYUp(nadirW));
  // ışık düğümü dönüşü (glTF): yerel −Z = ışık ekseni, yerel +X = C0; aynalı eklemede C90 yerel −Y'dir (meta.mirror)
  const Zn = zUpToYUp(nadirW.map((v) => -v)), Xn = zUpToYUp(c0W);
  const rotation = nz(quatFromBasis(Xn, cross3(Zn, Xn), Zn));
  const dimIn = o.dim ?? inst.dim;
  const dim = Number.isFinite(+dimIn) && dimIn !== '' && dimIn != null ? clamp(+dimIn, 0, 1) : 1;
  const ref = inst.ref ?? inst.uid ?? inst.e?.uid ?? null;
  const id = o.id || (ref != null ? `pl:${ref}` : null);
  const cct = Number.isFinite(+o.cct) && +o.cct > 0 ? +o.cct : cctFromPhotometry(ph);
  const light = {
    id: id || 'pl:1', name: String(ty.name || ty.id || '').slice(0, 80), type: ap.type, color: [1, 1, 1],
    intensity: ap.intensity * k, dim,
    translation: worldMToScene(pW, conv), direction,
    group: inst.group != null && String(inst.group) !== '' ? String(inst.group) : null,
    ref: ref != null ? String(ref) : null,
  };
  if (cct) light.cct = cct;
  if (ap.spot) light.spot = { ...ap.spot };
  const meta = {
    source: 'photolights', typeId: String(ty.id ?? ''), profile: ty.hash || (ty.id != null ? `type:${ty.id}` : null), file: ty.file || ph.fileName || '',
    scale: k, flux: stats.flux * k, peak: stats.Imax * k, approx: ap.approx, reason: ap.reason,
    beamDeg: 2 * stats.beamHalf, fieldDeg: 2 * stats.fieldHalf, upward: stats.upward,
    rotation, mirror: s < 0,
    ...(emit ? { emit: { area: emit.area, count: emit.count, shape: emit.shape } } : {}),
  };
  if (ph.absolute) meta.absolute = true;
  const lamp = lampSetFlux(ph, ty.lampSet ?? 0);
  if (lamp.flux > 0) meta.lampFlux = lamp.flux * (ty.fluxScale ?? 1) * (inst.fluxScale ?? 1);
  return { light, meta, warnings };
}

/**
 * Armatür örnekleri → ışıklar. Tipler inst.type ya da inst.typeId ile çözülür (Map, dizi ya da nesne).
 * Kimlik: ref (armatür UID'si) varsa 'pl:<ref>', yoksa 'pl:<sıra>'; yinelenen kimliğe '_' eklenir.
 * @returns {{lights: object[], meta: Record<string, object>, warnings: string[], skipped: number}}
 */
export function photoLightsFromInstances(instances, types = null, o = {}) {
  const get = types instanceof Map ? (id) => types.get(id) : Array.isArray(types) ? (id) => types.find((x) => x.id === id) : (id) => types?.[id];
  const lights = [], meta = {}, warnings = [];
  const seen = new Set();
  let skipped = 0, i = 0;
  for (const inst of instances || []) {
    i++;
    const ty = inst?.type || get(inst?.typeId);
    if (!ty?.ph) { skipped++; warnings.push(t('Armatür {n}: tip ya da fotometri yok; ışık üretilmedi', { n: i })); continue; }
    let r;
    try { r = photoLightFromInstance(inst, ty, { ...o, id: undefined }); } catch (err) { skipped++; warnings.push(t('Armatür {n}: {message}', { n: i, message: err.message })); continue; }
    let id = r.light.ref != null ? `pl:${r.light.ref}` : `pl:${i}`;
    while (seen.has(id)) id += '_';
    seen.add(id);
    r.light.id = id;
    lights.push(r.light);
    meta[id] = r.meta;
    for (const w of r.warnings) if (!warnings.includes(w)) warnings.push(w);
  }
  return { lights, meta, warnings, skipped };
}

/**
 * Üretilen ışıkları sahneye yazar: önceki fotometrik ışıklar (extras.photolights'ta kayıtlı kimlikler) çıkarılır, yenileri
 * eklenir. Aynı kimlikli eski ışığın kullanıcı ayarları (dim, group, name) `keep` ile korunur. Kullanıcının elle eklediği
 * ışıklara dokunulmaz. Sahne yerinde değişir ve döner.
 * @param {object} S vcrender/1 @param {{lights, meta}} res photoLightsFromInstances çıktısı
 * @param {{keep?: boolean}} [o]
 */
export function applyPhotoLights(S, res, { keep = true } = {}) {
  S.extras = S.extras && typeof S.extras === 'object' ? S.extras : {};
  const prevMeta = S.extras[EXTRAS_KEY] && typeof S.extras[EXTRAS_KEY] === 'object' ? S.extras[EXTRAS_KEY] : {};
  const prev = new Map();
  const others = [];
  for (const L of S.lights || []) { if (Object.prototype.hasOwnProperty.call(prevMeta, L.id)) prev.set(L.id, L); else others.push(L); }
  const taken = new Set(others.map((L) => L.id));
  const meta = {};
  const added = [];
  for (const L0 of res?.lights || []) {
    const L = { ...L0 };
    const old = prev.get(L.id);
    if (keep && old) {
      if (old.dim != null) L.dim = old.dim;
      if (old.group != null) L.group = old.group;
      if (old.name) L.name = old.name;
    }
    const m = res.meta?.[L0.id];
    while (taken.has(L.id)) L.id += '_';
    taken.add(L.id);
    added.push(L);
    if (m) meta[L.id] = m;
  }
  S.lights = [...others, ...added];
  S.extras[EXTRAS_KEY] = meta;
  return S;
}

// ------------------------------------------------------------------ dosyadan doğrudan

/**
 * Fotometri metninden (EULUMDAT / IES) tek ışık: konum `at` (m, Z yukarı), ışık ekseni aşağı (nadir), C0 dünya +X.
 * Hızlı önizleme ve sınama içindir.
 * @param {string} text @param {string} [name] @param {{at?: number[], fluxScale?: number, dim?: number} & object} [o]
 */
export function photoLightFromText(text, name = '', o = {}) {
  const ph = parsePhotometryEx(text, name);
  const at = Array.isArray(o.at) ? o.at : [0, 0, 0];
  const type = { id: name || 'ph', name: ph.info?.lumName || name, ph, fluxScale: +o.fluxScale > 0 ? +o.fluxScale : 1 };
  return photoLightFromInstance({ x: at[0], y: at[1], z: at[2], rotZ: 0, tilt: 0, roll: 0, s: 1, dim: o.dim }, type, { unitM: 1, ...o });
}

/** Işın / alan açısı (tam açı, derece) — rapor için */
export function beamFieldAngles(ph) {
  const s = distributionStats(ph);
  return { beam: 2 * s.beamHalf, field: 2 * s.fieldHalf, beamMin: 2 * s.beamHalfMin, beamMax: 2 * s.beamHalfMax };
}
