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
import { LIMITS } from './scene.js';

const D2R = Math.PI / 180;
const FOUR_PI = 4 * Math.PI;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

/** Eşikler (spot yaklaşığı seçimi) */
export const SPOT_RULES = Object.freeze({ maxUpward: 0.05, maxPeakGamma: 30, maxFieldHalf: 85, beam: 0.5, field: 0.1 });
/** Sahne extras anahtarı: ışık kimliği → fotometrik üst veri */
export const EXTRAS_KEY = 'photolights';
/** Fotometrik ışık kimliği öneki (ayrılmış: extras kaybolursa ışıklar bu önekle tanınır) */
export const ID_PREFIX = 'pl:';
/** extras.photolights biçim sürümü */
export const EXTRAS_VERSION = 2;
const ID_MAX = 64;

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
 * Açılar derece. Işın / alan yarı açısı her C düzleminde düzlemin tepe şiddetinin γ'sından dışa doğru şiddetin eşiğin
 * altına ilk düştüğü açıdır (doğrusal enterpolasyon); eşiğe hiç düşmezse 180°, düzlem eşiğe hiç ulaşmazsa 0.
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
  // Eşik kesişimi: düzlemin tepe şiddetinden (argmax) dışa doğru ilk düşüş — eksen şiddeti eşiğin altında kalan
  // eksen dışı tepeli dağılımlarda da ışın kenarı tepenin dış yanında ölçülür (CIE 121 / IES RP-16: %50 · I_max).
  // Düzlem eşiğe hiç ulaşmıyorsa 0; tepeden sonra eşiğin altına hiç düşmüyorsa 180°.
  const cross = (v, thr) => {
    let jm = 0;
    for (let j = 1; j <= nG; j++) if (v[j] > v[jm] + 1e-12) jm = j;
    if (!(v[jm] >= thr)) return 0;
    for (let j = jm + 1; j <= nG; j++) {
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

const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
/** 6 anlamlı haneye yuvarlar (sahne üst verisi için; −0 → 0) */
const r6 = (v) => { const x = +(+v).toPrecision(6); return x === 0 || !Number.isFinite(x) ? 0 : x; };
/**
 * C0 açısının başvuru ekseni (sahne, Y yukarı): sahne +X'in ışık eksenine dik izdüşümü; eksen +X'e yakınsa (|d_x| > 0,9)
 * sahne −Z'nin izdüşümü. Yalnız ışık yönünden türetilir; böylece düğüm dönüşü tek açıyla saklanabilir.
 */
export function c0Reference(direction) {
  const d = norm(direction);
  const base = Math.abs(d[0]) > 0.9 ? [0, 0, -1] : [1, 0, 0];
  const p = dot3(base, d);
  return norm([base[0] - p * d[0], base[1] - p * d[1], base[2] - p * d[2]]);
}
/** C0 yönünün (sahne) başvuru eksenine göre ışık ekseni çevresindeki açısı [°], 1e-4°'ye yuvarlanmış */
export function c0AngleDeg(direction, c0) {
  const d = norm(direction), ref = c0Reference(d), b = cross3(d, ref);
  const a = Math.round((Math.atan2(dot3(c0, b), dot3(c0, ref)) / D2R) * 1e4) / 1e4;
  return a === 0 || a === -180 ? Math.abs(a) : a;
}
/** Işık düğümü dördeyi (glTF) ışık yönü ve C0 açısından: yerel −Z = ışık ekseni, yerel +X = C0 */
export function rotationFromDirection(direction, aDeg = 0) {
  const d = norm(direction), ref = c0Reference(d), b = cross3(d, ref);
  const a = (+aDeg || 0) * D2R, ca = Math.cos(a), sa = Math.sin(a);
  const X = [ca * ref[0] + sa * b[0], ca * ref[1] + sa * b[1], ca * ref[2] + sa * b[2]];
  const Zn = d.map((v) => -v);
  return nz(quatFromBasis(X, cross3(Zn, X), Zn));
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
    scale: k, flux: stats.flux * k, peak: stats.Imax * k, flux1: stats.flux, peak1: stats.Imax, approx: ap.approx, reason: ap.reason,
    beamDeg: 2 * stats.beamHalf, fieldDeg: 2 * stats.fieldHalf, upward: stats.upward,
    rotation, c0Deg: c0AngleDeg(direction, Xn), mirror: s < 0,
    ...(emit ? { emit: { area: emit.area, count: emit.count, shape: emit.shape } } : {}),
  };
  if (ph.absolute) meta.absolute = true;
  const lamp = lampSetFlux(ph, ty.lampSet ?? 0);
  if (lamp.flux > 0) meta.lampFlux = lamp.flux * (ty.fluxScale ?? 1) * (inst.fluxScale ?? 1);
  // üretilen (çizimden gelen) değerler: yeniden üretimde kullanıcının render sahnesindeki düzenlemesini ayırt etmek için
  meta.gen = { dim: light.dim, group: light.group, name: light.name, fs: Number.isFinite(+inst.fluxScale) ? +inst.fluxScale : 1 };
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
    // kimlik ≤ 64 karakter (scene.js normLight kimliği 64'te keser; extras anahtarıyla eşleşmeli)
    let id = (r.light.ref != null ? `pl:${r.light.ref}` : `pl:${i}`).slice(0, ID_MAX - 8);
    while (seen.has(id)) id += '_';
    seen.add(id);
    r.light.id = id;
    lights.push(r.light);
    meta[id] = r.meta;
    for (const w of r.warnings) if (!warnings.includes(w)) warnings.push(w);
  }
  return { lights, meta, warnings, skipped };
}

// ------------------------------------------------------------------ sahneye yazma (extras.photolights, sıkıştırılmış)
//
// extras.photolights = {v: 2, types: [tip kaydı], lights: {kimlik: ışık kaydı}, truncated?: true}
//   tip kaydı (ortak, k = 1):  {typeId, profile, file, n (üretilen ad), k (ilk ışığın çarpanı), flux1, peak1, approx, reason,
//                               beamDeg, fieldDeg, upward, absolute?, lampFlux1?, emit?}
//   (nogen: true → ışık kayıtlarında d / g yok; truncated: true → ışık tablosu yok)
//   ışık kaydı (yalnız farklar): {t: tip sırası, k? (tipinkinden farklıysa), a? (C0 açısı °, ≠ 0), m? (ayna 1), f? (örnek akı
//                               ölçeği ≠ 1), d? (üretilen kısma ≠ 1), g? (üretilen grup)}
// Sayılar 6 anlamlı haneye yuvarlanır. Düğüm dönüşü ışık yönü + C0 açısından yeniden kurulur (rotationFromDirection).
// Sahnenin bütün extras'ı LIMITS.extrasChars'ı (scene.js plain) aşarsa normalizeScene bütün extras'ı atar; bunu önlemek için
// sırayla üretim değerleri (nogen), ışık tablosu (truncated: true; ışıklar ID_PREFIX ile tanınır) bırakılır; o da yetmezse
// fotometrik üst veri yazılmaz. Her adımda uyarı verilir.

const TYPE_FIELDS = ['approx', 'reason', 'beamDeg', 'fieldDeg', 'upward'];

function typeRecord(m, L0) {
  const k = +m.scale || 0;
  const rec = {
    typeId: String(m.typeId ?? ''), profile: m.profile ?? null, file: String(m.file ?? ''), n: String(L0.name ?? ''), k: r6(k),
    flux1: r6(m.flux1 ?? (k > 0 ? m.flux / k : 0)), peak1: r6(m.peak1 ?? (k > 0 ? m.peak / k : 0)),
  };
  for (const f of TYPE_FIELDS) rec[f] = typeof m[f] === 'number' ? r6(m[f]) : (m[f] ?? null);
  if (m.absolute) rec.absolute = true;
  const fs = Number.isFinite(+m.gen?.fs) && +m.gen.fs > 0 ? +m.gen.fs : 1;
  if (+m.lampFlux > 0) rec.lampFlux1 = r6(m.lampFlux / fs);
  if (m.emit) rec.emit = { area: r6(m.emit.area), count: m.emit.count | 0, shape: m.emit.shape ?? null };
  return rec;
}

/** Kayıtlı (önceki) fotometrik ışık bilgisi: {ids: Set|null (null → önekle tanı), recs, types} */
function storedPhoto(S) {
  const x = S?.extras?.[EXTRAS_KEY];
  if (!x || typeof x !== 'object' || x.v !== EXTRAS_VERSION) return { ids: null, recs: {}, types: [], nogen: true };
  const recs = x.lights && typeof x.lights === 'object' && !x.truncated ? x.lights : null;
  return { ids: recs ? new Set(Object.keys(recs)) : null, recs: recs || {}, types: Array.isArray(x.types) ? x.types : [], nogen: !!x.nogen };
}
const genOf = (rec, types) => ({ dim: rec.d ?? 1, group: rec.g ?? null, name: types[rec.t]?.n ?? '' });

/**
 * Üretilen ışıkları sahneye yazar: önceki fotometrik ışıklar çıkarılır, yenileri eklenir. Önceki fotometrik ışıklar
 * extras.photolights'taki kimliklerdir; bu tablo yoksa (extras kaybolmuş ya da kırpılmış) `pl:` önekli ışıklardır.
 * `keep` (varsayılan) ile eski ışığın dim / group / name değeri yalnız kullanıcı render sahnesinde değiştirdiyse (kayıtlı
 * üretim değerinden farklıysa) korunur; değilse çizimden gelen yeni değer yazılır. Kullanıcının elle eklediği ışıklara
 * dokunulmaz. Işık sayısı LIMITS.lights ile sınırlıdır (fazlası eklenmez, uyarı verilir). Sahne yerinde değişir ve döner.
 * @param {object} S vcrender/1 @param {{lights, meta, warnings?}} res photoLightsFromInstances çıktısı
 * @param {{keep?: boolean, warnings?: string[]}} [o] uyarılar o.warnings'e, yoksa res.warnings'e eklenir
 */
export function applyPhotoLights(S, res, { keep = true, warnings = null } = {}) {
  const warn = Array.isArray(warnings) ? warnings : Array.isArray(res?.warnings) ? res.warnings : [];
  S.extras = S.extras && typeof S.extras === 'object' ? S.extras : {};
  const st = storedPhoto(S);
  const isPrev = (L) => (st.ids ? st.ids.has(L?.id) : String(L?.id ?? '').startsWith(ID_PREFIX));
  const prev = new Map();
  const others = [];
  for (const L of S.lights || []) { if (isPrev(L)) prev.set(L.id, L); else others.push(L); }
  const taken = new Set(others.map((L) => L.id));
  const room = Math.max(0, LIMITS.lights - others.length);
  const types = [], typeIdx = new Map(), recs = {};
  const added = [];
  const src = res?.lights || [];
  if (src.length > room) warn.push(t('Işık sınırı ({max}) aşıldı; {n} armatür ışığı eklenmedi', { max: LIMITS.lights, n: src.length - room }));
  for (const L0 of src.slice(0, room)) {
    const L = { ...L0 };
    while (taken.has(L.id)) L.id += '_';
    taken.add(L.id);
    const old = prev.get(L.id), oldRec = st.recs[L.id];
    if (keep && old && oldRec && !st.nogen) {
      const g = genOf(oldRec, st.types);
      if (old.dim != null && Math.abs(old.dim - g.dim) > 1e-6) L.dim = old.dim;
      if ((old.group ?? null) !== g.group) L.group = old.group ?? null;
      if ((old.name ?? '') !== g.name) L.name = old.name ?? '';
    }
    added.push(L);
    const m = res.meta?.[L0.id];
    const rec = {};
    if (m) {
      const tr = typeRecord(m, L0);
      const key = JSON.stringify({ ...tr, k: 0 });
      let ti = typeIdx.get(key);
      if (ti == null) { ti = types.length; types.push(tr); typeIdx.set(key, ti); }
      rec.t = ti;
      const k = r6(m.scale);
      if (k !== types[ti].k) rec.k = k;
      const a = Number.isFinite(m.c0Deg) ? m.c0Deg : 0;
      if (a !== 0) rec.a = a;
      if (m.mirror) rec.m = 1;
      if (Number.isFinite(+m.gen?.fs) && +m.gen.fs !== 1) rec.f = r6(m.gen.fs);
    }
    if ((L0.dim ?? 1) !== 1) rec.d = r6(L0.dim);
    if (L0.group != null) rec.g = String(L0.group);
    recs[L.id] = rec;
  }
  S.lights = [...others, ...added];
  S.extras[EXTRAS_KEY] = { v: EXTRAS_VERSION, types, lights: recs };
  const size = () => { try { return JSON.stringify(S.extras).length; } catch { return Infinity; } };
  if (size() > LIMITS.extrasChars) {
    // 1. adım: üretim değerleri (d, g) bırakılır — düğüm dönüşü ve ölçek kalır; yeniden üretimde çizim değerleri yazılır
    for (const r of Object.values(recs)) { delete r.d; delete r.g; }
    S.extras[EXTRAS_KEY] = { v: EXTRAS_VERSION, types, lights: recs, nogen: true };
    warn.push(t('Fotometrik ışık üst verisi büyük; üretim değerleri saklanmadı (yeniden üretimde çizimdeki kısma ve grup yazılır)'));
  }
  if (size() > LIMITS.extrasChars) {
    S.extras[EXTRAS_KEY] = { v: EXTRAS_VERSION, types, lights: {}, truncated: true };
    warn.push(t('Fotometrik ışık üst verisi sahne ek alanı sınırını aşıyor; ışık başına üst veri yazılmadı'));
    if (size() > LIMITS.extrasChars) {
      delete S.extras[EXTRAS_KEY];
      warn.push(t('Fotometrik ışık üst verisi yazılmadı (sahne ek alanı dolu)'));
    }
  }
  return S;
}

/**
 * Sahnede kayıtlı bir fotometrik ışığın üst verisi (extras.photolights'tan açılmış): {typeId, profile, file, scale, flux,
 * peak, lampFlux?, approx, reason, beamDeg, fieldDeg, upward, rotation, c0Deg, mirror, emit?, absolute?, gen} ya da null.
 */
export function photoLightMeta(S, id) {
  const st = storedPhoto(S);
  const rec = st.recs[id];
  const L = (S?.lights || []).find((x) => x.id === id);
  if (!rec || !L) return null;
  const ty = st.types[rec.t];
  const gen = st.nogen ? null : genOf(rec, st.types);
  if (!ty) return { gen };
  const k = rec.k ?? ty.k;
  const a = rec.a ?? 0;
  const out = {
    source: 'photolights', typeId: ty.typeId, profile: ty.profile, file: ty.file, scale: k, flux: ty.flux1 * k, peak: ty.peak1 * k,
    approx: ty.approx, reason: ty.reason, beamDeg: ty.beamDeg, fieldDeg: ty.fieldDeg, upward: ty.upward,
    rotation: rotationFromDirection(L.direction, a), c0Deg: a, mirror: rec.m === 1, gen,
  };
  if (ty.lampFlux1 > 0) out.lampFlux = ty.lampFlux1 * (rec.f ?? 1);
  if (ty.emit) out.emit = { ...ty.emit };
  if (ty.absolute) out.absolute = true;
  return out;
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
