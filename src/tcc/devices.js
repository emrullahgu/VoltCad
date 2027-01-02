// TCC cihaz modelleri — ortak bant arayüzü (DOM'suz).
//
// Açık eğri biçimi "voltcad.tcc/1" (araştırma belgesi §4.5): {schema, device:{catalogId, type, In, settings}, parametric:{model, tol},
// curves:{min, max}, letThrough:{i2t, ipeak}, source:{type, ref, date, license}}. Uygulama içi kayıt bu biçimin üst kümesidir
// (id, name, color, locked alanları eklenir).
//
// Modeller:
//   MCB-60898  IEC 60898-1 madde 8.6.1 zaman-akım tablosu noktaları (1,13 / 1,45 / 2,55·In) + B/C/D ani açma bölgesi.
//   TM-60947   IEC 60947-2 madde 7.2.1.2, Tablo 6: geleneksel akımlar 1,05 / 1,30·Ir (In ≤ 63 A: 1 sa, > 63 A: 2 sa);
//              ani açma Ii ±%20. Isıl bölgenin ara biçimi üreticiye özgüdür: 6·Ir'deki süre bandı (t6) proje kabulüdür ve
//              6·Ir üzerinde I²t sabit uzatılır. Üretici eğrisi girilirse (curves) onun yerine geçer.
//   ETU-LSIG   Elektronik açma birimi, parametrik:
//              L: t = tr·(6·Ir/I)² (I²t sabit; tr, 6·Ir'deki süre), alma 1,05…1,30·Ir (IEC 60947-2 geleneksel akımları)
//              S: Isd (×Ir) üzerinde sabit tsd ya da "I²t açık": t = max(tsd, tsd·(k·Ir/I)²) (k = i2tRef, varsayılan 10)
//              I: Ii (×In) üzerinde ani açma; G: Ig (×In), tg (toprak arızası — ayrı eğri)
//              Akım toleransları tol.{L,S,I,G} (t(I) = f(I/(1+δ))), sabit süre toleransları tolT.{S,G}.
//   FUSE       Sigorta (gG/aM): nokta tablosu (src/tcc/fuse.js), geleneksel nokta kontrolü IEC 60269-1 Tablo 2.
//   POINTS     Kullanıcı / sayısallaştırılmış nokta tablosu.
// Toleransların ve kabullerin varsayılanları data/tcc/tolerance-presets.json dosyasındadır (düzenlenebilir varsayılan).
import P from '../../data/tcc/tolerance-presets.json' with { type: 'json' };
import { curveFn, minOf, logspace, sampleFn, longest } from './envelope.js';
import { pointsModel } from './fuse.js';
import { decimalSep, getOutLang, N_, t, tc, tOut, tcOut } from '../i18n.js';

export const PRESETS = P;
export const TCC_SCHEMA = 'voltcad.tcc/1';
export const MODELS = {
  'MCB-60898': { label: 'MCB (IEC 60898-1)', type: 'MCB' },
  'TM-60947': { label: t('Kompakt şalter, termik-manyetik (IEC 60947-2)'), type: 'MCCB' },
  'ETU-LSIG': { label: t('Elektronik açma birimi (LSIG)'), type: 'MCCB' },
  FUSE: { label: t('Sigorta gG/aM (nokta tablosu)'), type: 'FUSE' },
  POINTS: { label: t('Nokta tablosu (kullanıcı / sayısallaştırılmış)'), type: 'USER' },
};
export const MODEL_KEYS = Object.keys(MODELS);
export const SOURCE_TYPES = ['standard', 'parametric', 'catalog', 'user', 'digitised'];
/** Ayarlanabilir parametreler (sürgü / öneri): model → anahtarlar */
export const SETTING_KEYS = { 'TM-60947': ['Ir', 'Ii'], 'ETU-LSIG': ['Ir', 'tr', 'Isd', 'tsd', 'Ii', 'Ig', 'tg'] };
export const SETTING_LABEL = {
  Ir: 'Ir [×In]', tr: 'tr [s] (6·Ir)', Isd: 'Isd [×Ir]', tsd: 'tsd [s]', Ii: 'Ii [×In]', Ig: 'Ig [×In]', tg: 'tg [s]', i2tS: t('S: I²t açık'), i2tG: t('G: I²t açık'),
};

const num = (v, d = null) => (v === '' || v == null || !isFinite(+v) ? d : +v);
let seq = 0;
export const newId = () => `t${Date.now().toString(36)}${(seq++).toString(36)}`;

/** Varsayılan ayarlar */
export function defaultSettings(model) {
  if (model === 'TM-60947') return { Ir: 1, Ii: 10 };
  if (model === 'ETU-LSIG') return { Ir: 1, tr: 10, Isd: 6, tsd: 0.1, i2tS: false, Ii: 12, Ig: null, tg: 0.2, i2tG: false };
  return {};
}

/** Yeni cihaz kaydı */
/** Yeni cihaza verilen ad: anma akımını ve türü taşır */
const autoName = (m, In, curve, cls) => (m === 'MCB-60898' ? `${curve}${In}` : m === 'FUSE' ? `${cls} ${In} A` : `${m === 'ETU-LSIG' ? 'ETU' : m === 'TM-60947' ? 'TM' : tc('açma', 'Eğri')} ${In} A`);
const AUTO_NAME = { 'MCB-60898': /^[BCDKZ]\d+(\.\d+)?$/, FUSE: /^(gG|aM) \d+(\.\d+)? A$/, 'ETU-LSIG': /^ETU \d+(\.\d+)? A$/, 'TM-60947': /^TM \d+(\.\d+)? A$/ };
/** Kendiliğinden verilmiş ad anma akımını, eğriyi ve sınıfı izler: 250 A yapılan sigorta raporda "gG 63 A" kalmasın. Kullanıcının yazdığı ada dokunulmaz (yerinde) */
export function followName(d) {
  const m = d?.parametric?.model, v = d?.device;
  if (v?.In > 0 && AUTO_NAME[m]?.test(String(d.name ?? ''))) { const n = autoName(m, v.In, v.curve || 'C', v.fuseClass || 'gG'); if (n !== d.name) d.name = n; }
  return d;
}
export function newTccDevice(model = 'MCB-60898', o = {}) {
  const m = MODELS[model] ? model : 'MCB-60898';
  const In = num(o.In, m === 'MCB-60898' ? 16 : m === 'TM-60947' ? 160 : m === 'ETU-LSIG' ? 400 : m === 'FUSE' ? 63 : 100);
  return normalizeTccDevice({
    id: o.id || newId(),
    name: o.name || autoName(m, In, o.curve || 'C', o.fuseClass || 'gG'),
    color: o.color ?? null,
    locked: !!o.locked,
    device: { catalogId: o.catalogId || null, type: MODELS[m].type, In, curve: o.curve || 'C', fuseClass: o.fuseClass || 'gG', icn3: o.icn3, settings: { ...defaultSettings(m), ...(o.settings || {}) } },
    parametric: { model: m },
    curves: o.curves || { min: [], max: [], unit: 'A' },
    source: o.source || { type: m === 'FUSE' || m === 'POINTS' ? 'user' : m === 'ETU-LSIG' ? 'parametric' : 'standard', ref: '', date: '', license: '' },
  });
}

/** ETU'nun girilmemiş ayarları {anahtar: [en az, en çok]}; geçersiz olanlar atılır */
const normAssumed = (o) => { const L = o && typeof o === 'object' ? ['tr', 'Isd', 'tsd', 'Ii'].filter((k) => Array.isArray(o[k]) && o[k].length === 2 && o[k].every((v) => +v > 0 || (k === 'tsd' && v === 0))) : []; return L.length ? { assumedSet: Object.fromEntries(L.map((k) => [k, o[k].map(Number)])) } : {}; };
/** Eksik alanları tamamlar, türleri düzeltir (eski / elle düzenlenmiş / içe aktarılmış kayıt) */
export function normalizeTccDevice(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const dev = r.device && typeof r.device === 'object' ? r.device : {};
  let model = r.parametric?.model;
  if (model === 'ETU' || model === 'LSIG') model = 'ETU-LSIG';
  if (!MODELS[model]) {
    const t = String(dev.type || r.kind || '').toUpperCase();
    model = t === 'MCB' ? 'MCB-60898' : t === 'FUSE' ? 'FUSE' : t === 'MCCB' || t === 'ACB' ? (dev.settings?.tr != null || dev.settings?.Isd != null ? 'ETU-LSIG' : 'TM-60947') : 'POINTS';
  }
  const set = { ...defaultSettings(model), ...(dev.settings || {}) };
  for (const k of ['Ir', 'tr', 'Isd', 'tsd', 'Ii', 'Ig', 'tg']) if (k in set) set[k] = num(set[k], null);
  set.i2tS = !!set.i2tS; set.i2tG = !!set.i2tG;
  const cv = r.curves && typeof r.curves === 'object' ? r.curves : {};
  const pts = (a) => (Array.isArray(a) ? a.filter((p) => Array.isArray(p) && p.length >= 2 && +p[0] > 0 && +p[1] > 0).map((p) => [+p[0], +p[1]]) : []);
  const lt = r.letThrough && typeof r.letThrough === 'object' ? r.letThrough : {};
  const pm = r.parametric && typeof r.parametric === 'object' ? r.parametric : {};
  return {
    schema: TCC_SCHEMA,
    id: String(r.id || newId()),
    name: String(r.name ?? dev.catalogId ?? model),
    color: Number.isInteger(r.color) ? r.color : null,
    locked: !!r.locked,
    ...(typeof r.panelRef === 'string' && r.panelRef ? { panelRef: r.panelRef } : typeof r.panelLost === 'string' && r.panelLost ? { panelLost: r.panelLost } : {}), // panelLost: panodaki karşılığı silindi, bağ koparıldı (src/panelkeys.js); panelRef: panodan kopyalandı, 'M:pano' | 'C:pano/devre' (src/ext/tccview.js panelDrift)
    device: {
      catalogId: dev.catalogId ?? null, type: dev.type || MODELS[model].type, In: num(dev.In, 0),
      curve: String(dev.curve || 'C').toUpperCase(), fuseClass: dev.fuseClass === 'aM' ? 'aM' : 'gG', settings: set,
      ...(dev.fuseSys === 'NH' || dev.fuseSys === 'D' ? { fuseSys: dev.fuseSys } : {}), // gövde: NH (IEC 60269-2) | D / D0 (IEC 60269-3)
      ...(+dev.icn3 > 0 ? { icn3: +dev.icn3 } : {}), // otomatik sigortada enerji sınıfı 3'ün Icn değeri (A)
    },
    parametric: {
      model,
      tol: pm.tol && typeof pm.tol === 'object' ? { ...pm.tol } : {},
      tolT: pm.tolT && typeof pm.tolT === 'object' ? { ...pm.tolT } : {},
      t6: Array.isArray(pm.t6) && pm.t6.length === 2 ? pm.t6.map(Number) : null,
      steps: pm.steps && typeof pm.steps === 'object' ? { ...pm.steps } : {},
      ...(Array.isArray(pm.assumedIi) && pm.assumedIi.length === 2 && pm.assumedIi.every((v) => +v > 0) ? { assumedIi: pm.assumedIi.map(Number) } : {}),
      ...(normAssumed(pm.assumedSet)),
    },
    curves: { min: pts(cv.min), max: pts(cv.max), unit: cv.unit === 'xIn' ? 'xIn' : 'A' },
    letThrough: { i2t: pts(lt.i2t), i2tPre: pts(lt.i2tPre), ipeak: pts(lt.ipeak), ...(+lt.U > 0 ? { U: +lt.U } : {}) },
    source: { type: SOURCE_TYPES.includes(r.source?.type) ? r.source.type : 'user', ref: String(r.source?.ref || ''), date: String(r.source?.date || ''), license: String(r.source?.license || '') },
  };
}

/** Açık JSON biçimi (§4.5): uygulama alanları (id/ad/renk/kilit) dışarıda bırakılmaz, "app" altında taşınır */
export function toOpenJson(dev) {
  const d = normalizeTccDevice(dev);
  return {
    schema: TCC_SCHEMA,
    device: { catalogId: d.device.catalogId, type: d.device.type, In: d.device.In, curve: d.parametric.model === 'MCB-60898' ? d.device.curve : undefined, fuseClass: d.parametric.model === 'FUSE' ? d.device.fuseClass : undefined, fuseSys: d.device.fuseSys, icn3: d.device.icn3, settings: d.device.settings },
    parametric: { model: d.parametric.model, tol: d.parametric.tol, tolT: d.parametric.tolT, ...(d.parametric.t6 ? { t6: d.parametric.t6 } : {}), ...(Object.keys(d.parametric.steps).length ? { steps: d.parametric.steps } : {}), ...(d.parametric.assumedIi ? { assumedIi: d.parametric.assumedIi } : {}), ...(d.parametric.assumedSet ? { assumedSet: d.parametric.assumedSet } : {}) },
    curves: d.curves,
    letThrough: d.letThrough,
    source: d.source,
    app: { id: d.id, name: d.name, locked: d.locked },
  };
}
/** Açık JSON (tek nesne ya da dizi) → cihaz listesi; şema dışı nesneler hata listesine yazılır */
export function fromOpenJson(obj) {
  const list = Array.isArray(obj) ? obj : Array.isArray(obj?.devices) ? obj.devices : [obj];
  const devices = [], errors = [];
  list.forEach((o, i) => {
    if (!o || typeof o !== 'object' || (o.schema && o.schema !== TCC_SCHEMA)) { errors.push(t('{n}. kayıt: şema "{schema}" değil', { n: i + 1, schema: TCC_SCHEMA })); return; }
    const d = normalizeTccDevice({ ...o, id: o.app?.id || o.id, name: o.app?.name || o.name || o.device?.catalogId, locked: o.app?.locked });
    const v = validateTccDevice(d);
    if (v.errors.length) errors.push(t('{n}. kayıt ({name}): {errors}', { n: i + 1, name: d.name, errors: v.errors.join('; ') }));
    devices.push(d);
  });
  return { devices, errors };
}

/** Ayar / veri doğrulaması: {errors, warnings} */
export function validateTccDevice(d) {
  const errors = [], warnings = [];
  const m = d.parametric.model, s = d.device.settings, In = d.device.In;
  if (!(In > 0) && m !== 'POINTS') errors.push(t('In > 0 olmalı'));
  if (m === 'MCB-60898' && !P.mcb.mag[d.device.curve]) errors.push(t('bilinmeyen MCB eğrisi: {curve}', { curve: d.device.curve }));
  if (m === 'MCB-60898' && (d.device.curve === 'K' || d.device.curve === 'Z')) warnings.push(t('{curve} eğrisi IEC 60898-1\'de tanımlı değil — ani açma katları tipik kabul', { curve: d.device.curve }));
  if (m === 'TM-60947' || m === 'ETU-LSIG') {
    if (!(s.Ir > 0)) errors.push(t('Ir > 0 olmalı')); else if (s.Ir > 1 + 1e-9) warnings.push(t('Ir > 1·In (ayar anma akımını aşıyor)'));
    if (s.Ii != null && !(s.Ii > 0)) errors.push(t('Ii > 0 olmalı (kapalı için boş bırakın)'));
  }
  if (m === 'TM-60947' && !(s.Ii > 0)) errors.push(t('Ii > 0 olmalı'));
  if (m === 'ETU-LSIG') {
    if (!(s.tr > 0)) errors.push(t('tr > 0 olmalı'));
    if (s.Isd != null && !(s.Isd > 1)) errors.push(t('Isd > 1·Ir olmalı (kapalı için boş bırakın)'));
    if (s.Isd != null && !(s.tsd >= 0)) errors.push(t('tsd ≥ 0 olmalı'));
    if (s.Ig != null && !(s.Ig > 0)) errors.push(t('Ig > 0 olmalı (kapalı için boş bırakın)'));
    if (s.Ig != null && !(s.tg >= 0)) errors.push(t('tg ≥ 0 olmalı'));
    if (s.Isd != null && s.Ii != null && s.Isd * s.Ir >= s.Ii) warnings.push(t('Isd·Ir ≥ Ii: S bölgesi ani açmanın üstünde kalıyor'));
    if (s.Isd == null && s.Ii == null) warnings.push(t('S ve I kapalı: kısa devrede yalnız L bölgesi açar'));
  }
  return { errors, warnings };
}

/** Girilmemiş (kabul edilen) Ii aralığı [en az, en çok] ×In; kullanıcı Ii'yi değiştirdiyse null */
export const assumedIi = (d) => { const a = d?.parametric?.assumedIi; return a && Math.abs(a[1] - d.device.settings.Ii) < 1e-9 ? a : null; };
/** Herhangi bir ayarın girilmemiş (kabul edilen) aralığı [en az, en çok]; girildiyse null */
export const assumedOf = (d, key) => (key === 'Ii' && assumedIi(d)) || (d?.device?.settings?.[key] != null && d.parametric?.assumedSet?.[key]) || null;

const tolOf = (d, key, def) => { const v = d.parametric.tol?.[key]; return Array.isArray(v) && v.length === 2 ? v.map(Number) : def; };
const tolTOf = (d, key, def) => { const v = d.parametric.tolT?.[key]; return Array.isArray(v) && v.length === 2 ? v.map(Number) : def; };

/** En küçük I (≥ başlangıç) için tmax(I) ≤ t: kısa devre ("hızlı") bölgesinin başlangıç akımı */
function fastCurrent(tmax, Ia, t = P.mcb.magTime) {
  if (!(Ia > 0)) return Infinity;
  const xs = logspace(Ia, Ia * 1e4, 500);
  let prev = Ia;
  for (const x of xs) {
    if (tmax(x) <= t) { let a = prev, b = x; for (let i = 0; i < 40; i++) { const m = Math.sqrt(a * b); if (tmax(m) <= t) b = m; else a = m; } return b; }
    prev = x;
  }
  return Infinity;
}

/**
 * Parametrik modelli (MCB / TM / ETU) cihazda curves noktaları modelin yerine geçebilir mi? Geçemezse nedeni, geçerse null.
 * Eğri en az bir dalda 2 nokta içermeli ve (birim A iken) In'in üstüne çıkmalı; "[[1,05, 7200]]" gibi tek noktalı
 * geleneksel akım işaretleri (In katı, birimsiz) ya da tamamı In'in altında kalan noktalar eğri sayılmaz.
 */
export function overrideIssue(d) {
  const cv = d.curves || {}, In = +d.device?.In || 0;
  const mn = cv.min || [], mx = cv.max || [];
  if (mn.length < 2 && mx.length < 2) return t('eğri için en az 2 nokta gerekli (tek nokta geleneksel akım işareti sayıldı)');
  if (cv.unit !== 'xIn' && In > 0) {
    const Imax = Math.max(...[...mn, ...mx].map((p) => +p[0]));
    if (Imax < In) return t('tüm noktalar In = {In} A altında — birim ×In olabilir (birim seçimini denetleyin)', { In });
  }
  return null;
}

/**
 * Cihazın açma modeli: {tmin(I), tmax(I), pickLo, pickHi, instI, breaks, handles, ground, errors, warnings, notes, basis, label}
 * Açmama: Infinity. Akımlar A.
 */
export function tripModel(raw) {
  const d = raw?.schema === TCC_SCHEMA && raw.parametric ? raw : normalizeTccDevice(raw);
  const v = validateTccDevice(d);
  const m = d.parametric.model, In = d.device.In, s = d.device.settings;
  let out;
  const hasPts = d.curves.min.length || d.curves.max.length;
  const ptsWhy = hasPts && m !== 'FUSE' && m !== 'POINTS' ? overrideIssue(d) : null;
  if (v.errors.length) out = { errors: [...v.errors], warnings: [], notes: [], tmin: () => Infinity, tmax: () => Infinity, breaks: [], handles: [] };
  else if (m === 'FUSE' || m === 'POINTS' || (hasPts && !ptsWhy)) { out = pointsModel(d); if (m !== 'FUSE' && m !== 'POINTS') out.notes.push(t('Üretici / kullanıcı eğrisi parametrik modelin yerine kullanıldı')); }
  else if (m === 'MCB-60898') out = mcbModel(d);
  else if (m === 'TM-60947') out = tmModel(d);
  else out = etuModel(d);
  if (ptsWhy) (out.warnings ||= []).push(t('Eğri noktaları yok sayıldı, parametrik model kullanıldı: {why}', { why: ptsWhy }));
  out.errors ||= []; out.warnings = [...v.warnings, ...(out.warnings || [])]; out.notes ||= [];
  out.model = m; out.dev = d; out.ok = !out.errors.length;
  out.basis ||= t('standart noktaları');
  out.label = deviceLabel(d);
  if (out.ok) {
    if (!(out.pickLo > 0)) out.pickLo = In || 1;
    if (!(out.pickHi > 0)) out.pickHi = out.pickLo;
    out.instI = fastCurrent(out.tmax, out.pickHi);
  } else { out.pickLo = out.pickHi = In || 1; out.instI = Infinity; }
  void s;
  return out;
}

/** t süresi içinde kesin açma sağlayan en küçük akım Ia(t) [A]; MCB'de ani açma üst sınırı (IEC 60898-1, güvenli taraf) */
export function iaFor(model, t) {
  if (!model?.ok || !(t > 0)) return null;
  if (model.model === 'MCB-60898' && Array.isArray(model.breaks) && model.breaks[1] > 0) {
    // ısıl bölgenin ara biçimi standartla tanımlı değildir: 5 s'ye kadar ani açma üst sınırı esas alınır
    if (t <= 5 + 1e-9 || !(model.tmax(model.breaks[1] * 0.999) <= t)) return model.breaks[1];
  }
  let lo = Math.max(1e-6, model.pickLo * 0.999), hi = Math.max(lo * 2, isFinite(model.instI) ? model.instI * 1.01 : lo * 2);
  let g = 0;
  while (!(model.tmax(hi) <= t) && g++ < 60) hi *= 2;
  if (!(model.tmax(hi) <= t)) return Infinity;
  if (model.tmax(lo) <= t) return lo;
  for (let i = 0; i < 70; i++) { const m = Math.sqrt(lo * hi); if (model.tmax(m) <= t) hi = m; else lo = m; }
  return hi;
}
/**
 * Otomatik kesmede kullanılan Ia (PANO ve BOYUTLANDIR ortak): iaFor; termik-manyetik cihazda ısıl bölgenin biçimi üretici verisi
 * değil proje kabulüyse (t6 girilmemiş) kesin açma yalnız ani bölgede sayılır: 1,2·Ii. Model geçersizse null, sürede açmıyorsa Infinity
 */
export const tripIa = (model, t) => (model?.ok && model.model === 'TM-60947' && model.std && !model.dev.parametric.t6 ? model.breaks[1] : iaFor(model, t));
/** Ani açmama sınırı: cihazın t'den (0,1 s) kısa sürede açabileceği en küçük akım (A); hiç açmıyorsa Infinity, model geçersizse null */
export function noTripI(model, t = P.mcb.magTime) {
  if (!model?.ok) return null;
  const fast = (I) => model.tmin(I) < t * (1 - 1e-6);
  let lo = model.pickLo * 0.99, hi = lo * 2, g = 0;
  while (!fast(hi) && g++ < 40) hi *= 2;
  if (!fast(hi)) return Infinity;
  if (fast(lo)) return lo;
  for (let i = 0; i < 60; i++) { const m = Math.sqrt(lo * hi); if (fast(m)) hi = m; else lo = m; }
  return hi;
}

/** Ayarlanabilir cihazın (IEC 60947-2) aşırı yük ayarı Ir [A]; In'den farklıysa Ib ≤ In ≤ Iz koşulunda In'in yerine geçer (IEC 60364-4-43 433.1). Ayarsız cihazda ya da Ir = In ise null */
export const overloadSet = (d) => { const m = d?.parametric?.model, Ir = m === 'TM-60947' || m === 'ETU-LSIG' ? +d.device.settings?.Ir : 0, In = +d?.device?.In; return Ir > 0 && In > 0 && Math.abs(Ir - 1) > 1e-9 ? Ir * In : null; };

/** Cihazın girilmiş eğrisi gerçekten kullanılıyor mu (tripModel ile aynı kural): yok sayılan noktalar (tek nokta, birimi yanlış) kanıt değildir, model standart / kabul değerleriyle çalışır */
export const ownCurve = (d) => { const c = d?.curves, m = d?.parametric?.model; return !!(c?.min?.length || c?.max?.length) && (m === 'FUSE' || m === 'POINTS' || !overrideIssue(d)); };
/** K / Z eğrili MCB: ani açma aralığı standartta değil, tipik üretici değeridir */
export const isTyp = (d) => d?.parametric?.model === 'MCB-60898' && (d.device.curve === 'K' || d.device.curve === 'Z');

function mcbModel(d) {
  const In = d.device.In, c = P.mcb.conventional, [m1, m2] = P.mcb.mag[d.device.curve];
  const tMag = P.mcb.magTime, tMin = P.mcb.tInstMin, tMax = P.mcb.tInstMax;
  const fLo = curveFn([[c.Int * In, c.t], [c.I255 * In, c.t255min], [m1 * In, tMag]], { beyond: 'inf' });
  const fHi = curveFn([[c.It * In, c.t], [c.I255 * In, In > 32 ? c.t255maxGt32 : c.t255maxLe32], [m2 * In, tMag]], { beyond: 'inf' });
  return {
    basis: isTyp(d) ? t('Ani açma aralığı tipik üretici değeri ({curve}: {m1}…{m2}·In); öbür noktalar IEC 60898-1 madde 8.6.1', { curve: d.device.curve, m1, m2: String(m2).replace('.', decimalSep()) }) : t('IEC 60898-1 madde 8.6.1 noktaları ({curve}: {m1}…{m2}·In)', { curve: d.device.curve, m1, m2 }),
    std: { magLo: m1 * In, magHi: m2 * In },
    // alt sınırın kendisinde cihaz açmaz (IEC 60898-1 Tablo 7; kompakt şalterde IEC 60947-2 8.3.3.1.2): açma onun üstünde başlar
    tmin: (I) => (I > m1 * In * (1 + 1e-9) ? tMin : I > c.Int * In ? fLo(I) : Infinity),
    tmax: (I) => (I >= m2 * In ? tMax : I >= c.It * In ? fHi(I) : Infinity),
    pickLo: c.Int * In, pickHi: c.It * In, breaks: [m1 * In, m2 * In], handles: [],
    marks: [{ I: c.Int * In, t: c.t, label: '1,13·In' }, { I: c.It * In, t: c.t, label: '1,45·In' }],
    notes: [t('Ani açma bölgesi süreleri ({tMin}…{tMax} s) tipik kabuldür; < 0,1 s bölgesinde üretici I²t / seçicilik tablosu esastır', { tMin, tMax })],
  };
}

function tmModel(d) {
  const In = d.device.In, s = d.device.settings, c = P.tm.conventional;
  const IrA = s.Ir * In, IiA = s.Ii * In, Tc = In <= 63 ? c.tLe63 : c.tGt63;
  const [t6lo, t6hi] = d.parametric.t6 || [P.tm.t6Min, P.tm.t6Max];
  const tolI = tolOf(d, 'I', P.tm.tol.I);
  const th = (Ip, t6) => { const f = curveFn([[Ip, Tc], [6 * IrA, t6]], { beyond: 'inf' }); return (I) => (I < Ip * (1 + 1e-12) ? Infinity : I <= 6 * IrA ? f(I) : t6 * (6 * IrA / I) ** 2); };
  const thLo = th(c.Int * IrA, t6lo), thHi = th(c.It * IrA, t6hi);
  const as = assumedIi(d), iLo = (as ? as[0] * In : IiA) * (1 + tolI[0]), iHi = IiA * (1 + tolI[1]);
  return {
    basis: t('IEC 60947-2 geleneksel akımlar (1,05 / 1,30·Ir, {hours} sa) + Ii ±%{tol}; ısıl bölge biçimi proje kabulü (6·Ir\'de {t6lo}…{t6hi} s)', { hours: Tc / 3600, tol: Math.round(tolI[1] * 100), t6lo, t6hi }),
    std: { magLo: iLo, magHi: iHi },
    tmin: (I) => (I > iLo * (1 + 1e-9) ? Math.min(P.tm.tInstMin, thLo(I)) : thLo(I)),
    tmax: (I) => (I >= iHi ? P.tm.tInstMax : thHi(I)),
    pickLo: c.Int * IrA, pickHi: c.It * IrA, breaks: [iLo, iHi],
    handles: [{ param: 'Ir', I: 6 * IrA, t: Math.sqrt(t6lo * t6hi), axis: 'I', scale: 1 / (6 * In) }, { param: 'Ii', I: IiA, t: 0.05, axis: 'I', scale: 1 / In }],
    marks: [{ I: c.Int * IrA, t: Tc, label: '1,05·Ir' }, { I: c.It * IrA, t: Tc, label: '1,30·Ir' }],
    notes: [t('Termik bölgenin ara biçimi üreticiye özgüdür: 6·Ir süre bandı proje kabulü — üretici eğrisini nokta tablosu olarak girin')],
  };
}

function etuModel(d) {
  const In = d.device.In, s = d.device.settings, E = P.etu;
  // girilmemiş ayarlar: en erken açma aralığın en küçük, en geç açma en büyük değerleriyle
  const side = (i) => ({ ...s, ...Object.fromEntries(Object.keys(d.parametric.assumedSet || {}).filter((k) => assumedOf(d, k)).map((k) => [k, assumedOf(d, k)[i]])) }), sLo = side(0), sHi = side(1);
  const IrA = s.Ir * In;
  const tL = tolOf(d, 'L', E.tol.L), tS = tolOf(d, 'S', E.tol.S), tI = tolOf(d, 'I', E.tol.I), tG = tolOf(d, 'G', E.tol.G);
  const ttS = tolTOf(d, 'S', E.tolT.S), ttG = tolTOf(d, 'G', E.tolT.G);
  const [pL0, pL1] = Array.isArray(d.parametric.tol?.pickupL) ? d.parametric.tol.pickupL : E.pickupL;
  const fL = (I, q) => q.tr * (6 * IrA / I) ** 2;
  const lo = [(I) => (I > pL0 * IrA ? fL(I / (1 + tL[0]), sLo) : Infinity)];
  const hi = [(I) => (I >= pL1 * IrA ? fL(I / (1 + tL[1]), sHi) : Infinity)];
  const breaks = [], handles = [{ param: 'Ir', param2: 'tr', I: 6 * IrA, t: s.tr, axis: 'both', scale: 1 / (6 * In) }];
  const notes = [];
  if (s.Isd != null) {
    const IsdA = s.Isd * IrA, Iref = E.i2tRef * IrA;
    const g = (I, q) => (s.i2tS ? Math.max(q.tsd, q.tsd * (Iref / I) ** 2) : q.tsd);
    const a = sLo.Isd * IrA * (1 + tS[0]), b = sHi.Isd * IrA * (1 + tS[1]);
    lo.push((I) => (I > a ? g(I / (1 + tS[0]), sLo) * (1 + ttS[0]) : Infinity));
    hi.push((I) => (I >= b ? g(I / (1 + tS[1]), sHi) * (1 + ttS[1]) : Infinity));
    breaks.push(a, b);
    handles.push({ param: 'Isd', param2: 'tsd', I: IsdA, t: Math.max(s.tsd, 1e-3), axis: 'both', scale: 1 / IrA });
    if (s.i2tS) notes.push(t('S bölgesi I²t açık: t = tsd·({ref}·Ir/I)², en az tsd (referans akım proje kabulü)', { ref: E.i2tRef }));
  }
  if (s.Ii != null) {
    const IiA = s.Ii * In, a = sLo.Ii * In * (1 + tI[0]), b = sHi.Ii * In * (1 + tI[1]);
    lo.push((I) => (I > a ? E.tInstMin : Infinity));
    hi.push((I) => (I >= b ? E.tInstMax : Infinity));
    breaks.push(a, b);
    handles.push({ param: 'Ii', I: IiA, t: E.tInstMax, axis: 'I', scale: 1 / In });
  }
  let ground = null;
  if (s.Ig != null) {
    const IgA = s.Ig * In, Iref = E.i2tGRef * IgA;
    const g = (I) => (s.i2tG ? Math.max(s.tg, s.tg * (Iref / I) ** 2) : s.tg);
    const a = IgA * (1 + tG[0]), b = IgA * (1 + tG[1]);
    ground = {
      tmin: (I) => (I > a ? g(I / (1 + tG[0])) * (1 + ttG[0]) : Infinity),
      tmax: (I) => (I >= b ? g(I / (1 + tG[1])) * (1 + ttG[1]) : Infinity),
      pickLo: a, pickHi: b, breaks: [a, b],
      handle: { param: 'Ig', param2: 'tg', I: IgA, t: Math.max(s.tg, 1e-3), axis: 'both', scale: 1 / In, ground: true },
    };
  }
  notes.push(t('L: t = tr·(6·Ir/I)², alma {p0}…{p1}·Ir; akım toleransları L ±%{tL}, S ±%{tS}, I ±%{tI} (üretici beyanı — düzenlenebilir varsayılan)', { p0: pL0, p1: pL1, tL: Math.round(tL[1] * 100), tS: Math.round(tS[1] * 100), tI: Math.round(tI[1] * 100) }));
  return {
    basis: t('parametrik ETU-LSIG (formül), toleranslar düzenlenebilir varsayılan'),
    tmin: minOf(lo), tmax: minOf(hi), pickLo: pL0 * IrA, pickHi: pL1 * IrA, breaks, handles, ground, notes,
    marks: [{ I: pL0 * IrA, t: null, label: '1,05·Ir' }, { I: pL1 * IrA, t: null, label: '1,30·Ir' }],
  };
}

/** Kısa etiket. out: çizime / rapora yazılır (belgenin çıktı dili) — varsayılan arayüz dili */
export function deviceLabel(d, o = {}) {
  const lt = d.letThrough, icn3 = d.parametric?.model === 'MCB-60898' && d.device.icn3;
  return `${baseLabel(d, o)}${d.device?.fuseSys && d.parametric.model === 'FUSE' ? ` ${d.device.fuseSys}` : ''}${icn3 ? ` [${icn3}/3]` : ''}${lt?.i2t?.length || lt?.i2tPre?.length || lt?.ipeak?.length ? ' + I²t' : ''}`;
}
function baseLabel(d, { out = false } = {}) {
  const T = out ? tOut : t, ds = out ? decimalSep(getOutLang()) : decimalSep();
  const m = d.parametric?.model, In = d.device?.In, s = d.device?.settings || {};
  const f = (v) => (v == null ? T('kapalı') : String(+(+v).toFixed(3)).replace('.', ds));
  if (m === 'MCB-60898') return `${d.device.curve}${In} (${isTyp(d) ? T(N_('tipik aralık')) : 'IEC 60898-1'})`;
  if (m === 'TM-60947') { const a = assumedIi(d); return `TM In ${In} A, Ir ${f(s.Ir)}, Ii ${a && a[0] !== a[1] ? `${f(a[0])}…` : ''}${f(s.Ii)}${a ? ` ${T('(kabul)')}` : ''}`; }
  if (m === 'ETU-LSIG') { const r = (k) => { const a = assumedOf(d, k); return a ? `${f(a[0])}…${f(a[1])}` : f(s[k]); }; return `ETU In ${In} A — L ${f(s.Ir)}/${r('tr')} s, S ${r('Isd')}/${r('tsd')} s${s.i2tS ? ' I²t' : ''}, I ${r('Ii')}${s.Ig != null ? `, G ${f(s.Ig)}/${f(s.tg)} s` : ''}${['tr', 'Isd', 'tsd', 'Ii'].some((k) => assumedOf(d, k)) ? ` ${T('(kabul)')}` : ''}`; }
  if (m === 'FUSE') return `${d.device.fuseClass} ${In} A`;
  return In ? T('Eğri {In} A', { In }) : (out ? tcOut : tc)('açma', 'Eğri');
}

/**
 * Grafik bandı: {lo: [[I,t]], hi: [[I,t]], segsLo, segsHi, ground?} — 200 noktalı log ızgara + eşik basamakları.
 * @param {{I0, I1, n, T0, T1}} o
 */
export function deviceBand(dev, o = {}) {
  const M = dev && dev.tmin && dev.tmax ? dev : tripModel(dev);
  const I0 = o.I0 ?? Math.max(1e-3, M.pickLo * 0.9), I1 = o.I1 ?? M.pickLo * 1e3, n = o.n ?? 200;
  const opt = { I0, I1, n, breaks: M.breaks || [], T0: o.T0 ?? 1e-4, T1: o.T1 ?? 1e5 };
  const segsLo = sampleFn(M.tmin, opt), segsHi = sampleFn(M.tmax, opt);
  const res = { lo: longest(segsLo), hi: longest(segsHi), segsLo, segsHi, model: M };
  if (M.ground) {
    const g = { ...opt, breaks: M.ground.breaks };
    res.ground = { lo: longest(sampleFn(M.ground.tmin, g)), hi: longest(sampleFn(M.ground.tmax, g)) };
  }
  return res;
}

/** Ayarı uygular (adımlara oturtmaz); bilinmeyen anahtar yok sayılır. Kopya döndürmez, cihazı değiştirir. */
export function applySetting(dev, key, value) {
  if (!(key in SETTING_LABEL)) return dev;
  if (key === 'Ii') delete dev.parametric.assumedIi; // girilen ayar artık kabul değildir
  if (dev.parametric.assumedSet) { const { [key]: _, ...rest } = dev.parametric.assumedSet; if (Object.keys(rest).length) dev.parametric.assumedSet = rest; else delete dev.parametric.assumedSet; }
  dev.device.settings[key] = key === 'i2tS' || key === 'i2tG' ? !!value : value == null || value === '' ? null : +value;
  return dev;
}

/** Ayarın adım listesi (cihaz kendi listesini taşıyorsa o, yoksa ön ayar) */
export function stepsOf(dev, key) {
  const own = dev.parametric?.steps?.[key];
  if (Array.isArray(own) && own.length) return own.map(Number).filter((x) => x > 0).sort((a, b) => a - b);
  const m = dev.parametric?.model;
  const src = m === 'TM-60947' ? P.tm.steps : m === 'ETU-LSIG' ? P.etu.steps : {};
  return Array.isArray(src[key]) ? [...src[key]] : [];
}

// ---------------------------------------------------------------- katalog ve eski biçim dönüşümü

const pick = (v, which) => {
  if (Array.isArray(v)) { const a = v.map(Number).filter(isFinite); if (!a.length) return null; return which === 'max' ? Math.max(...a) : which === 'min' ? Math.min(...a) : a[Math.floor(a.length / 2)]; }
  return num(v, null);
};

/** Ii girilmemiş kompakt şalterde kabul: üst cihaz olarak en küçük Ii (×In) — eğrinin ani açma alt sınırı (en çok 8·In), ±%20 ile; alt cihaz olarak 10·In */
export const iiLowX = (curve) => Math.min((P.mcb.mag[curve] || P.mcb.mag.B)[0], 8) / 0.8;
/** Katalog kaydının tek ve belirli Ii ayarı (×In); ayar aralığıysa ya da hiç yazılmamışsa null */
export function recordIiX(rec) {
  const p = rec?.trip?.params || {};
  return num(p.Ii_x, null) ?? (pick(p.Ii, 'min') === pick(p.Ii, 'max') ? pick(p.Ii, 'max') : null);
}

/** ETU kaydında tek değeri olmayan ayarların aralığı: kaydın aralığı, hiç yazılmamışsa ön ayar adımlarının uçları (null: bölge kapalı) */
export function recordEtuRanges(rec) {
  const p = rec?.trip?.params || {}, out = {};
  for (const k of ['tr', 'Isd', 'tsd', 'Ii']) {
    if (p[k] === null || (k === 'tsd' && p.Isd === null)) continue;
    const v = pick(p[k], 'min') == null ? P.etu.steps[k] : p[k], a = [pick(v, 'min'), pick(v, 'max')];
    if ((a[0] > 0 || (k === 'tsd' && a[0] === 0)) && a[1] > a[0]) out[k] = a; // tsd = 0: gecikmesiz, geçerli ayardır
  }
  return out;
}

/**
 * Katalog kaydını (src/catalog.js, trip verisi) TCC cihazına çevirir.
 * trip.kind: MCB → MCB-60898; TM → TM-60947 (params.Ii_x, params.Ir); ETU → ETU-LSIG (params.Ir/tr/Isd/tsd/Ii/Ig/tg: sayı ya da aralık/liste);
 * FUSE → sigorta (curve_points lo → min, hi → max, unit). Liste (3+ eleman) ayar adımı olarak saklanır.
 */
export function tccFromCatalog(rec, In = null) {
  if (!rec) return null;
  const I = num(In, null) || rec.electrical?.In?.[0];
  if (!(I > 0)) return null;
  const tr = rec.trip || {}, p = tr.params || {}, tk = tr.kind;
  const base = { catalogId: rec.id, In: I, name: rec.partNo ? `${rec.partNo} ${I} A` : `${rec.description?.slice(0, 40) || rec.id} ${I} A`, source: { type: 'catalog', ref: tr.ref || rec.source?.ref || '', date: rec.source?.date || '', license: '' } };
  let d;
  if (rec.kind === 'FUSE' || tk === 'FUSE') {
    const cp = tr.curve_points || {};
    d = newTccDevice('FUSE', { ...base, fuseClass: p.class === 'aM' || p.cls === 'aM' ? 'aM' : 'gG', curves: { min: cp.lo || [], max: cp.hi || [], unit: cp.unit === 'xIn' ? 'xIn' : 'A' } });
  } else if (tk === 'ETU') {
    const steps = {};
    for (const k of ['Ir', 'tr', 'Isd', 'tsd', 'Ii', 'Ig', 'tg']) if (Array.isArray(p[k]) && p[k].length > 2) steps[k] = p[k].map(Number);
    const settings = { Ir: pick(p.Ir, 'max') ?? 1, tr: pick(p.tr, 'mid') ?? 10, Isd: p.Isd === null ? null : pick(p.Isd, 'mid') ?? 6, tsd: pick(p.tsd, 'min') ?? 0.1, i2tS: !!p.i2tS, Ii: p.Ii === null ? null : pick(p.Ii, 'max') ?? 12, Ig: pick(p.Ig, 'min'), tg: pick(p.tg, 'min') ?? 0.2, i2tG: !!p.i2tG };
    d = newTccDevice('ETU-LSIG', { ...base, settings });
    d.parametric.steps = steps;
  } else if (rec.kind === 'MCCB' || rec.kind === 'ACB' || tk === 'TM') {
    d = newTccDevice('TM-60947', { ...base, settings: { Ir: pick(p.Ir, 'max') ?? 1, Ii: num(p.Ii_x, null) ?? pick(p.Ii, 'max') ?? 10 } });
    if (recordIiX(rec) == null) d.parametric.assumedIi = [pick(p.Ii, 'min') ?? iiLowX('C'), d.device.settings.Ii]; // ayar bilinmiyor: kaydın aralığı ya da kabul
    if (Array.isArray(p.Ir) && p.Ir.length > 2) d.parametric.steps.Ir = p.Ir.map(Number);
  } else if (rec.kind === 'MCB' || rec.kind === 'RCBO' || tk === 'MCB') {
    d = newTccDevice('MCB-60898', { ...base, curve: p.curve || 'C' });
    d.name = `${d.device.curve}${I}${rec.partNo ? ' ' + rec.partNo : ''}`;
  } else return null;
  if (tr.tol && typeof tr.tol === 'object') d.parametric.tol = { ...d.parametric.tol, ...tr.tol };
  if (Array.isArray(tr.i2t)) d.letThrough.i2t = tr.i2t.filter((x) => Array.isArray(x));
  if (Array.isArray(tr.i2tPre)) d.letThrough.i2tPre = tr.i2tPre.filter((x) => Array.isArray(x));
  if (Array.isArray(tr.ipeak)) d.letThrough.ipeak = tr.ipeak.filter((x) => Array.isArray(x));
  return normalizeTccDevice(d);
}

/** Eski seçicilik biçimi ({kind:'MCB', curve, In} | {kind:'MCCB', In, Ii, IiLo?}) ya da TCC kaydı → TCC kaydı. IiLo: Ii girilmemiş, IiLo…Ii kabul edilmiş */
export function tccFromLegacy(x) {
  if (!x) return null;
  if (x.schema === TCC_SCHEMA || x.parametric) return normalizeTccDevice(x);
  const k = String(x.kind || '').toUpperCase();
  const lt = (d) => { if (x.let) d.letThrough.i2t = [x.let]; return d; }; // pano ana şalterinin elle girilen I²t değeri [Icn, I²t]
  if (k === 'MCB') return lt(newTccDevice('MCB-60898', { In: x.In, curve: x.curve || 'C', catalogId: x.catalogId, icn3: x.icn3 }));
  if (k === 'MCCB') {
    const d = newTccDevice('TM-60947', { In: x.In, catalogId: x.catalogId, settings: { Ir: x.Ir ? x.Ir / x.In : 1, Ii: (+x.Ii || 10 * x.In) / x.In } });
    if (+x.IiLo > 0) d.parametric.assumedIi = [x.IiLo / x.In, d.device.settings.Ii];
    return lt(d);
  }
  if (k === 'ETU') return newTccDevice('ETU-LSIG', { In: x.In, catalogId: x.catalogId, settings: x.settings || {} });
  if (k === 'FUSE') return newTccDevice('FUSE', { In: x.In, catalogId: x.catalogId, curves: x.curves, fuseClass: x.fuseClass });
  return null;
}
