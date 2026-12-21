// Gün ışığı gölgeleme elemanları ve jaluzi/perde durumları (Dalga 4, dl-shading). Saf, DOM'suz; worker'da da çalışır.
// Belge: docs/features/daylight-shading.md
//
// Eleman türleri (vcshade/1):
//   overhang  saçak: pencere üst kenarının `gap` m üstünde, dışa `depth` m çıkan yatay ince levha; yanlara extL/extR taşar
//   fin       yan kanat: pencerenin solunda/sağında (dışarıdan bakışa göre) düşey ince levha, dışa `depth` m çıkar
//   louvre    sabit yatay lamelli güneş kırıcı (brise-soleil): lamel genişliği w, aralığı s, açısı φ
//   blind     ayarlanabilir jaluzi (venedik tipi): durumları açık (toplanmış) / eğik (lamel açısı) / kapalı
//   screen    perde / stor: durumları açık / kapalı (kapalıda geçirgenlik üreticiden)
//
// Geometri (kendi türetmemiz; profil düzlemi = pencere normali ile düşeyin oluşturduğu düzlem):
//   Profil açısı (düşey gölge açısı) αp: tan αp = tan αs / cos(γs − γw)    (src/pv/rowshade.js profileAngle ile aynı)
//   Yatay gölge açısı γh = γs − γw (−180…180; pencere azimutundan saat yönü +, yani güneş dışarıdan bakışta SOLDA)
//   Sonsuz geniş saçak, pencerenin gölgeli yükseklik oranı: fs = clamp((D·tan αp − g) / H, 0, 1)
//     → pencere αp ≥ atan((g + H) / D) iken TAM gölgededir (eşik açısı). Bu, rowshade limitAngle(L = g + H, β = 90°,
//       d = D) ile aynı bağıntıdır (çapraz denetim testte).
//   Sonsuz yüksek yan kanat: fs = clamp((D·tan|γh| − g) / W, 0, 1) (güneş kanadın bulunduğu taraftaysa)
//   Sonlu elemanlar: pencere yüzeyinde düzenli örnek noktalarından güneşe ışın atılır, ince levhalarla kesişim sınanır.
//   Lamel (düz, yansımasız): doğrudan ışının engelsiz geçen oranı fo = max(0, 1 − w·|sin(φ + αp)| / (s·cos αp)),
//     φ > 0 dış kenar aşağı eğik. Kesme (cut-off) açısı: φc = asin(min(1, s·cos αp / w)) − αp (s·cos αp > w ise
//     lamel doğrudan ışını kesemez → null).
//   Kapalı gök altında düşey pencere için lamelin geometrik dağınık geçirgenliği: τ_geo = ∫ L·cos θ·fo dω / ∫ L·cos θ dω
//     (lamel yansıması yok sayılır → alt sınır; ISO 52022-3 ayrıntılı yönteminin yerini tutmaz).
//
// Geçirgenlik birleşimi: τ_v,top ≈ τ_v,cam · τ_v,eleman (ISO 52022-1 basitleştirilmiş yöntemindeki çarpım yapısı; karşılıklı
// yansımalar yok sayılır — madde ve kapsam **doğrulanmalı**). Perde / jaluzi kapalı geçirgenliği (τ_v,n-h) ürüne özgüdür,
// üretici verisinden (EN 14501 / EN 410 terimleriyle) kullanıcı girer; uydurma varsayılan YOKTUR. EN 14501 sınıf eşikleri
// dağıtılmaz.
//
// Etki: DF'nin üç bileşeni (SC, ERC, IRC) pencere katsayısı k'ya doğrusal bağlıdır; durum geçirgenliği pencere τ'sına
// çarpan olarak işlenir → jaluzi kapalıyken DF τ_kapalı oranında düşer. Saçak ve yan kanatlar df.js'e dış engel üçgenleri
// olarak verilir (ERC'ye katılır).
//
// Birimler: uzunluk m, açı derece. Eksenler x = doğu, y = kuzey, z = yukarı; azimut kuzeyden saat yönünde.

import { profileAngle } from '../pv/rowshade.js';
import { planeNormal } from './df.js';
import { t, N_ } from '../i18n.js';

const D2R = Math.PI / 180, R2D = 180 / Math.PI;

export const SHADE_VERSION = 1;
export const SHADE_KINDS = Object.freeze(['overhang', 'fin', 'louvre', 'blind', 'screen']);
/** Arayüz etiketleri (N_ ile işaretli, gösterirken t()) */
export const SHADE_KIND_LABELS = Object.freeze({
  overhang: N_('Saçak'), fin: N_('Yan kanat'), louvre: N_('Sabit lamelli güneş kırıcı'), blind: N_('Jaluzi'), screen: N_('Perde / stor'),
});
export const SHADE_STATES = Object.freeze({ blind: ['open', 'tilted', 'closed'], screen: ['open', 'closed'] });
export const SHADE_STATE_LABELS = Object.freeze({ open: N_('Açık'), tilted: N_('Eğik'), closed: N_('Kapalı') });
export const SHADE_CONTROLS = Object.freeze(['manual', 'cutoff', 'sun']);
export const SHADE_CONTROL_LABELS = Object.freeze({
  manual: N_('Elle (seçili durum)'), cutoff: N_('Kesme açısı izleme (güneş varken)'), sun: N_('Güneş vurunca kapat'),
});
export const SHADE_POSITIONS = Object.freeze(['external', 'between', 'internal']);
export const SHADE_POSITION_LABELS = Object.freeze({ external: N_('Dışta'), between: N_('Camlar arasında'), internal: N_('İçte') });
export const SHADE_LIMITS = Object.freeze({ devices: 200, name: 60, key: 120, perWindow: 8, windows: 2000, length: 100 });

/** Doğrulama hatası (df.js dfError ile aynı düzen) */
export function shadeError(code, key, params) {
  const e = new Error(t(key, params));
  e.code = code; e.i18nKey = key; e.i18nParams = params;
  return e;
}

const BAD_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
/** Pencere anahtarı geçerli mi (boş değil, prototip adı değil) */
export const okKey = (k) => typeof k === 'string' && k.length > 0 && k.length <= SHADE_LIMITS.key && !BAD_KEYS.has(k);
const fin = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(+v) ? null : +v);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const angDiff = (a, b) => (((a - b) % 360) + 540) % 360 - 180;
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => { const l = Math.hypot(a[0], a[1], a[2]); return l > 0 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0]; };

// ------------------------------------------------------------------ güneş ve açı yardımcıları

/** Güneş yön vektörü (güneşe doğru, birim): yükselti ve azimut [°] */
export function sunDirection(elev, az) {
  const e = elev * D2R, a = az * D2R;
  return [Math.cos(e) * Math.sin(a), Math.cos(e) * Math.cos(a), Math.sin(e)];
}

/** Yatay normalin azimutu [°] (kuzey 0, saat yönü) */
export const normalAzimuth = (n) => ((Math.atan2(n[0], n[1]) * R2D) + 360) % 360;

/** Profil açısı [°] — pencereye dik düşey düzlemde güneşin görünür yükseltisi; güneş arkada / ufkun altında: null */
export { profileAngle };

/** Yatay gölge açısı γh = γs − γw [°], −180…180 (+: güneş dışarıdan bakışta solda, ör. güneye bakan pencerede batıda) */
export const horizontalShadowAngle = (sunAz, winAz) => angDiff(sunAz, winAz);

// ------------------------------------------------------------------ pencere çerçevesi

/**
 * Pencere çokgeninden yerel çerçeve. n dışa bakan normal (df.js / boxRoom kuralı: dışarıdan bakışta saat tersi köşe
 * sırası → Newell normali dışa bakar; `outward` ile açıkça verilebilir). u: dışarıdan bakışta sağa (yatay), v: yukarı.
 * Pencere dikdörtgen kabul edilir; çokgenin u–v sınır kutusu kullanılır.
 * @returns {{origin:number[], u:number[], v:number[], n:number[], width:number, height:number, azimuth:number|null,
 *   tilt:number}} origin: sol alt köşe; tilt: düşeyden sapma [°] (düşey pencere 0)
 */
export function windowFrame(polygon, outward = null) {
  if (!Array.isArray(polygon) || polygon.length < 3) throw shadeError('shade/window', N_('Gölgeleme: pencere çokgeni en az üç köşe içermeli'));
  const P = polygon.map((p) => [Number(p[0]), Number(p[1]), Number(p[2])]);
  if (!P.every((p) => p.every(Number.isFinite))) throw shadeError('shade/window', N_('Gölgeleme: pencere çokgeni en az üç köşe içermeli'));
  let n = outward ? unit(outward.map(Number)) : planeNormal(P);
  if (!(Math.hypot(...n) > 0.5)) throw shadeError('shade/window', N_('Gölgeleme: pencere çokgeni en az üç köşe içermeli'));
  const up = [0, 0, 1];
  let u = cross(up, n);
  if (Math.hypot(...u) < 1e-9) u = [1, 0, 0]; // yatay (çatı) pencere: u doğuya
  u = unit(u);
  const v = unit(cross(n, u));
  let umin = Infinity, umax = -Infinity, vmin = Infinity, vmax = -Infinity;
  const c0 = P[0];
  for (const p of P) {
    const d = sub(p, c0);
    const a = dot(d, u), b = dot(d, v);
    umin = Math.min(umin, a); umax = Math.max(umax, a); vmin = Math.min(vmin, b); vmax = Math.max(vmax, b);
  }
  const origin = add(c0, add(mul(u, umin), mul(v, vmin)));
  const horiz = Math.hypot(n[0], n[1]);
  return {
    origin, u, v, n, width: umax - umin, height: vmax - vmin,
    azimuth: horiz > 1e-9 ? normalAzimuth(n) : null,
    tilt: Math.asin(clamp(n[2], -1, 1)) * R2D,
  };
}

// ------------------------------------------------------------------ eleman doğrulama ve durum (vcshade/1)

const KIND_DEFAULTS = {
  overhang: { depth: 0.6, gap: 0.2, extL: 0.3, extR: 0.3 },
  fin: { side: 'both', depth: 0.4, gap: 0.1, extTop: 0.2, extBottom: 0 },
  louvre: { width: 0.15, spacing: 0.12, angle: 0, tau: null },
  blind: { width: 0.05, spacing: 0.0425, angle: 45, state: 'open', control: 'manual', position: 'internal', tauClosed: null, tauTilted: null },
  screen: { state: 'open', control: 'manual', position: 'internal', tauClosed: null },
};

function numIn(v, def, lo, hi, name, errors) {
  const x = fin(v);
  if (x === null) return def;
  if (x < lo || x > hi) { errors.push(t('{name} {lo}…{hi} aralığında olmalı: {value}', { name, lo, hi, value: String(v) })); return def; }
  return x;
}
function tauIn(v, name, errors) {
  if (v === null || v === undefined || v === '') return null;
  const x = fin(v);
  if (x === null || x < 0 || x > 1) { errors.push(t('{name} 0 ile 1 arasında olmalı: {value}', { name, value: String(v) })); return null; }
  return x;
}

/**
 * Elemanı normalleştirir. Bilinmeyen alanlar atılır; geçersiz alanlar varsayılana döner ve hata listesine yazılır.
 * @returns {{device:object|null, errors:string[]}}
 */
export function normalizeDevice(d, { id } = {}) {
  const errors = [];
  if (!d || typeof d !== 'object') return { device: null, errors: [t('Gölgeleme elemanı tanınmadı')] };
  const kind = SHADE_KINDS.includes(d.kind) ? d.kind : null;
  if (!kind) return { device: null, errors: [t('Bilinmeyen gölgeleme türü: {kind}', { kind: String(d.kind) })] };
  const D = KIND_DEFAULTS[kind];
  const L = SHADE_LIMITS.length;
  const out = {
    id: String(d.id ?? id ?? '').slice(0, 40) || null,
    kind,
    name: String(d.name ?? '').slice(0, SHADE_LIMITS.name),
  };
  if (kind === 'overhang') {
    out.depth = numIn(d.depth, D.depth, 0, L, 'depth', errors);
    out.gap = numIn(d.gap, D.gap, 0, L, 'gap', errors);
    out.extL = numIn(d.extL, D.extL, 0, L, 'extL', errors);
    out.extR = numIn(d.extR, D.extR, 0, L, 'extR', errors);
  } else if (kind === 'fin') {
    out.side = ['left', 'right', 'both'].includes(d.side) ? d.side : D.side;
    out.depth = numIn(d.depth, D.depth, 0, L, 'depth', errors);
    out.gap = numIn(d.gap, D.gap, 0, L, 'gap', errors);
    out.extTop = numIn(d.extTop, D.extTop, 0, L, 'extTop', errors);
    out.extBottom = numIn(d.extBottom, D.extBottom, 0, L, 'extBottom', errors);
  } else if (kind === 'louvre' || kind === 'blind') {
    out.width = numIn(d.width, D.width, 1e-4, 5, 'width', errors);
    out.spacing = numIn(d.spacing, D.spacing, 1e-4, 5, 'spacing', errors);
    out.angle = numIn(d.angle, D.angle, -90, 90, 'angle', errors);
  }
  if (kind === 'louvre') out.tau = tauIn(d.tau, 'tau', errors);
  if (kind === 'blind' || kind === 'screen') {
    const states = SHADE_STATES[kind];
    out.state = states.includes(d.state) ? d.state : D.state;
    out.control = SHADE_CONTROLS.includes(d.control) && !(kind === 'screen' && d.control === 'cutoff') ? d.control : D.control;
    out.position = SHADE_POSITIONS.includes(d.position) ? d.position : D.position;
    out.tauClosed = tauIn(d.tauClosed, 'tauClosed', errors);
    if (kind === 'blind') out.tauTilted = tauIn(d.tauTilted, 'tauTilted', errors);
    out.minSunlit = numIn(d.minSunlit, 0.05, 0, 1, 'minSunlit', errors);
  }
  return { device: out, errors };
}

/** Yeni eleman: türün varsayılanlarıyla */
export function newDevice(kind, over = {}) {
  const { device, errors } = normalizeDevice({ ...KIND_DEFAULTS[kind], ...over, kind });
  if (!device) throw shadeError('shade/kind', N_('Bilinmeyen gölgeleme türü: {kind}'), { kind: String(kind) });
  return { device, errors };
}

export function emptyState() { return { v: SHADE_VERSION, devices: [], assign: {} }; }

/** Kimlik üretir (durumdaki elemanlarla çakışmayan) */
export function nextDeviceId(state, kind = 'd') {
  const used = new Set((state?.devices || []).map((d) => d.id));
  const pre = { overhang: 'sa', fin: 'yk', louvre: 'gk', blind: 'ja', screen: 'pe' }[kind] || 'd';
  for (let i = 1; ; i++) { const id = `${pre}${i}`; if (!used.has(id)) return id; }
}

/**
 * Ham veriyi (.vcad docExt.daylightshade) durum nesnesine çevirir. Bozuk eleman atılır; atamadaki tanımsız kimlikler
 * temizlenir. Dönüş: {state, errors}
 */
export function normalizeState(raw) {
  const errors = [];
  const st = emptyState();
  if (raw === undefined || raw === null) return { state: st, errors };
  if (typeof raw !== 'object' || Array.isArray(raw)) return { state: st, errors: [t('Gölgeleme verisi tanınmadı')] };
  if (raw.v !== undefined && raw.v !== SHADE_VERSION) errors.push(t('Gölgeleme verisi sürümü {v} — bilinmeyen alanlar atlandı', { v: String(raw.v) }));
  const list = Array.isArray(raw.devices) ? raw.devices.slice(0, SHADE_LIMITS.devices) : [];
  if (Array.isArray(raw.devices) && raw.devices.length > SHADE_LIMITS.devices) errors.push(t('Gölgeleme elemanı sayısı sınırı aşıldı ({max}); fazlası atlandı', { max: SHADE_LIMITS.devices }));
  for (const d of list) {
    const r = normalizeDevice(d);
    if (!r.device) { errors.push(...r.errors); continue; }
    if (!r.device.id || st.devices.some((x) => x.id === r.device.id)) r.device.id = nextDeviceId(st, r.device.kind);
    errors.push(...r.errors.map((e) => `${r.device.id}: ${e}`));
    st.devices.push(r.device);
  }
  const ids = new Set(st.devices.map((d) => d.id));
  const A = raw.assign && typeof raw.assign === 'object' && !Array.isArray(raw.assign) ? raw.assign : {};
  let n = 0;
  for (const [key, arr] of Object.entries(A)) {
    if (n >= SHADE_LIMITS.windows) { errors.push(t('Pencere ataması sınırı aşıldı ({max}); fazlası atlandı', { max: SHADE_LIMITS.windows })); break; }
    const k = String(key).slice(0, SHADE_LIMITS.key);
    if (!okKey(k)) { errors.push(t('Geçersiz pencere anahtarı atlandı: {key}', { key: k })); continue; }
    const v = (Array.isArray(arr) ? arr : []).map(String).filter((id, i, a) => a.indexOf(id) === i);
    const ok = v.filter((id) => ids.has(id)).slice(0, SHADE_LIMITS.perWindow);
    if (ok.length < v.length) errors.push(t('{key}: tanımsız ya da fazla eleman ataması atlandı', { key: k }));
    if (ok.length) { st.assign[k] = ok; n++; }
  }
  return { state: st, errors };
}

/** Durumu .vcad için düz JSON'a çevirir (boş durumda undefined → yazılmaz) */
export function serializeState(st) {
  if (!st || (!st.devices?.length && !Object.keys(st.assign || {}).length)) return undefined;
  return JSON.parse(JSON.stringify({ v: SHADE_VERSION, devices: st.devices, assign: st.assign }));
}

export function getDevice(st, id) { return st?.devices?.find((d) => d.id === id) || null; }

/** Eleman ekler ya da günceller (aynı kimlik). Dönüş: normalleştirilmiş eleman ve hatalar */
export function upsertDevice(st, dev) {
  const r = normalizeDevice(dev);
  if (!r.device) return r;
  if (!r.device.id) r.device.id = nextDeviceId(st, r.device.kind);
  const i = st.devices.findIndex((d) => d.id === r.device.id);
  if (i >= 0) st.devices[i] = r.device;
  else {
    if (st.devices.length >= SHADE_LIMITS.devices) return { device: null, errors: [t('Gölgeleme elemanı sayısı sınırı aşıldı ({max}); fazlası atlandı', { max: SHADE_LIMITS.devices })] };
    st.devices.push(r.device);
  }
  return r;
}

/** Elemanı ve atamalarını siler */
export function removeDevice(st, id) {
  const i = st.devices.findIndex((d) => d.id === id);
  if (i < 0) return false;
  st.devices.splice(i, 1);
  for (const k of Object.keys(st.assign)) {
    st.assign[k] = st.assign[k].filter((x) => x !== id);
    if (!st.assign[k].length) delete st.assign[k];
  }
  return true;
}

/** Pencere anahtarlarına eleman atar (remove: kaldırır). Dönüş: değişen anahtar sayısı */
export function assignDevice(st, keys, id, { remove = false } = {}) {
  if (!getDevice(st, id)) return 0;
  let n = 0;
  for (const key of keys) {
    const k = String(key);
    if (!okKey(k)) continue;
    const cur = Object.prototype.hasOwnProperty.call(st.assign, k) ? st.assign[k] : [];
    if (remove) {
      if (!cur.includes(id)) continue;
      const nx = cur.filter((x) => x !== id);
      if (nx.length) st.assign[k] = nx; else delete st.assign[k];
      n++;
    } else {
      if (cur.includes(id) || cur.length >= SHADE_LIMITS.perWindow) continue;
      if (!st.assign[k] && Object.keys(st.assign).length >= SHADE_LIMITS.windows) continue;
      st.assign[k] = [...cur, id];
      n++;
    }
  }
  return n;
}

/** Bir pencereye atanmış elemanlar */
export function devicesFor(st, key) { const k = String(key); return (okKey(k) && st?.assign && Object.prototype.hasOwnProperty.call(st.assign, k) ? st.assign[k] : []).map((id) => getDevice(st, id)).filter(Boolean); }

// ------------------------------------------------------------------ çözümlü geometri (sonsuz eleman)

/** Sonsuz geniş saçağın pencereyi tam gölgelediği profil açısı eşiği [°] */
export function overhangCutoff({ depth, gap = 0, height }) {
  if (!(depth > 0)) return 90;
  return Math.atan2(gap + height, depth) * R2D;
}

/** Sonsuz geniş saçak: pencerenin gölgeli yükseklik oranı (0…1); profil açısı null (güneş arkada) → 0 */
export function overhangShadedFraction({ depth, gap = 0, height }, profileDeg) {
  if (profileDeg === null || profileDeg === undefined || !(height > 0)) return 0;
  if (profileDeg >= 90) return depth > 0 ? 1 : 0;
  return clamp((depth * Math.tan(profileDeg * D2R) - gap) / height, 0, 1);
}

/**
 * Sonsuz yüksek yan kanat: pencerenin gölgeli genişlik oranı (0…1). side 'left' | 'right' (dışarıdan bakışa göre);
 * kanat yalnız kendi tarafından gelen güneşi keser (γh > 0 → sol kanat, γh < 0 → sağ kanat).
 */
export function finShadedFraction({ depth, gap = 0, width, side }, hsaDeg) {
  if (hsaDeg === null || hsaDeg === undefined || !(width > 0) || Math.abs(hsaDeg) >= 90) return 0;
  if ((side === 'left' && hsaDeg <= 0) || (side === 'right' && hsaDeg >= 0)) return 0;
  return clamp((depth * Math.tan(Math.abs(hsaDeg) * D2R) - gap) / width, 0, 1);
}

/** Yan kanadın pencereyi tam gölgelediği yatay gölge açısı eşiği [°] (|γh|) */
export function finCutoff({ depth, gap = 0, width }) {
  if (!(depth > 0)) return 90;
  return Math.atan2(gap + width, depth) * R2D;
}

// ------------------------------------------------------------------ lamel geometrisi

/** Düz yansımasız lamelde doğrudan ışının engelsiz geçen oranı (0…1). profileDeg: −90…90 */
export function slatOpenFraction({ width, spacing, angle = 0 }, profileDeg) {
  if (profileDeg === null || profileDeg === undefined) return 0;
  const a = profileDeg * D2R, c = Math.cos(a);
  if (!(width > 0 && spacing > 0)) return 1;
  const s = Math.abs(Math.sin((angle + profileDeg) * D2R));
  if (c < 1e-9) return s < 1e-9 ? 1 : 0;
  return clamp(1 - (width * s) / (spacing * c), 0, 1);
}

/**
 * Kesme (cut-off) lamel açısı [°]: doğrudan ışını tam kesen en küçük açı (dış kenar aşağı +). Kesemiyorsa null.
 */
export function cutoffSlatAngle({ width, spacing }, profileDeg) {
  if (profileDeg === null || profileDeg === undefined || !(width > 0 && spacing > 0)) return null;
  const r = (spacing * Math.cos(profileDeg * D2R)) / width;
  if (r > 1 + 1e-12) return null;
  const phi = Math.asin(Math.min(1, r)) * R2D - profileDeg;
  return phi > 90 ? null : Math.max(-90, phi);
}

/**
 * Kapalı gök altında düşey pencere için lamelin geometrik dağınık geçirgenliği (lamel yansıması yok sayılır, alt sınır).
 * sky: 'cie-overcast' (varsayılan) | 'uniform' | (elevDeg) → göreli parıltı. n: 2B tümlev çözünürlüğü.
 */
export function slatDiffuseTransmittance(slat, { sky = 'cie-overcast', n = 90 } = {}) {
  const Lf = typeof sky === 'function' ? sky : sky === 'uniform' ? () => 1 : (e) => 1 + 2 * Math.sin(e * D2R);
  let num = 0, den = 0;
  const ne = n, na = 2 * n;
  for (let i = 0; i < ne; i++) {
    const e = ((i + 0.5) / ne) * 90; // yükselti
    const ce = Math.cos(e * D2R);
    for (let j = 0; j < na; j++) {
      const h = -90 + ((j + 0.5) / na) * 180; // pencere normaline göre azimut farkı
      const cosT = ce * Math.cos(h * D2R); // ω·n
      if (cosT <= 0) continue;
      const w = Lf(e) * cosT * ce; // dω ∝ cos e de dh
      const ap = Math.atan2(Math.tan(e * D2R), Math.cos(h * D2R)) * R2D;
      num += w * slatOpenFraction(slat, ap); den += w;
    }
  }
  return den > 0 ? num / den : 0;
}

// ------------------------------------------------------------------ ince levha geometrisi (sonlu elemanlar)

/**
 * Elemanın dış engel levhaları (dünya koordinatında dörtgenler). Yalnız saçak ve yan kanat; lamel / jaluzi / perde
 * geçirgenlik çarpanı olarak işlenir.
 * @returns {Array<{quad:number[][], id:string, kind:string}>}
 */
export function devicePlates(device, frame) {
  const { origin: O, u, v, n, width: W, height: H } = frame;
  const P = (a, b, c) => add(O, add(mul(u, a), add(mul(v, b), mul(n, c))));
  const out = [];
  if (device.kind === 'overhang' && device.depth > 0) {
    const z = H + device.gap;
    out.push({ id: device.id, kind: 'overhang', quad: [P(-device.extL, z, 0), P(W + device.extR, z, 0), P(W + device.extR, z, device.depth), P(-device.extL, z, device.depth)] });
  } else if (device.kind === 'fin' && device.depth > 0) {
    const sides = device.side === 'both' ? ['left', 'right'] : [device.side];
    const b0 = -device.extBottom, b1 = H + device.extTop;
    for (const s of sides) {
      const x = s === 'left' ? -device.gap : W + device.gap;
      out.push({ id: device.id, kind: 'fin', quad: [P(x, b0, 0), P(x, b1, 0), P(x, b1, device.depth), P(x, b0, device.depth)] });
    }
  }
  return out;
}

/** Işın–dörtgen (düzlemsel, dışbükey) kesişimi: origin + t·dir, t > eps */
function rayHitsQuad(o, d, q) {
  const e1 = sub(q[1], q[0]), e2 = sub(q[3], q[0]);
  const nq = cross(e1, e2);
  const den = dot(nq, d);
  if (Math.abs(den) < 1e-12) return false;
  const tt = dot(nq, sub(q[0], o)) / den;
  if (!(tt > 1e-9)) return false;
  const p = add(o, mul(d, tt));
  for (let i = 0; i < 4; i++) {
    const a = q[i], b = q[(i + 1) % 4];
    if (dot(cross(sub(b, a), sub(p, a)), nq) < -1e-12) return false;
  }
  return true;
}

/**
 * Pencerenin güneşten gölgelenen oranı (0…1), sonlu saçak / yan kanatlarla; pencere yüzeyinde samples×samples düzenli
 * örnek noktası. Güneş pencerenin arkasında ya da ufkun altında → 1 (doğrudan güneş yok).
 * @param {object} frame windowFrame çıktısı @param {object[]} devices @param {number[]} sunDir güneşe doğru birim vektör
 */
export function sunShadedFraction(frame, devices, sunDir, { samples = 24 } = {}) {
  if (!(sunDir[2] > 0) || dot(sunDir, frame.n) <= 1e-9) return 1;
  const plates = devices.flatMap((d) => devicePlates(d, frame));
  if (!plates.length) return 0;
  const m = Math.max(2, Math.min(200, Math.round(samples)));
  let hit = 0;
  for (let i = 0; i < m; i++) {
    for (let j = 0; j < m; j++) {
      const o = add(frame.origin, add(mul(frame.u, ((i + 0.5) / m) * frame.width), mul(frame.v, ((j + 0.5) / m) * frame.height)));
      if (plates.some((p) => rayHitsQuad(o, sunDir, p.quad))) hit++;
    }
  }
  return hit / (m * m);
}

/**
 * Saçak / yan kanatları df.js dış engel girdisine çevirir: {positions: Float64Array(9·üçgen), ids: Int32Array(üçgen)}.
 * ids → plates dizisindeki sıra (obstructionRatio işlevi için). Levha yoksa null.
 * @param {Array<{polygon:number[][], outward?:number[], devices:object[]}>} items
 */
export function shadingObstructions(items) {
  const plates = [];
  for (const it of items || []) {
    if (!it?.devices?.length) continue;
    const fr = windowFrame(it.polygon, it.outward || null);
    for (const d of it.devices) plates.push(...devicePlates(d, fr));
  }
  if (!plates.length) return null;
  const pos = new Float64Array(plates.length * 18);
  const ids = new Int32Array(plates.length * 2);
  plates.forEach((p, i) => {
    const [a, b, c, d] = p.quad;
    pos.set([...a, ...b, ...c, ...a, ...c, ...d], i * 18);
    ids[2 * i] = i; ids[2 * i + 1] = i;
  });
  return { positions: pos, ids, plates: plates.map((p) => ({ id: p.id, kind: p.kind })) };
}

// ------------------------------------------------------------------ durum ve geçirgenlik

/**
 * Kontrol kuralına göre etkin durum. ctx: {sunElev, sunAz, winAz, sunlitFraction?} (güneş bilgisi yoksa elle durum).
 *   manual : elemanın seçili durumu
 *   cutoff : güneş pencereye vuruyorsa lamel kesme açısına döner ('tilted'), vurmuyorsa 'open' (yalnız jaluzi)
 *   sun    : güneş pencereye vuruyor ve güneşli oran ≥ minSunlit ise 'closed', değilse 'open' (eşik proje kararıdır)
 * @returns {{state:string, angle?:number|null, sunOnWindow:boolean|null}}
 */
export function resolveState(device, ctx = {}) {
  if (device.kind !== 'blind' && device.kind !== 'screen') return { state: 'fixed', sunOnWindow: null };
  const haveSun = Number.isFinite(ctx.sunElev) && Number.isFinite(ctx.sunAz) && Number.isFinite(ctx.winAz);
  if (device.control === 'manual' || !haveSun) return { state: device.state, angle: device.kind === 'blind' ? device.angle : undefined, sunOnWindow: null };
  const ap = profileAngle(ctx.sunElev, ctx.sunAz, ctx.winAz);
  const sunlit = Number.isFinite(ctx.sunlitFraction) ? ctx.sunlitFraction : 1;
  const on = ap !== null && sunlit >= device.minSunlit && sunlit > 0;
  if (device.control === 'sun') return { state: on ? 'closed' : 'open', angle: device.kind === 'blind' ? device.angle : undefined, sunOnWindow: on };
  // cutoff (jaluzi)
  if (!on) return { state: 'open', angle: device.angle, sunOnWindow: false };
  const phi = cutoffSlatAngle(device, ap);
  return phi === null ? { state: 'closed', angle: null, sunOnWindow: true } : { state: 'tilted', angle: phi, sunOnWindow: true };
}

/**
 * Elemanın dağınık (kapalı gök, DF) görünür geçirgenlik çarpanı ve kaynağı.
 * @returns {{tau:number, source:'none'|'open'|'user'|'geometric'|'opaque'|'missing', state:string, angle?:number|null}}
 *   missing: kapalı geçirgenlik girilmemiş → 0 (opak) alınır ve uyarı verilir
 */
export function deviceTransmittance(device, ctx = {}) {
  if (device.kind === 'overhang' || device.kind === 'fin') return { tau: 1, source: 'none', state: 'fixed' };
  if (device.kind === 'louvre') {
    if (device.tau !== null && device.tau !== undefined) return { tau: device.tau, source: 'user', state: 'fixed' };
    return { tau: slatDiffuseTransmittance(device, ctx), source: 'geometric', state: 'fixed' };
  }
  const r = resolveState(device, ctx);
  if (r.state === 'open') return { tau: 1, source: 'open', state: 'open' };
  if (r.state === 'closed') {
    if (device.tauClosed !== null && device.tauClosed !== undefined) return { tau: device.tauClosed, source: 'user', state: 'closed' };
    return { tau: 0, source: 'missing', state: 'closed' };
  }
  // tilted (jaluzi)
  if (device.tauTilted !== null && device.tauTilted !== undefined && device.control === 'manual') return { tau: device.tauTilted, source: 'user', state: 'tilted', angle: r.angle };
  const ang = r.angle === null || r.angle === undefined ? device.angle : r.angle;
  return { tau: slatDiffuseTransmittance({ ...device, angle: ang }, ctx), source: 'geometric', state: 'tilted', angle: ang };
}

/**
 * Pencere listesine gölgelemeyi uygular (DF / dl-dc girdisi).
 * @param {Array<{key?:string, id?:string, polygon:number[][], tau?:number, outward?:number[]}>} windows
 * @param {object} st normalizeState çıktısı @param {{sun?:{elevation:number, azimuth:number}, sky?:any,
 *   keyOf?:(w, i) => string}} [ctx]
 * @returns {{windows:object[], obstructions:object|null, factors:object[], warnings:string[]}} windows: τ çarpılmış
 *   kopyalar; factors[i]: {key, tau, sunlitFraction?, devices:[{id, kind, state, tau, source}]}
 */
export function applyShading(windows, st, ctx = {}) {
  const keyOf = ctx.keyOf || ((w, i) => String(w?.key ?? w?.id ?? i));
  const warnings = [];
  const factors = [];
  const items = [];
  const out = (windows || []).map((w, i) => {
    const key = keyOf(w, i);
    const devs = devicesFor(st, key);
    if (!devs.length) { factors.push({ key, tau: 1, devices: [] }); return w; }
    const poly = Array.isArray(w) ? w : w.polygon;
    const fr = windowFrame(poly, w.outward || null);
    const fixed = devs.filter((d) => d.kind === 'overhang' || d.kind === 'fin');
    if (fixed.length) items.push({ polygon: poly, outward: w.outward || null, devices: fixed });
    let sunlit;
    const sctx = { sky: ctx.sky };
    if (ctx.sun && fr.azimuth !== null) {
      const sd = sunDirection(ctx.sun.elevation, ctx.sun.azimuth);
      sunlit = 1 - sunShadedFraction(fr, fixed, sd);
      Object.assign(sctx, { sunElev: ctx.sun.elevation, sunAz: ctx.sun.azimuth, winAz: fr.azimuth, sunlitFraction: sunlit });
    }
    let tau = 1;
    const dl = [];
    for (const d of devs) {
      const r = deviceTransmittance(d, sctx);
      tau *= r.tau;
      dl.push({ id: d.id, kind: d.kind, state: r.state, tau: r.tau, source: r.source, angle: r.angle });
      if (r.source === 'missing') warnings.push(t('{key}: {name} kapalı geçirgenliği girilmemiş — opak (τ = 0) alındı', { key, name: d.name || d.id }));
      if (r.source === 'geometric') warnings.push(t('{key}: {name} lamel geçirgenliği geometrik (yansımasız) tahmindir — üretici verisi girilmesi önerilir', { key, name: d.name || d.id }));
    }
    factors.push({ key, tau, sunlitFraction: sunlit, devices: dl });
    if (Array.isArray(w)) return { polygon: w, tau };
    const base = w.tau === undefined || w.tau === null ? 1 : Number(w.tau);
    return { ...w, tau: base * tau };
  });
  return { windows: out, obstructions: shadingObstructions(items), factors, warnings: [...new Set(warnings)] };
}

/**
 * Kutu oda (df.js boxRoom girdisi) pencerelerine durum geçirgenliğini uygular; saçak / kanat engellerini ayrıca döner.
 * Pencere anahtarı: windows[i].key ?? windows[i].id ?? i.
 */
export function shadeBoxRoom(room, st, ctx = {}) {
  const wins = Array.isArray(room?.windows) ? room.windows : [];
  const Wd = Number(room?.width), Dp = Number(room?.depth);
  const polys = wins.map((w) => {
    const u0 = +w.u0, u1 = +w.u1, z0 = +w.z0, z1 = +w.z1;
    if (w.wall === 'south') return [[u0, 0, z0], [u1, 0, z0], [u1, 0, z1], [u0, 0, z1]];
    if (w.wall === 'north') return [[u1, Dp, z0], [u0, Dp, z0], [u0, Dp, z1], [u1, Dp, z1]];
    if (w.wall === 'west') return [[0, u1, z0], [0, u0, z0], [0, u0, z1], [0, u1, z1]];
    return [[Wd, u0, z0], [Wd, u1, z0], [Wd, u1, z1], [Wd, u0, z1]];
  });
  const r = applyShading(wins.map((w, i) => ({ key: w.key ?? w.id ?? String(i), polygon: polys[i], tau: w.tau })), st, ctx);
  return {
    room: { ...room, windows: wins.map((w, i) => ({ ...w, tau: Math.min(1, r.windows[i].tau ?? 1) })) },
    obstructions: r.obstructions, factors: r.factors, warnings: r.warnings,
  };
}
