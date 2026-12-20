// Render malzeme ve ışık rengi kütüphanesi vcmat/1 (saf, DOM'suz, motordan bağımsız). Belge: docs/features/materials.md
//
// Malzeme modeli glTF 2.0 metallic-roughness (ISO/IEC 12113:2022 §3.9.2) + KHR_materials_ior, KHR_materials_transmission,
// KHR_materials_clearcoat, KHR_materials_emissive_strength:
//   {id, name, category, role?, baseColor: [r, g, b] (doğrusal sRGB, 0…1), alpha, metallic, roughness, ior, transmission,
//    clearcoat, clearcoatRoughness, emissive: [r, g, b] (doğrusal), emissiveStrength, emissiveCct?, maps?, note?, builtin?}
//
// Yansıtma katsayısı ρ (radyozite / oda hesabının Lambert ρ'su) ile baseColor arasındaki bağ:
//   ρ = Y(baseColor) · (1 − metallic) · (1 − transmission)
//   Y(c) = 0,2126·R + 0,7152·G + 0,0722·B   doğrusal sRGB → CIE 1931 Y (D65; IEC 61966-2-1:1999 §5.2 / ITU-R BT.709-6 Tablo 3)
// Difüz malzemede (metallic = 0, transmission = 0) ρ = Y(baseColor). Ters dönüşüm baseColorFromRho(ρ, ton) tonu Y = ρ olacak
// biçimde ölçekler; bir kanal 1'i aşarsa renk aynı Y'yi koruyarak griye doğru doygunluk kaybeder. glTF dielektrik modelindeki
// Fresnel aynasal katmanı (ior 1,5 → F0 ≈ 0,04) ρ'ya katılmaz: radyozite yüzeyleri tam yayıcı (Lambert) kabul eder.
//
// Işık rengi (ilişkili renk sıcaklığı, CCT): Planck eğrisi kromatikliği Krystek (1985) rasyonel yaklaşımıyla CIE 1960 (u, v)
// düzleminde hesaplanır (1000–15 000 K, |Δuv| < 1e-4; CIE 15:2018 §9.5 c2 = 1,4388e-2 m·K kabulüyle tutarlı — madde no.
// doğrulanmalı), x = 3u / (2u − 8v + 4), y = 2v / (2u − 8v + 4). xyY → XYZ → doğrusal sRGB (IEC 61966-2-1 matrisi).
// Ters yön (xy → CCT) Planck eğrisine en yakın noktanın mired ekseninde altın oran aramasıyla bulunur (Duv işaretli).
//
// EN 12464-1:2021 yararlı yansıtma aralıkları (2011 baskısı §4.2.2 ile aynı değerler; 2021 madde numarası doğrulanmalı):
//   tavan 0,7–0,9 · duvar 0,5–0,8 · zemin 0,2–0,4 · çalışma yüzeyi / büyük nesneler 0,2–0,7 (doğrulanmalı)
//
// Atama (proje başına, render sahnesinin materials alanında; src/render/scene.js bu alanı olduğu gibi saklar):
//   bellekte {v: 1, library: {id: malzeme}, assign: {objects: {uid: id}, blocks: {blokAdı: id}, layers: [{pattern, mat, role?}],
//    default: id | null}}; kalıcı biçimde nesne atamaları malzemeye göre gruplanır: assign.objectsByMat: {id: [uid, …]} (yer
//   kazancı ≈ 2×; eski assign.objects {uid: id} biçimi de okunur). Render sahnesi bu alanı en çok SCENE_CHARS (200 000) karakter
//   JSON olarak saklar (src/render/scene.js LIMITS.extrasChars; aşılırsa alan kayıtta boşalır) — bu yüzden her işleme
//   fitsScene() ile denetlenir ve sığmayan değişiklik reddedilir.
// Öncelik: nesne (uid; blok içindeyse eklemenin uid'si) > blok (blok adı) > katman deseni (sıradaki ilk eşleşen; * ve ?,
// büyük/küçük harf duyarsız; blok içindeki 0 katmanı eklemenin katmanını alır) > proje varsayılanı > yerleşik varsayılan.
import { t, N_ } from '../i18n.js';
import LIB from '../../data/render/materials.json' with { type: 'json' };
import { LIMITS as SCENE_LIMITS } from './scene.js';

export const FORMAT = 'vcmat';
export const VERSION = 1;
export const LIMITS = Object.freeze({ materials: 2048, objects: 20_000, blocks: 20_000, layers: 1024, id: 64, name: 80, pattern: 255, note: 400 });
export const FALLBACK_ID = 'varsayilan-gri';
/** Render sahnesinin materials alanı için JSON karakter sınırı (scene.js plain(); aşılırsa alan kayıtta {} olur) */
export const SCENE_CHARS = SCENE_LIMITS.extrasChars;
export const ROLES = ['ceiling', 'wall', 'floor', 'work', 'object'];
export const MAP_KEYS = ['baseColor', 'normal', 'roughness', 'metallic', 'emissive'];
export const CATEGORIES = ['yapi', 'zemin', 'mobilya', 'dis', 'elektrik', 'kablo', 'cam', 'isik', 'kullanici'];

/** Rol adları (arayüz) */
export const ROLE_LABELS = Object.freeze({ ceiling: N_('Tavan'), wall: N_('Duvar'), floor: N_('Zemin'), work: N_('Çalışma yüzeyi / büyük nesne'), object: N_('Nesne') });
/** Kategori adları (arayüz) */
export const CATEGORY_LABELS = Object.freeze({
  yapi: N_('Yapı yüzeyleri'), zemin: N_('Zemin kaplamaları'), mobilya: N_('Mobilya'), dis: N_('Dış alan'), elektrik: N_('Elektrik donanımı'),
  kablo: N_('Kablo ve iletken'), cam: N_('Cam ve difüzör'), isik: N_('Işıyan yüzeyler'), kullanici: N_('Kullanıcı malzemeleri'),
});
/**
 * Yerleşik kütüphane adları (data/render/materials.json ile eşit tutulur; tests/materials.test.js denetler). Arayüz t(ad) ile çevirir.
 */
export const BUILTIN_NAMES = Object.freeze([
  N_('Varsayılan gri (yerleşik)'),
  N_('Beyaz plastik boya (duvar / tavan)'), N_('Beyaz sıva tavan'), N_('Akustik tavan karosu (açık)'), N_('Alçıpan, boyalı beyaz'),
  N_('Açık gri duvar boyası'), N_('Brüt beton'), N_('Seramik karo (açık)'), N_('Epoksi zemin kaplaması (gri)'), N_('PVC zemin kaplaması (orta gri)'),
  N_('Ahşap parke (açık)'), N_('Halı (koyu gri)'), N_('Çalışma masası yüzeyi (açık)'), N_('Asfalt (kuru)'), N_('Çim'),
  N_('Pano gövdesi, toz boya (açık gri)'), N_('Pano kapağı, toz boya (koyu gri)'), N_('Galvanizli çelik (kablo tavası, profil)'),
  N_('Paslanmaz çelik (fırçalanmış)'), N_('Bakır bara'), N_('Kalaylı bakır'), N_('Alüminyum (bara, armatür gövdesi)'), N_('Pirinç (klemens, rakor)'),
  N_('Kablo kılıfı, PVC (siyah)'), N_('Kablo kılıfı, PVC (gri)'), N_('İletken yalıtımı (kahverengi, L1)'), N_('İletken yalıtımı (siyah, L2)'),
  N_('İletken yalıtımı (gri, L3)'), N_('İletken yalıtımı (açık mavi, N)'), N_('İletken yalıtımı (yeşil-sarı, PE)'), N_('Beyaz plastik (priz, anahtar)'),
  N_('Kauçuk / conta (siyah)'), N_('Şeffaf cam'), N_('Opal difüzör (PMMA / PC)'), N_('LED panel yüzeyi (ışıyan, 4000 K)'),
  N_('Acil çıkış levhası (ışıyan, yeşil — yaklaşık)'),
  N_('Sıcak beyaz LED'), N_('Beyaz LED'), N_('Nötr beyaz LED'), N_('Soğuk beyaz LED'), N_('Gün ışığı beyazı LED'), N_('Halojen akkor lamba (yaklaşık)'),
  N_('Yüksek basınçlı sodyum (yaklaşık; Planck eğrisinden sapar)'), N_('Metal halojenür (yaklaşık)'),
]);

const isObj = (o) => !!o && typeof o === 'object' && !Array.isArray(o);
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const num = (v, d) => (v !== '' && v != null && typeof v !== 'boolean' && Number.isFinite(+v) ? +v : d);
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const clamp01 = (v) => clamp(v, 0, 1);
const str = (s, n) => String(s ?? '').slice(0, n);
// Nesne anahtarı olarak tehlikeli adlar: '__proto__' atanırsa nesnenin prototipini değiştirir (JSON.parse onu öz anahtar yapar)
const RESERVED = new Set(['__proto__', 'constructor', 'prototype']);
const okId = (s) => typeof s === 'string' && s.trim() !== '' && s.length <= LIMITS.id && !RESERVED.has(s) && !RESERVED.has(s.trim());
/** Atama anahtarı (uid / blok adı): boş olmayan, ≤ 255 karakter, '__proto__' değil */
const okKey = (k) => typeof k === 'string' && k !== '' && k.length <= 255 && k !== '__proto__';

// ------------------------------------------------------------------ renk

/** sRGB aktarım işlevi → doğrusal (IEC 61966-2-1:1999 §5.2) */
export function srgbToLinear(c) { c = clamp01(+c); return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }
/** doğrusal → sRGB aktarım işlevi (IEC 61966-2-1:1999 §5.3) */
export function linearToSrgb(c) { c = clamp01(+c); return c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055; }
/** '#rrggbb' / '#rgb' → doğrusal [r, g, b] ya da null */
export function hexToLinear(hex) {
  let s = String(hex ?? '').trim().replace(/^#/, '');
  if (/^[0-9a-f]{3}$/i.test(s)) s = s.split('').map((c) => c + c).join('');
  if (!/^[0-9a-f]{6}$/i.test(s)) return null;
  return [0, 2, 4].map((i) => srgbToLinear(parseInt(s.slice(i, i + 2), 16) / 255));
}
/** doğrusal [r, g, b] → '#rrggbb' */
export function linearToHex(rgb) {
  return '#' + rgb.slice(0, 3).map((c) => Math.round(linearToSrgb(c) * 255).toString(16).padStart(2, '0')).join('');
}
/** Doğrusal sRGB ağırlıkları (BT.709 / sRGB birincilleri, D65): Y satırı; toplamı tam 1 */
export const Y_WEIGHTS = Object.freeze([0.2126, 0.7152, 0.0722]);
/** Bağıl parlaklık Y (doğrusal sRGB) */
export function luminanceY(rgb) { return Y_WEIGHTS[0] * rgb[0] + Y_WEIGHTS[1] * rgb[1] + Y_WEIGHTS[2] * rgb[2]; }

/**
 * Yansıtma katsayısından baseColor: ton (doğrusal; verilmezse nötr gri) Y = ρ olacak biçimde ölçeklenir. Bir kanal 1'i aşarsa
 * renk Y korunarak griye doğru karıştırılır (c = ρ + k·(c − ρ), k en büyük kanal 1 olacak biçimde).
 */
export function baseColorFromRho(rho, tint = null) {
  rho = clamp01(num(rho, 0));
  const tt = Array.isArray(tint) && tint.length >= 3 && tint.slice(0, 3).every((v) => Number.isFinite(+v) && +v >= 0) ? tint.slice(0, 3).map(Number) : [1, 1, 1];
  const y = luminanceY(tt);
  if (!(y > 0) || rho === 0) return [rho, rho, rho];
  let c = tt.map((v) => (v * rho) / y);
  const mx = Math.max(...c);
  if (mx > 1) { const k = (1 - rho) / (mx - rho); c = c.map((v) => rho + k * (v - rho)); }
  return c.map(clamp01);
}
/** Difüz ρ (Lambert) — bkz. dosya başı. Metal ve geçirgen kısım difüz yansıtmaya katılmaz. */
export function rhoFromBaseColor(baseColor, { metallic = 0, transmission = 0 } = {}) {
  return luminanceY(baseColor) * (1 - clamp01(num(metallic, 0))) * (1 - clamp01(num(transmission, 0)));
}
/**
 * Malzemenin yansıtma özeti: {rho (difüz, radyozite için), specular (metal aynasal yansıtma ≈ Y(F0)·metallic), lambertian}
 * lambertian = false: malzemenin yansıması ağırlıkla aynasal (metal) ya da geçirgen; Lambert ρ ile temsili zayıftır.
 */
export function reflectanceOf(mat) {
  const m = clamp01(num(mat?.metallic, 0)), tr = clamp01(num(mat?.transmission, 0));
  const bc = Array.isArray(mat?.baseColor) ? mat.baseColor : [0.5, 0.5, 0.5];
  const rho = rhoFromBaseColor(bc, { metallic: m, transmission: tr });
  return { rho, specular: luminanceY(bc) * m, transmission: tr * (1 - m), lambertian: m < 0.5 && tr < 0.5 };
}

// ------------------------------------------------------------------ CCT

export const CCT_RANGE = Object.freeze([1000, 15000]);
/** Planck eğrisi CIE 1960 (u, v) — Krystek (1985) */
export function planckUV(T) {
  T = clamp(num(T, 6500), CCT_RANGE[0], CCT_RANGE[1]);
  const u = (0.860117757 + 1.54118254e-4 * T + 1.28641212e-7 * T * T) / (1 + 8.42420235e-4 * T + 7.08145163e-7 * T * T);
  const v = (0.317398726 + 4.22806245e-5 * T + 4.20481691e-8 * T * T) / (1 - 2.89741816e-5 * T + 1.61456053e-7 * T * T);
  return [u, v];
}
export const uvToXy = ([u, v]) => { const d = 2 * u - 8 * v + 4; return [(3 * u) / d, (2 * v) / d]; };
export const xyToUv = ([x, y]) => { const d = -2 * x + 12 * y + 3; return [(4 * x) / d, (6 * y) / d]; };
/** Planck eğrisi CIE 1931 (x, y) */
export function planckXY(T) { return uvToXy(planckUV(T)); }
/** xyY → doğrusal sRGB (IEC 61966-2-1:1999 Ek: XYZ → RGB matrisi, D65) */
export function xyToLinearRgb([x, y], Y = 1) {
  if (!(y > 0)) return [0, 0, 0];
  const X = (x * Y) / y, Z = ((1 - x - y) * Y) / y;
  return [
    3.2404542 * X - 1.5371385 * Y - 0.4985314 * Z,
    -0.969266 * X + 1.8760108 * Y + 0.041556 * Z,
    0.0556434 * X - 0.2040259 * Y + 1.0572252 * Z,
  ];
}
/**
 * CCT → doğrusal sRGB ışık rengi. normalize 'max': en büyük kanal 1 (KHR_lights_punctual color, 0…1);
 * 'Y': Y = 1 (fotometrik şiddet korunur; kanallar 1'i aşabilir). Gamut dışı negatif kanallar 0'a kırpılır.
 * Dönüş: {color, xy, y}: y = Y(color) — 'max' renginde render şiddeti cd / y ile düzeltilirse fotometrik şiddet korunur.
 */
export function cctToRgb(T, { normalize = 'max' } = {}) {
  const xy = planckXY(T);
  let c = xyToLinearRgb(xy, 1).map((v) => Math.max(0, v));
  if (normalize === 'max') { const m = Math.max(...c); if (m > 0) c = c.map((v) => v / m); } else { const y = luminanceY(c); if (y > 0) c = c.map((v) => v / y); }
  return { color: c, xy, y: luminanceY(c) };
}
/**
 * xy → CCT: Planck eğrisine (u, v) düzleminde en yakın nokta, mired (10⁶/T) ekseninde altın oran araması.
 * Dönüş {cct, duv}: duv > 0 eğrinin üstü (yeşile doğru). Eğriden |duv| > 0,05 ise CCT tanımsız sayılır (CIE 15:2018; doğrulanmalı).
 */
export function xyToCct(xy) {
  const [u0, v0] = xyToUv(xy);
  const d2 = (mired) => { const [u, v] = planckUV(1e6 / mired); return (u - u0) ** 2 + (v - v0) ** 2; };
  let a = 1e6 / CCT_RANGE[1], b = 1e6 / CCT_RANGE[0];
  const g = (Math.sqrt(5) - 1) / 2;
  let c = b - g * (b - a), d = a + g * (b - a), fc = d2(c), fd = d2(d);
  for (let i = 0; i < 200 && b - a > 1e-9; i++) {
    if (fc < fd) { b = d; d = c; fd = fc; c = b - g * (b - a); fc = d2(c); } else { a = c; c = d; fc = fd; d = a + g * (b - a); fd = d2(d); }
  }
  const T = 1e6 / ((a + b) / 2);
  const [u, v] = planckUV(T);
  // işaret: eğrinin normali yönünde (T artarken eğri v'si önce artar sonra azalır); sapma noktası eğrinin "üstündeyse" pozitif
  const [u2, v2] = planckUV(T * 1.001);
  const tu = u2 - u, tv = v2 - v;
  const cross = tu * (v0 - v) - tv * (u0 - u);
  const dist = Math.hypot(u0 - u, v0 - v);
  return { cct: T, duv: cross <= 0 ? dist : -dist, valid: dist <= 0.05 };
}

// ------------------------------------------------------------------ EN 12464-1 aralıkları

/** EN 12464-1:2021 yararlı yansıtma aralıkları (bkz. dosya başı; madde no. doğrulanmalı) */
export const EN12464_RANGES = Object.freeze({
  ceiling: Object.freeze([0.7, 0.9]), wall: Object.freeze([0.5, 0.8]), floor: Object.freeze([0.2, 0.4]), work: Object.freeze([0.2, 0.7]),
});
/** Bir yüzey rolü için aralık uyarısı: null (uygun ya da rol aralıksız) | {code, role, rho, min, max, msg} */
export function checkReflectance(role, rho) {
  const R = EN12464_RANGES[role];
  if (!R || !Number.isFinite(+rho)) return null;
  rho = +rho;
  const eps = 1e-9;
  if (rho < R[0] - eps) return { code: 'MAT.RHO.LOW', role, rho, min: R[0], max: R[1], msg: t('{role}: ρ = {rho} — EN 12464-1 yararlı aralığın ({min}–{max}) altında', { role: t(ROLE_LABELS[role]), rho: rho.toFixed(2), min: R[0], max: R[1] }) };
  if (rho > R[1] + eps) return { code: 'MAT.RHO.HIGH', role, rho, min: R[0], max: R[1], msg: t('{role}: ρ = {rho} — EN 12464-1 yararlı aralığın ({min}–{max}) üstünde', { role: t(ROLE_LABELS[role]), rho: rho.toFixed(2), min: R[0], max: R[1] }) };
  return null;
}

// ------------------------------------------------------------------ malzeme normalleştirme

/** Yerleşik yedek malzeme (hiçbir atama yoksa) */
export function fallbackMaterial() {
  return normalizeMaterial({ id: FALLBACK_ID, name: N_('Varsayılan gri (yerleşik)'), category: 'yapi', hex: '#b4b4b4', rho: 0.5, roughness: 0.8 }).mat;
}

/**
 * Ham malzemeyi doğrular ve normalleştirir. baseColor verilmemişse rho + hex (ton) ile kurulur. Dönüş {mat, errors}.
 * mat.builtin yalnız yerleşik kütüphanede true olur (kullanıcı verisinden okunmaz).
 */
export function normalizeMaterial(o, idHint = null) {
  const errors = [];
  const err = (path, msg) => errors.push({ path, msg });
  if (!isObj(o)) return { mat: null, errors: [{ path: '', msg: t('Malzeme bir nesne olmalı') }] };
  const id = okId(o.id) ? o.id.trim() : (okId(idHint) ? idHint : null);
  if (!id) err('id', t('Malzeme kimliği gerekli (1–{n} karakter)', { n: LIMITS.id }));
  const range = (k, d, a = 0, b = 1) => {
    if (o[k] == null || o[k] === '') return d;
    const v = num(o[k], NaN);
    if (!Number.isFinite(v)) { err(k, t('{field} sayı olmalı', { field: k })); return d; }
    if (v < a || v > b) err(k, t('{field} {min}–{max} aralığında olmalı', { field: k, min: a, max: b }));
    return clamp(v, a, b);
  };
  const vec3 = (k, d) => {
    if (o[k] == null) return d;
    const v = o[k];
    if (!Array.isArray(v) || v.length < 3 || !v.slice(0, 3).every((x) => Number.isFinite(+x))) { err(k, t('{field} üç sayılık dizi olmalı', { field: k })); return d; }
    if (v.slice(0, 3).some((x) => +x < 0 || +x > 1)) err(k, t('{field} bileşenleri 0–1 aralığında olmalı', { field: k }));
    return v.slice(0, 3).map((x) => clamp01(+x));
  };
  const metallic = range('metallic', 0);
  const transmission = range('transmission', 0);
  let baseColor = vec3('baseColor', null);
  if (!baseColor) {
    const tint = o.hex != null ? hexToLinear(o.hex) : null;
    if (o.hex != null && !tint) err('hex', t('Renk #rrggbb biçiminde olmalı'));
    if (o.rho != null && o.rho !== '') {
      const rho = range('rho', 0.5);
      // ρ difüz yansıtmadır: baseColor'un Y'si ρ / ((1 − m)(1 − tr)) olmalı (1 ile sınırlı)
      const k = (1 - metallic) * (1 - transmission);
      baseColor = baseColorFromRho(k > 0 ? Math.min(1, rho / k) : rho, tint);
      if (k > 0 && rho / k > 1 + 1e-9) err('rho', t('ρ metal / geçirgenlik payıyla birlikte elde edilemez; en büyük değer {max}', { max: k.toFixed(3) }));
    } else baseColor = tint || [0.5, 0.5, 0.5];
  }
  let emissive = vec3('emissive', [0, 0, 0]);
  const emissiveCct = o.emissiveCct != null && o.emissiveCct !== '' ? range('emissiveCct', 4000, CCT_RANGE[0], CCT_RANGE[1]) : null;
  if (emissiveCct && o.emissive == null) emissive = cctToRgb(emissiveCct).color;
  const maps = {};
  if (o.maps != null) {
    if (!isObj(o.maps)) err('maps', t('Doku alanı bir nesne olmalı'));
    else for (const [k, m] of Object.entries(o.maps)) {
      if (!MAP_KEYS.includes(k)) { err(`maps.${k}`, t('Bilinmeyen doku kanalı: {key}', { key: k })); continue; }
      if (!isObj(m) || typeof m.name !== 'string' || !m.name.trim()) { err(`maps.${k}`, t('Doku girdisinde dosya adı gerekli')); continue; }
      // Yalnız dosya adı (yol / URL değil): dokular kullanıcının yerel doku klasöründen çözülür, ağdan indirilmez
      const nm = m.name.trim().slice(0, 255);
      if (/[\\/]|^[a-z][a-z0-9+.-]*:/i.test(nm)) { err(`maps.${k}`, t('Doku girdisi yalnız dosya adı olmalı (yol ya da adres değil)')); continue; }
      maps[k] = { name: nm, scaleM: num(m.scaleM, 1) > 0 ? num(m.scaleM, 1) : 1 };
    }
  }
  const role = o.role != null && o.role !== '' ? (ROLES.includes(o.role) ? o.role : (err('role', t('Bilinmeyen yüzey rolü: {role}', { role: String(o.role) })), null)) : null;
  const mat = {
    id: id || '', name: str(o.name || id || '', LIMITS.name), category: CATEGORIES.includes(o.category) ? o.category : 'kullanici',
    baseColor, alpha: range('alpha', 1), metallic, roughness: range('roughness', 0.5),
    ior: range('ior', 1.5, 1, 3), transmission,
    clearcoat: range('clearcoat', 0), clearcoatRoughness: range('clearcoatRoughness', 0),
    emissive, emissiveStrength: range('emissiveStrength', emissive.some((v) => v > 0) ? 1 : 0, 0, 1e6),
  };
  if (emissiveCct) mat.emissiveCct = emissiveCct;
  if (role) mat.role = role;
  if (Object.keys(maps).length) mat.maps = maps;
  if (o.note) mat.note = str(o.note, LIMITS.note);
  return { mat: id ? mat : null, errors };
}

/** Malzemenin kalıcı (JSON) biçimi: türetilen alanlar dahil, builtin bayrağı hariç */
export function serializeMaterial(m) {
  const { builtin, ...rest } = m; // eslint-disable-line no-unused-vars
  return JSON.parse(JSON.stringify(rest));
}

let BUILTIN = null;
/** Yerleşik kütüphane: {materials: Map<id, mat>, lights: [{id, name, cct, color, y}]} (bir kez kurulur, dondurulur) */
export function builtinLibrary() {
  if (BUILTIN) return BUILTIN;
  const materials = new Map();
  const fb = fallbackMaterial();
  materials.set(fb.id, Object.freeze({ ...fb, builtin: true }));
  for (const raw of LIB.materials || []) {
    const { mat } = normalizeMaterial(raw);
    if (mat && !materials.has(mat.id)) materials.set(mat.id, Object.freeze({ ...mat, builtin: true }));
  }
  const lights = (LIB.lights || []).map((L) => Object.freeze({ id: L.id, name: L.name, cct: +L.cct, ...cctToRgb(+L.cct) }));
  BUILTIN = Object.freeze({ materials, lights: Object.freeze(lights) });
  return BUILTIN;
}
/** Ham kütüphane verisi (test ve belge için) */
export const RAW_LIBRARY = LIB;

// ------------------------------------------------------------------ atama durumu (vcmat/1)

/** Boş durum */
export const emptyState = () => ({ v: VERSION, library: {}, assign: { objects: {}, blocks: {}, layers: [], default: null } });
/** Durumda kaydedilecek içerik var mı */
export function hasState(S) {
  if (!isObj(S)) return false;
  const A = S.assign || {};
  return !!(Object.keys(S.library || {}).length || Object.keys(A.objects || {}).length || Object.keys(A.blocks || {}).length || (A.layers || []).length || A.default);
}

/** Desen doğrulama: boş olmayan, ≤ 255 karakter, katman adı + * ? joker */
export function validPattern(p) { return typeof p === 'string' && p.trim() !== '' && p.length <= LIMITS.pattern; }
/**
 * Katman deseni eşleşmesi (*, ?; büyük/küçük harf duyarsız, Türkçe I/İ dahil). Doğrusal joker eşleyici (iki işaretçi, son
 * yıldıza geri dönüş): en kötü O(|desen|·|ad|); düzenli ifade kullanılmaz (çok yıldızlı desenlerde üstel geri izleme olmaz).
 */
export function globMatch(pattern, name) {
  const up = (s) => String(s ?? '').toUpperCase().replace(/İ/g, 'I'); // i, ı, İ, I aynı sayılır
  const p = up(pattern).trim().replace(/\*{2,}/g, '*'), n = up(name);
  if (!/[*?]/.test(p)) return p === n;
  let i = 0, j = 0, star = -1, mark = 0;
  while (j < n.length) {
    if (i < p.length && (p[i] === '?' || p[i] === n[j])) { i++; j++; }
    else if (i < p.length && p[i] === '*') { star = i++; mark = j; }
    else if (star >= 0) { i = star + 1; j = ++mark; }
    else return false;
  }
  while (i < p.length && p[i] === '*') i++;
  return i === p.length;
}

/**
 * Ham durumu doğrular ve normalleştirir: {state, errors}. Bozuk girdi atlanır (hata listesine yazılır).
 * Kullanıcı kütüphanesindeki yerleşik kimlikli kayıt yerleşik malzemeyi proje içinde geçersiz kılar.
 */
export function normalizeState(o) {
  const S = emptyState();
  const errors = [];
  if (o == null || (isObj(o) && !Object.keys(o).length)) return { state: S, errors };
  if (!isObj(o)) return { state: S, errors: [{ path: '', msg: t('Malzeme alanı bir nesne olmalı') }] };
  if (o.v != null && +o.v !== VERSION) errors.push({ path: 'v', msg: t('Desteklenmeyen malzeme sürümü: {v}', { v: String(o.v) }) });
  let n = 0;
  if (o.library != null && !isObj(o.library)) errors.push({ path: 'library', msg: t('Kütüphane bir nesne olmalı') });
  for (const [k, raw] of Object.entries(isObj(o.library) ? o.library : {})) {
    if (++n > LIMITS.materials) { errors.push({ path: 'library', msg: t('En fazla {n} malzeme', { n: LIMITS.materials }) }); break; }
    if (!okId(k)) { errors.push({ path: `library.${String(k).slice(0, LIMITS.id)}`, msg: t('Malzeme kimliği gerekli (1–{n} karakter)', { n: LIMITS.id }) }); continue; }
    const { mat, errors: e } = normalizeMaterial(raw, k);
    for (const x of e) errors.push({ path: `library.${k}.${x.path}`, msg: x.msg });
    if (mat) { mat.id = k; S.library[k] = mat; }
  }
  const A = isObj(o.assign) ? o.assign : {};
  if (o.assign != null && !isObj(o.assign)) errors.push({ path: 'assign', msg: t('Atama alanı bir nesne olmalı') });
  const mapIn = (key, lim, start = 0) => {
    const src = A[key];
    if (src == null) return start;
    if (!isObj(src)) { errors.push({ path: `assign.${key}`, msg: t('{field} bir nesne olmalı', { field: key }) }); return start; }
    let i = start;
    for (const [k, v] of Object.entries(src)) {
      if (++i > lim) { errors.push({ path: `assign.${key}`, msg: t('En fazla {n} atama', { n: lim }) }); break; }
      if (!okKey(k) || !okId(v)) { errors.push({ path: `assign.${key}.${String(k).slice(0, 255)}`, msg: t('Geçersiz malzeme kimliği') }); continue; }
      S.assign[key][k] = v;
    }
    return i;
  };
  // kalıcı biçim: objectsByMat {id: [uid, …]}; eski biçim objects {uid: id} de okunur
  let nObj = 0;
  if (A.objectsByMat != null) {
    if (!isObj(A.objectsByMat)) errors.push({ path: 'assign.objectsByMat', msg: t('{field} bir nesne olmalı', { field: 'objectsByMat' }) });
    else for (const [id, uids] of Object.entries(A.objectsByMat)) {
      if (nObj >= LIMITS.objects) break;
      if (!okId(id) || !Array.isArray(uids)) { errors.push({ path: `assign.objectsByMat.${String(id).slice(0, LIMITS.id)}`, msg: t('Geçersiz malzeme kimliği') }); continue; }
      for (const u of uids) {
        if (++nObj > LIMITS.objects) { errors.push({ path: 'assign.objectsByMat', msg: t('En fazla {n} atama', { n: LIMITS.objects }) }); break; }
        if (!okKey(u)) { errors.push({ path: `assign.objectsByMat.${id}`, msg: t('Geçersiz nesne kimliği') }); continue; }
        S.assign.objects[u] = id;
      }
    }
  }
  mapIn('objects', LIMITS.objects, nObj);
  mapIn('blocks', LIMITS.blocks);
  if (A.layers != null && !Array.isArray(A.layers)) errors.push({ path: 'assign.layers', msg: t('Katman kuralları bir dizi olmalı') });
  for (const [i, r] of (Array.isArray(A.layers) ? A.layers : []).entries()) {
    if (S.assign.layers.length >= LIMITS.layers) { errors.push({ path: 'assign.layers', msg: t('En fazla {n} katman kuralı', { n: LIMITS.layers }) }); break; }
    if (!isObj(r) || !validPattern(r.pattern) || !okId(r.mat)) { errors.push({ path: `assign.layers.${i}`, msg: t('Katman kuralında desen ve malzeme gerekli') }); continue; }
    const rule = { pattern: r.pattern.trim(), mat: r.mat };
    if (r.role != null && r.role !== '') { if (ROLES.includes(r.role)) rule.role = r.role; else errors.push({ path: `assign.layers.${i}.role`, msg: t('Bilinmeyen yüzey rolü: {role}', { role: String(r.role) }) }); }
    S.assign.layers.push(rule);
  }
  if (A.default != null && A.default !== '') { if (okId(A.default)) S.assign.default = A.default; else errors.push({ path: 'assign.default', msg: t('Geçersiz malzeme kimliği') }); }
  return { state: S, errors };
}
/** Kalıcı biçim (boş durum → {} : render sahnesi boş malzeme alanını kaydetmez). Nesne atamaları malzemeye göre gruplanır. */
export function serializeState(S) {
  if (!hasState(S)) return {};
  const lib = {};
  for (const [k, m] of Object.entries(S.library)) lib[k] = serializeMaterial(m);
  const byMat = new Map();
  for (const [u, id] of Object.entries(S.assign.objects)) { const a = byMat.get(id); if (a) a.push(u); else byMat.set(id, [u]); }
  const { objects, ...rest } = S.assign; // eslint-disable-line no-unused-vars
  const assign = { objectsByMat: Object.fromEntries(byMat), ...rest };
  return JSON.parse(JSON.stringify({ format: FORMAT, v: VERSION, library: lib, assign }));
}
/** Kalıcı biçimin JSON uzunluğu (karakter) */
export function serializedChars(ser) { return ser && typeof ser === 'object' ? JSON.stringify(ser).length : 0; }
/** Kalıcı biçim render sahnesinin materials alanına sığıyor mu (SCENE_CHARS; bkz. dosya başı) */
export function fitsScene(ser) { return serializedChars(ser) <= SCENE_CHARS; }
/** Doğrulama: {ok, errors} (+ eksik malzemeye başvuran atamalar) */
export function validateState(o) {
  const { state, errors } = normalizeState(o);
  for (const x of danglingRefs(state)) errors.push({ path: x.path, msg: t('Tanımsız malzeme: {id}', { id: x.id }) });
  return { ok: errors.length === 0, errors };
}

/** Malzeme kimliğini çözer (kullanıcı kütüphanesi yerleşiği geçersiz kılar); yoksa null */
export function getMaterial(S, id) {
  if (!okId(id)) return null;
  if (S && isObj(S.library) && has(S.library, id)) return S.library[id];
  return builtinLibrary().materials.get(id) || null;
}
/** Seçilebilir bütün malzemeler (yerleşik + proje; proje kaydı aynı kimlikli yerleşiğin yerini alır) */
export function allMaterials(S) {
  const out = new Map(builtinLibrary().materials);
  for (const [k, m] of Object.entries(S?.library || {})) out.set(k, m);
  return [...out.values()];
}
/** Tanımsız malzemeye başvuran atamalar: [{path, id}] */
export function danglingRefs(S) {
  const out = [];
  const A = S.assign;
  for (const [k, id] of Object.entries(A.objects)) if (!getMaterial(S, id)) out.push({ path: `assign.objects.${k}`, id });
  for (const [k, id] of Object.entries(A.blocks)) if (!getMaterial(S, id)) out.push({ path: `assign.blocks.${k}`, id });
  A.layers.forEach((r, i) => { if (!getMaterial(S, r.mat)) out.push({ path: `assign.layers.${i}`, id: r.mat }); });
  if (A.default && !getMaterial(S, A.default)) out.push({ path: 'assign.default', id: A.default });
  return out;
}

/**
 * Nesnenin malzeme kimliği ve kaynağı. ent: {uid?, layer?, type?, name?}; ctx (blok içi nesne için): {block, insertUid, insertLayer}.
 * Tanımsız malzemeye başvuran atama atlanır (bir alt düzeye düşülür). Dönüş {id, source, rule?}:
 *   source 'object' | 'block' | 'layer' | 'default' | 'fallback'
 */
export function resolveMaterialId(ent, S, ctx = {}) {
  const A = S?.assign || emptyState().assign;
  const ok = (id) => !!getMaterial(S, id);
  const e = ent || {};
  for (const u of [e.uid, ctx.insertUid]) if (u != null && has(A.objects, String(u)) && ok(A.objects[String(u)])) return { id: A.objects[String(u)], source: 'object' };
  const block = ctx.block ?? (e.type === 'INSERT' ? e.name : null);
  if (block != null && has(A.blocks, String(block)) && ok(A.blocks[String(block)])) return { id: A.blocks[String(block)], source: 'block' };
  const layer = (e.layer == null || e.layer === '0') && ctx.insertLayer ? ctx.insertLayer : (e.layer ?? '0');
  for (let i = 0; i < A.layers.length; i++) {
    const r = A.layers[i];
    if (globMatch(r.pattern, layer) && ok(r.mat)) return { id: r.mat, source: 'layer', rule: i };
  }
  if (A.default && ok(A.default)) return { id: A.default, source: 'default' };
  return { id: FALLBACK_ID, source: 'fallback' };
}
/** Nesnenin malzemesi (her zaman bir malzeme döner) */
export function materialFor(ent, S, ctx = {}) {
  const r = resolveMaterialId(ent, S, ctx);
  return { ...r, material: getMaterial(S, r.id) || builtinLibrary().materials.get(FALLBACK_ID) };
}
/** Nesne listesi için kullanım özeti: [{id, name, count, sources: {object, block, layer, default, fallback}}] (sayıya göre) */
export function usageSummary(ents, S) {
  const m = new Map();
  for (const e of ents || []) {
    const r = resolveMaterialId(e, S);
    const row = m.get(r.id) || { id: r.id, name: getMaterial(S, r.id)?.name || r.id, count: 0, sources: { object: 0, block: 0, layer: 0, default: 0, fallback: 0 } };
    row.count++; row.sources[r.source]++;
    m.set(r.id, row);
  }
  return [...m.values()].sort((a, b) => b.count - a.count || a.id.localeCompare(b.id));
}

/**
 * Durumdaki yansıtma uyarıları: rolü olan katman kuralları (kural rolü, yoksa malzeme rolü) ve rolü olan proje malzemeleri.
 * Dönüş [{code, role, rho, min, max, msg, where, mat}]
 */
export function reflectanceWarnings(S) {
  const out = [];
  const seen = new Set();
  S.assign.layers.forEach((r, i) => {
    const m = getMaterial(S, r.mat);
    const role = r.role || m?.role;
    if (!m || !role) return;
    const w = checkReflectance(role, reflectanceOf(m).rho);
    if (w) { out.push({ ...w, where: `assign.layers.${i}`, mat: m.id, pattern: r.pattern }); seen.add(`${m.id}|${role}`); }
  });
  for (const m of Object.values(S.library)) {
    if (!m.role || seen.has(`${m.id}|${m.role}`)) continue;
    const w = checkReflectance(m.role, reflectanceOf(m).rho);
    if (w) out.push({ ...w, where: `library.${m.id}`, mat: m.id });
  }
  return out;
}

// ------------------------------------------------------------------ düzenleme (durumu yerinde değiştirir; çağıran geri alma anlık görüntüsü alır)

/** Nesnelere (uid) malzeme atar; id null ise atamayı kaldırır. Değişen sayıyı döndürür. */
export function assignObjects(S, uids, id) {
  let n = 0;
  for (const u of uids || []) {
    if (u == null || u === '') continue;
    const k = String(u);
    if (!okKey(k)) continue;
    if (id == null) { if (has(S.assign.objects, k)) { delete S.assign.objects[k]; n++; } } else if (S.assign.objects[k] !== id) { S.assign.objects[k] = id; n++; }
  }
  return n;
}
/** Blok adına malzeme atar (id null: kaldırır) */
export function assignBlock(S, block, id) {
  const k = String(block ?? '');
  if (!okKey(k)) return false;
  if (id == null) { if (!has(S.assign.blocks, k)) return false; delete S.assign.blocks[k]; return true; }
  if (S.assign.blocks[k] === id) return false;
  S.assign.blocks[k] = id;
  return true;
}
/** Katman kuralı ekler ya da aynı desenli kuralı günceller (sırası korunur). Dönüş kural dizini ya da -1. */
export function setLayerRule(S, pattern, id, role = null) {
  if (!validPattern(pattern) || !okId(id)) return -1;
  const p = pattern.trim();
  const i = S.assign.layers.findIndex((r) => r.pattern.toUpperCase() === p.toUpperCase());
  const rule = { pattern: p, mat: id, ...(ROLES.includes(role) ? { role } : {}) };
  if (i >= 0) { S.assign.layers[i] = rule; return i; }
  if (S.assign.layers.length >= LIMITS.layers) return -1;
  S.assign.layers.push(rule);
  return S.assign.layers.length - 1;
}
export function removeLayerRule(S, i) { if (i < 0 || i >= S.assign.layers.length) return false; S.assign.layers.splice(i, 1); return true; }
/** Kuralı yukarı (-1) / aşağı (+1) taşır */
export function moveLayerRule(S, i, dir) {
  const j = i + Math.sign(dir);
  const L = S.assign.layers;
  if (i < 0 || i >= L.length || j < 0 || j >= L.length) return false;
  [L[i], L[j]] = [L[j], L[i]];
  return true;
}
export function setDefault(S, id) { const v = id == null || id === '' ? null : id; if (S.assign.default === v) return false; S.assign.default = v; return true; }
/** Proje kütüphanesine malzeme ekler / günceller: {ok, mat, errors} */
export function upsertMaterial(S, raw) {
  const { mat, errors } = normalizeMaterial(raw);
  if (!mat) return { ok: false, mat: null, errors };
  if (!has(S.library, mat.id) && Object.keys(S.library).length >= LIMITS.materials) return { ok: false, mat: null, errors: [{ path: 'library', msg: t('En fazla {n} malzeme', { n: LIMITS.materials }) }] };
  S.library[mat.id] = mat;
  return { ok: true, mat, errors };
}
/** Proje malzemesini siler; başvurular kalır (tanımsız → çözümde bir alt düzeye düşer). Dönüş: kalan başvuru sayısı ya da -1. */
export function removeMaterial(S, id) {
  if (!has(S.library, id)) return -1;
  delete S.library[id];
  return danglingRefs(S).length;
}
/** Benzersiz kullanıcı malzemesi kimliği (taban-n) */
export function uniqueMaterialId(S, base = 'malzeme') {
  const b = String(base || 'malzeme').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, LIMITS.id - 6) || 'malzeme';
  if (!getMaterial(S, b)) return b;
  for (let i = 2; i < 100000; i++) if (!getMaterial(S, `${b}-${i}`)) return `${b}-${i}`;
  return `${b}-${Date.now()}`;
}
/** Katman yeniden adlandırma: deseni tam olarak eski ada eşit kurallar yeni adı alır (joker desenler değişmez). Değişen sayı. */
export function renameLayer(S, oldName, newName) {
  let n = 0;
  for (const r of S.assign.layers) if (!/[*?]/.test(r.pattern) && r.pattern.toUpperCase() === String(oldName).toUpperCase()) { r.pattern = String(newName); n++; }
  return n;
}

// ------------------------------------------------------------------ içe / dışa aktarma (yerel dosya; ağ yok)

/** Kütüphane paketi (JSON): {format: 'vcmatlib', v: 1, materials: [...]} */
export function exportLibrary(mats) {
  return { format: 'vcmatlib', v: 1, materials: (mats || []).map(serializeMaterial) };
}
/**
 * Kütüphane paketini okur: {materials, errors}. Kabul: vcmatlib paketi ya da malzeme dizisi. Yerleşik kimlikler korunur (proje
 * içinde geçersiz kılar). Kullanıcının getirdiği renk tabloları (ör. ticari renk sistemleri) VoltCAD'de dağıtılmaz.
 */
export function importLibrary(data) {
  let o = data;
  if (typeof o === 'string') { try { o = JSON.parse(o); } catch { return { materials: [], errors: [{ path: '', msg: t('JSON okunamadı') }] }; } }
  const list = Array.isArray(o) ? o : (isObj(o) && o.format === 'vcmatlib' && Array.isArray(o.materials) ? o.materials : null);
  if (!list) return { materials: [], errors: [{ path: '', msg: t('VoltCAD malzeme kütüphanesi (vcmatlib) bekleniyordu') }] };
  const materials = [], errors = [];
  const ids = new Set();
  for (const [i, raw] of list.slice(0, LIMITS.materials).entries()) {
    const { mat, errors: e } = normalizeMaterial(raw);
    for (const x of e) errors.push({ path: `${i}.${x.path}`, msg: x.msg });
    if (!mat) continue;
    if (ids.has(mat.id)) { errors.push({ path: `${i}.id`, msg: t('Yinelenen malzeme kimliği: {id}', { id: mat.id }) }); continue; }
    ids.add(mat.id);
    materials.push(mat);
  }
  if (list.length > LIMITS.materials) errors.push({ path: '', msg: t('En fazla {n} malzeme', { n: LIMITS.materials }) });
  return { materials, errors };
}

// ------------------------------------------------------------------ motor çıktıları (saf veri)

/**
 * glTF 2.0 malzemesi (+ KHR_materials_*). Dönüş {material, extensionsUsed}. Doku başvuruları (maps) burada yazılmaz:
 * dokuları paketleyen tüketici (glTF / Blender paketi) kendi image/texture dizinleriyle ekler.
 */
export function toGltfMaterial(mat) {
  const m = mat || fallbackMaterial();
  const material = {
    name: m.name || m.id,
    pbrMetallicRoughness: { baseColorFactor: [...m.baseColor, m.alpha], metallicFactor: m.metallic, roughnessFactor: m.roughness },
  };
  if (m.alpha < 1) material.alphaMode = 'BLEND';
  const ext = {};
  if (Math.abs(m.ior - 1.5) > 1e-9) ext.KHR_materials_ior = { ior: m.ior };
  if (m.transmission > 0) ext.KHR_materials_transmission = { transmissionFactor: m.transmission };
  if (m.clearcoat > 0) ext.KHR_materials_clearcoat = { clearcoatFactor: m.clearcoat, clearcoatRoughnessFactor: m.clearcoatRoughness };
  if (m.emissive.some((v) => v > 0) && m.emissiveStrength > 0) {
    material.emissiveFactor = [...m.emissive];
    if (m.emissiveStrength !== 1) ext.KHR_materials_emissive_strength = { emissiveStrength: m.emissiveStrength };
  }
  if (Object.keys(ext).length) material.extensions = ext;
  material.extras = { voltcad: { id: m.id, rho: +reflectanceOf(m).rho.toFixed(6), ...(m.role ? { role: m.role } : {}) } };
  return { material, extensionsUsed: Object.keys(ext) };
}
/** three.js MeshPhysicalMaterial parametreleri (renkler doğrusal; tüketici THREE.Color'a setRGB ile verir) */
export function toThreeParams(mat) {
  const m = mat || fallbackMaterial();
  return {
    name: m.name || m.id, color: [...m.baseColor], opacity: m.alpha, transparent: m.alpha < 1, metalness: m.metallic, roughness: m.roughness,
    ior: m.ior, transmission: m.transmission, clearcoat: m.clearcoat, clearcoatRoughness: m.clearcoatRoughness,
    emissive: [...m.emissive], emissiveIntensity: m.emissive.some((v) => v > 0) ? m.emissiveStrength : 0,
  };
}
/**
 * Render sahnesi ışığına CCT uygular (vcrender/1 ışığı yerinde): color = cctToRgb('max'), cct alanı yazılır. Tüketiciler
 * (scene.js effectiveLights, KHR_lights_punctual) çıktıyı color · intensity olarak kullandığından, 'max' rengin Y'si 1'den
 * küçükken şiddet değişmeseydi ışık kararırdı (2700 K'de Y ≈ 0,52). Bu yüzden şiddet Y(color)·intensity sabit kalacak
 * biçimde düzeltilir: intensity ← intensity · Y(eski renk) / Y(yeni renk).
 */
export function applyCctToLight(light, T) {
  const old = Array.isArray(light.color) && light.color.length >= 3 && light.color.slice(0, 3).every((v) => Number.isFinite(+v)) ? light.color.slice(0, 3).map(Number) : [1, 1, 1];
  const yOld = luminanceY(old);
  const c = cctToRgb(T);
  light.color = c.color.map((v) => +v.toFixed(6));
  light.cct = clamp(Math.round(num(T, 4000)), CCT_RANGE[0], CCT_RANGE[1]);
  const yNew = luminanceY(light.color);
  if (Number.isFinite(+light.intensity) && yOld > 0 && yNew > 0) light.intensity = +light.intensity * (yOld / yNew);
  return light;
}

/**
 * Düzenleme formundan ham malzeme (MALZEME diyaloğu; saf). m: kaynak malzeme (yerleşikse kopya kurulur), f: form alanları
 * {name, hex, rho, metallic, roughness, transmission, ior, cct, role} (sayılar undefined olabilir), S: durum (benzersiz kimlik için).
 * Kaynakta ışıma rengi var ama CCT'si yoksa (ör. acil çıkış levhası) ve CCT alanı boşsa ışıma rengi ve gücü korunur.
 */
export function materialFromEdit(m, f, S) {
  const raw = {
    id: m && !m.builtin ? m.id : uniqueMaterialId(S, m?.id ? `${m.id}-kopya` : 'malzeme'),
    name: String(f.name || '').trim() || t('Yeni malzeme'), category: m && !m.builtin ? m.category : 'kullanici',
    hex: f.hex, rho: f.rho, metallic: f.metallic, roughness: f.roughness, transmission: f.transmission, ior: f.ior,
    role: f.role || null,
  };
  if (m?.clearcoat) { raw.clearcoat = m.clearcoat; raw.clearcoatRoughness = m.clearcoatRoughness; }
  if (m?.maps) raw.maps = m.maps;
  if (f.cct != null && f.cct !== '') { raw.emissiveCct = f.cct; raw.emissiveStrength = m?.emissiveStrength || 1; }
  else if (m && !m.emissiveCct && Array.isArray(m.emissive) && m.emissive.some((v) => v > 0)) { raw.emissive = [...m.emissive]; raw.emissiveStrength = m.emissiveStrength; }
  // metal malzemede baseColor F0 rengidir: ρ alanı yok sayılır, renk doğrudan alınır
  if ((raw.metallic ?? 0) >= 0.5) { delete raw.rho; raw.baseColor = hexToLinear(f.hex) || m?.baseColor; delete raw.hex; }
  return raw;
}
