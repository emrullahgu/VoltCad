// Aydınlatma enerjisi — saf mantık (DOM yok). Arayüz ve kayıt: src/ext/lightenergy.js · Belge: docs/features/lightenergy.md
//
//  1. LPD (aydınlatma güç yoğunluğu): LPD = ΣP / A [W/m²]; normalize LPD = ΣP / (A · Ē/100) [W/(m²·100 lx)].
//     Sınırlar src/rules/lpd-limits.json (varsayılan BOŞ; kullanıcı kendi doğruladığı değerleri yükler).
//  2. LENI (EN 15193-1:2017 basit yöntem; madde numaraları doğrulanmalı):
//       W_L = Σ Pn · FC · FO · (tD · FD + tN) / 1000            [kWh/a]
//       W_P = Σ { Ppc · [ty − (tD + tN)] + Pem · te } / 1000      [kWh/a]
//       LENI = (W_L + W_P) / A                                    [kWh/(m²·a)]
//     Varsayılanlar (tD/tN, FOC, FA bağıntısı, FD,C, parazitik) src/rules/en15193-defaults.json içindedir ve
//     "doğrulanmalı" etiketlidir. Bölge, sahne / kontrol grubu kullanım programıyla da tanımlanabilir (src/light/scenes.js):
//       W_L = FC · Σ_s h_s · Σ_g P_g · p(k_s,g) / 1000,   p(k) = p0 + (1 − p0)·k  (k > 0), p(0) = 0.
//  3. Elektrik bağı: armatür gücünden devre bağlı yükü (GUC özniteliğiyle karşılaştırma) ve LED sürücü ani akımı →
//     MCB başına sürücü sayısı (B/C/D eğrisi, kullanıcı sürücü verisi Ipeak, darbe süresi) → kural bulguları.
//       Î_açma = √2 · m_min · In · k(tw);   n_max = ⌊Î_açma / Ipeak⌋
//     m_min: IEC 60898-1 anlık açma aralığının alt sınırı (B 3, C 5, D 10 × In; doğrulanmalı). k(tw): darbe süresi
//     düzeltmesi — varsayılan TEMKİNLİ (k = 1); üretici "MCB başına en çok sürücü" tablosu varsa o kullanılır.
import DEFAULTS_JSON from '../rules/en15193-defaults.json' with { type: 'json' };
import LPD_JSON from '../rules/lpd-limits.json' with { type: 'json' };
import { fcLinear } from './maintenance.js';
import { levelOf } from './scenes.js';
import { isUnsafeKey } from '../safeobj.js';
import { numLocale, t } from '../i18n.js';
import { tData } from '../i18n-data.js';

export const DEFAULTS = DEFAULTS_JSON;
export const LPD_LIMITS = LPD_JSON;
export const SAMPLE_LABEL = t('Kurgusal örnek — gerçek ürün verisi değildir');
export const LIMITS = Object.freeze({ zones: 500, drivers: 200, schedule: 64, name: 80, groups: 256 });
export const CLAUSE = Object.freeze({
  leni: t('EN 15193-1:2017 §6 basit yöntem (madde no. doğrulanmalı)'),
  mcb: t('IEC 60898-1 anlık açma aralıkları B 3–5, C 5–10, D 10–20 × In (tablo no. doğrulanmalı)'),
  inrush: t('Sürücü ani akımı: üretici verisi (Ipeak, darbe süresi) — IEC 61347 / NEMA 410 ölçüm koşulları ürün belgesinden doğrulanmalı'),
  lpd: t('LPD = ΣP/A (kullanıcı sınır tablosu)'),
});

const D2 = Math.SQRT2;
const finite = (v, d = null) => (v === '' || v == null || !Number.isFinite(+v) ? d : +v);
const clampName = (s, d = '') => String(s ?? d).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, LIMITS.name) || d;
const isObj = (o) => o && typeof o === 'object' && !Array.isArray(o);
const nf = (v, d = 2) => (v != null && v !== '' && Number.isFinite(+v) ? (+v).toLocaleString(numLocale(), { maximumFractionDigits: d }) : '—');
export { nf as fmtTr };

function deepMerge(a, b) {
  if (!isObj(a) || !isObj(b)) return b === undefined ? a : b;
  const out = { ...a };
  for (const [k, v] of Object.entries(b)) if (!isUnsafeKey(k)) out[k] = isObj(v) && isObj(a[k]) ? deepMerge(a[k], v) : v;
  return out;
}

// ------------------------------------------------------------------ varsayılan tablosu

/** Varsayılan tablosu (kullanıcı JSON'u varsayılanın üstüne birleştirilir) */
export function defaultsTable(user = null) { return isObj(user) ? deepMerge(DEFAULTS, user) : DEFAULTS; }

/** Tabloyu doğrular → hata iletileri (boş: geçerli) */
export function validateDefaults(tbl) {
  const e = [];
  if (!isObj(tbl)) return [t('Tablo nesne olmalı')];
  const ty = finite(tbl.ty_h);
  if (!(ty > 0 && ty <= 8784)) e.push(t('ty_h (yıllık saat) 0 < ty ≤ 8784 olmalı'));
  for (const [k, b] of Object.entries(tbl.bina_tipleri || {})) {
    if (k.startsWith('_')) continue;
    if (!isObj(b)) { e.push(t('bina_tipleri.{k}: nesne olmalı', { k })); continue; }
    const tD = finite(b.tD), tN = finite(b.tN);
    if (!(tD >= 0) || !(tN >= 0)) e.push(t('bina_tipleri.{k}: tD ve tN ≥ 0 olmalı', { k }));
    else if (ty > 0 && tD + tN > ty) e.push(t('bina_tipleri.{k}: tD + tN ≤ ty olmalı', { k }));
    if (b.FA != null && !(finite(b.FA) >= 0 && finite(b.FA) <= 1)) e.push(t('bina_tipleri.{k}: 0 ≤ FA ≤ 1 olmalı', { k }));
  }
  for (const [k, o] of Object.entries(tbl.FO?.secenekler || {})) {
    const v = finite(o?.FOC);
    if (!(v >= 0 && v <= 1)) e.push(t('FO.secenekler.{k}: 0 ≤ FOC ≤ 1 olmalı', { k }));
  }
  for (const [k, o] of Object.entries(tbl.FD?.kontrol || {})) {
    const v = finite(o?.FDC);
    if (!(v >= 0 && v <= 1)) e.push(t('FD.kontrol.{k}: 0 ≤ FDC ≤ 1 olmalı', { k }));
  }
  const te = finite(tbl.parazitik?.te_h);
  if (tbl.parazitik && !(te >= 0 && (!(ty > 0) || te <= ty))) e.push(t('parazitik.te_h 0 ≤ te ≤ ty olmalı'));
  for (const k of ['acil', 'kontrol']) {
    const v = tbl.parazitik?.varsayilan_kWh_m2?.[k];
    if (v != null && !(finite(v) >= 0)) e.push(t('parazitik.varsayilan_kWh_m2.{k} ≥ 0 olmalı', { k }));
  }
  const p0 = finite(tbl.karartma?.p0);
  if (tbl.karartma && !(p0 >= 0 && p0 < 1)) e.push(t('karartma.p0 0 ≤ p0 < 1 olmalı'));
  return e;
}

/** Kullanıcı JSON'u → {table (birleşik), user (ham), errors} */
export function parseDefaultsJson(text) {
  let o;
  try { o = JSON.parse(String(text ?? '')); } catch (err) { return { table: null, user: null, errors: [t('JSON okunamadı: {message}', { message: err.message })] }; }
  if (!isObj(o)) return { table: null, user: null, errors: [t('JSON nesne olmalı')] };
  const table = defaultsTable(o);
  const errors = validateDefaults(table);
  return errors.length ? { table: null, user: null, errors } : { table, user: o, errors: [] };
}

/** LPD sınır tablosu doğrulama */
export function validateLpdLimits(tbl) {
  const e = [];
  if (!isObj(tbl)) return [t('Tablo nesne olmalı')];
  if (tbl.profiller != null && !isObj(tbl.profiller)) return [t('profiller nesne olmalı')];
  for (const [k, p] of Object.entries(tbl.profiller || {})) {
    if (!isObj(p)) { e.push(t('profiller.{k}: nesne olmalı', { k })); continue; }
    const a = finite(p.lpd_max), b = finite(p.lpdn_max);
    if (a == null && b == null) e.push(t('profiller.{k}: lpd_max ya da lpdn_max gerekli', { k }));
    if (a != null && !(a > 0)) e.push(t('profiller.{k}: lpd_max > 0 olmalı', { k }));
    if (b != null && !(b > 0)) e.push(t('profiller.{k}: lpdn_max > 0 olmalı', { k }));
  }
  return e;
}
export function parseLpdLimitsJson(text) {
  let o;
  try { o = JSON.parse(String(text ?? '')); } catch (err) { return { table: null, errors: [t('JSON okunamadı: {message}', { message: err.message })] }; }
  const errors = validateLpdLimits(o);
  return errors.length ? { table: null, errors } : { table: o, errors: [] };
}
/** Denetimde kullanılan profiller: {anahtar: {ad, lpd_max?, lpdn_max?, kaynak?}} ('ornek' bölümü ASLA kullanılmaz) */
export function lpdProfiles(t = LPD_LIMITS) {
  const out = {};
  for (const [k, p] of Object.entries(t?.profiller || {})) if (isObj(p) && !k.startsWith('_')) out[k] = p;
  return out;
}

// ------------------------------------------------------------------ LPD

/**
 * Aydınlatma güç yoğunluğu.
 * @param {{P: number, A: number, Eavg?: number}} o P [W], A [m²], Eavg [lx]
 * @returns {{P, A, Eavg, lpd: number|null, lpdn: number|null}}
 */
export function lpd({ P, A, Eavg = null } = {}) {
  const p = finite(P), a = finite(A), e = finite(Eavg);
  const L = p != null && p >= 0 && a > 0 ? p / a : null;
  return { P: p, A: a, Eavg: e, lpd: L, lpdn: L != null && e > 0 ? L / (e / 100) : null };
}
/**
 * LPD sınır denetimi → null (profil yok) | {ok, fails: [{k, val, max}], missing: string[], profile}.
 * ok: true | false | null (kontrol edilemedi: güç, alan ya da Ē eksik; missing neyin eksik olduğunu yazar).
 * Gücü bilinmeyen armatür varken hesaplanan LPD bir alt sınırdır: aşım yine kesindir, uygunluk ise verilemez.
 */
export function lpdCheck(r, profile) {
  if (!isObj(profile)) return null;
  const fails = [];
  const a = finite(profile.lpd_max), b = finite(profile.lpdn_max);
  if (a != null && r?.lpd != null && r.lpd > a + 1e-12) fails.push({ k: 'lpd', val: r.lpd, max: a });
  if (b != null && r?.lpdn != null && r.lpdn > b + 1e-12) fails.push({ k: 'lpdn', val: r.lpdn, max: b });
  const missing = [];
  if (a == null && b == null) missing.push(t('profilde LPD sınırı'));
  if ((a != null || b != null) && !(r?.lpd > 0)) missing.push(t('armatür gücü ya da alan')) /* 0 W/m²: güç girilmemiş ya da armatür yok */;
  const nUnk = (r?.unknown || 0) + (r?.skipped || 0); // skipped: tipi çözülemediği için hesaba hiç katılmayan
  if (nUnk > 0) missing.push(t('{n} armatürün gücü', { n: nUnk }));
  if (b != null && r?.lpd > 0 && !(r?.lpdn > 0)) missing.push(t('ortalama aydınlık Ē'));
  return { ok: fails.length ? false : missing.length ? null : true, fails, missing, profile };
}

/**
 * Hesap sonucundaki (ör. FOTOMETRİ) armatürlerin toplam gücü.
 * @param {{type?: {id, ph?}, typeId?: string}[]} instances illum.js örnekleri
 * @param {(inst) => number|null} powerOf armatür başına güç [W] (null: bilinmiyor)
 * @returns {{P: number, n: number, unknown: number, byType: Map<string, {n, P, W}>}}
 */
export function instancesPower(instances, powerOf) {
  let P = 0, n = 0, unknown = 0;
  const byType = new Map();
  for (const i of instances || []) {
    n++;
    const W = finite(powerOf(i));
    const id = i?.typeId ?? i?.type?.id ?? '?';
    const t = byType.get(id) || { n: 0, P: 0, W };
    t.n++;
    if (W > 0) { P += W; t.P += W; } else unknown++;
    byType.set(id, t);
  }
  return { P, n, unknown, byType };
}

// ------------------------------------------------------------------ LENI faktörleri

/**
 * FO, FOC ve FA'dan (parçalı bağıntı; doğrulanmalı). FA verilmezse FO = FOC.
 * Bağıntı küçük FOC ile büyük FA'da eksiye iner (FOC 0,5, FA 0,85 → −0,15): bağıntının geçerlik alanı dışıdır, NaN döner.
 */
export function foFromFA(FOC, FA) {
  const c = Math.min(1, Math.max(0, +FOC));
  if (!Number.isFinite(c)) return NaN;
  if (FA == null || FA === '' || !Number.isFinite(+FA)) return c;
  const a = Math.min(1, Math.max(0, +FA));
  if (a < 0.2) return 1 - ((1 - c) * a) / 0.2;
  const fo = a < 0.9 ? c + 0.2 - a : (7 - 10 * c) * (a - 1);
  return fo < -1e-9 ? NaN : Math.min(1, Math.max(0, fo));
}

/** Bölgenin yıllık kullanım saatleri → {tD, tN, src} */
export function usageHours(zone = {}, table = DEFAULTS) {
  const b = table.bina_tipleri?.[zone.profile] || null;
  const tD = finite(zone.tD, finite(b?.tD)), tN = finite(zone.tN, finite(b?.tN));
  return { tD, tN, src: zone.tD != null && zone.tD !== '' ? t('elle') : b ? t('bina tipi: {ad}', { ad: tData(b.ad || zone.profile) }) : t('yok') };
}
/** Doluluk faktörü → {FO, FOC, FA, src} */
export function occupancyFactor(zone = {}, table = DEFAULTS) {
  const fo = finite(zone.FO);
  if (fo != null) return { FO: Math.min(1, Math.max(0, fo)), FOC: null, FA: null, src: t('elle') };
  const opt = table.FO?.secenekler?.[zone.control || 'elle'] || table.FO?.secenekler?.elle || { FOC: 1 };
  const FOC = finite(zone.FOC, finite(opt.FOC, 1));
  const b = table.bina_tipleri?.[zone.profile] || null;
  const FA = finite(zone.FA, finite(b?.FA));
  return { FO: foFromFA(FOC, FA), FOC, FA, src: `${tData(opt.ad) || zone.control || 'elle'}${FA != null ? `, FA ${nf(FA, 2)}` : ''}` };
}
/** Gün ışığı faktörü: FD = 1 − FD,S · FD,C · (A_D / A) → {FD, FDS, FDC, share, src} */
export function daylightFactor(zone = {}, table = DEFAULTS) {
  const fd = finite(zone.FD);
  if (fd != null) return { FD: Math.min(1, Math.max(0, fd)), src: t('elle') };
  const k = table.FD?.kontrol?.[zone.daylight || 'yok'] || { FDC: 0 };
  const FDC = finite(k.FDC, 0), FDS = Math.min(1, Math.max(0, finite(zone.FDS, 0)));
  const A = finite(zone.A), AD = finite(zone.AD);
  const share = AD != null && A > 0 ? Math.min(1, Math.max(0, AD / A)) : 0; // A_D bilinmiyor: gün ışığı tasarrufu sayılmaz (güvenli taraf)
  const FD = 1 - FDS * FDC * share;
  return { FD, FDS, FDC, share, src: tData(k.ad) || zone.daylight || t('yok') };
}
/** Sabit aydınlık düzeyi faktörü → {FC, src} */
export function constantIlluminance(zone = {}) {
  const m = zone.fc || 'yok';
  if (m === 'elle') { const v = finite(zone.FC); if (v > 0 && v <= 1) return { FC: v, src: t('elle') }; return { FC: 1, src: t('elle (geçersiz → 1)') }; }
  const MF = finite(zone.MF);
  if (m === 'yaklasik' && MF > 0 && MF <= 1) return { FC: (1 + MF) / 2, src: `(1 + MF)/2, MF ${nf(MF, 2)}` };
  if (m === 'dogrusal' && MF > 0 && MF <= 1) return { FC: fcLinear(MF), src: `MF·ln(1/MF)/(1 − MF), MF ${nf(MF, 2)}` };
  return { FC: 1, src: m === 'yok' ? t('kontrol yok') : t('MF yok → 1') };
}

/** Karartma düzeyi k (akı oranı) → güç oranı p(k) = p0 + (1 − p0)·k; k ≤ 0 → 0 */
export function dimPower(k, p0 = DEFAULTS.karartma?.p0 ?? 0) {
  const v = +k;
  if (!(v > 0)) return 0;
  const a = Math.min(0.99, Math.max(0, +p0 || 0));
  return a + (1 - a) * Math.min(1, v);
}

/**
 * Sahne / kontrol grubu kullanım programı enerjisi (FC hariç).
 * @param {{id: string, name?: string, P: number}[]} groups grup başına anma gücü [W]
 * @param {{scene: {levels?, def?}, h: number}[]} schedule sahne ve yıllık saat
 * @returns {{E: number (Wh/a), hours, perGroup: {id: Wh}, issues}}
 */
export function scheduleEnergy(groups, schedule, { p0 = DEFAULTS.karartma?.p0 ?? 0, ty = DEFAULTS.ty_h } = {}) {
  let E = 0, hours = 0;
  const perGroup = {};
  const issues = [];
  let complete = true;
  for (const g of groups || []) {
    perGroup[g.id] = 0;
    if (finite(g.P) == null || finite(g.P) < 0 || g.unknown > 0) { complete = false; issues.push(t('"{name}" grubunda gücü bilinmeyen armatür var', { name: g.name || g.id })); }
  }
  for (const s of (schedule || []).slice(0, LIMITS.schedule)) {
    const h = finite(s?.h, 0);
    if (!(h > 0)) continue;
    hours += h;
    for (const g of groups || []) {
      const P = finite(g.P, 0);
      if (!(P > 0)) continue;
      const e = h * P * dimPower(levelOf(s.scene, g.id), p0);
      perGroup[g.id] += e; E += e;
    }
  }
  if (hours > ty) { complete = false; issues.push(t('Program saatleri toplamı {hours} h > ty {ty} h', { hours: nf(hours, 0), ty: nf(ty, 0) })); }
  return { E, hours, perGroup, issues, complete };
}

// ------------------------------------------------------------------ LENI

/** Bölge kaydını temizler (kaydetme / yükleme) */
export function normZone(z, i = 0) {
  if (!isObj(z)) return null;
  const out = { id: clampName(z.id, `z${i + 1}`).slice(0, 40), name: clampName(z.name, t('Bölge {i}', { i: i + 1 })) };
  for (const k of ['A', 'Pn', 'tD', 'tN', 'FO', 'FOC', 'FA', 'FD', 'FDS', 'AD', 'FC', 'MF', 'Ppc', 'Pem', 'te']) {
    const v = finite(z[k]);
    if (v != null && v >= 0) out[k] = v;
  }
  for (const k of ['profile', 'control', 'daylight', 'fc', 'parasitic', 'study', 'source']) if (typeof z[k] === 'string' && z[k]) out[k] = z[k].slice(0, 60);
  if (Array.isArray(z.groups)) {
    out.groups = z.groups.slice(0, LIMITS.groups).filter(isObj).map((g) => ({ id: String(g.id ?? '').slice(0, 120), name: clampName(g.name, String(g.id ?? '')), P: finite(g.P) >= 0 ? finite(g.P) : null, n: Math.max(0, Math.round(finite(g.n, 0))), ...(g.unknown > 0 ? { unknown: Math.round(g.unknown) } : {}) })).filter((g) => g.id);
  }
  if (Array.isArray(z.schedule)) {
    out.schedule = z.schedule.slice(0, LIMITS.schedule).filter(isObj).map((s) => ({ scene: String(s.scene ?? '').slice(0, 60), h: Math.max(0, finite(s.h, 0)) })).filter((s) => s.scene);
  }
  if (Array.isArray(z.uids)) out.uids = z.uids.filter((u) => typeof u === 'string').slice(0, 20000);
  return out;
}

/**
 * Tek bölgenin yıllık enerjisi.
 * @param {object} zone {name, A [m²], Pn [W] (ya da groups[].P toplamı), profile, tD?, tN?, control?, FOC?, FA?, FO?,
 *   daylight?, FDS?, AD?, FD?, fc?, MF?, FC?, parasitic: 'guc'|'varsayilan'|'yok', Ppc? [W], Pem? [W], te? [h],
 *   schedule?: [{scene: {levels, def} | id, h}] (scenes ile çözülmüş), groups?: [{id, P}]}
 * @param {object} table varsayılan tablosu
 * @returns {object} complete: gerekli girdilerin tümü var ve geçerli mi; değilse eksik girdiye bağlı değerler (WL, WP, W, LENI) null, nedeni issues'ta
 */
export function zoneEnergy(zone, table = DEFAULTS) {
  const issues = [];
  const ty = finite(table.ty_h, 8760);
  const A = finite(zone.A);
  const gKnown = Array.isArray(zone.groups) && zone.groups.length > 0 && zone.groups.every((g) => finite(g.P) != null && finite(g.P) >= 0 && !(g.unknown > 0));
  const gP = gKnown ? zone.groups.reduce((s, g) => s + finite(g.P), 0) : null;
  const Pn = finite(zone.Pn, gP);
  const nUnk = Array.isArray(zone.groups) ? zone.groups.reduce((s, g) => s + (g.unknown > 0 ? g.unknown : 0), 0) : 0;
  if (!(A > 0)) issues.push(t('Alan A tanımlı değil'));
  if (Pn == null || Pn < 0) issues.push(nUnk ? t('Anma gücü Pn bilinmiyor: {n} armatürün gücü yok', { n: nUnk }) : t('Anma gücü Pn tanımlı değil'));
  const { FC, src: fcSrc } = constantIlluminance(zone);
  const sched = Array.isArray(zone.schedule) ? zone.schedule.filter((s) => s && s.scene && finite(s.h, 0) > 0) : [];
  let WL = 0, tD = null, tN = null, FO = null, FD = null, method, foSrc = '', fdSrc = '', hSrc = '', opHours = 0;
  const p0 = finite(table.karartma?.p0, 0);
  if (sched.length && Array.isArray(zone.groups) && zone.groups.length) {
    method = 'program';
    const r = scheduleEnergy(zone.groups, sched, { p0, ty });
    issues.push(...r.issues);
    WL = r.complete ? (FC * r.E) / 1000 : null;
    if (zone.missingScenes?.length) { WL = null; issues.push(t('Programdaki sahne bulunamadı: {list}', { list: zone.missingScenes.join(', ') })); }
    opHours = r.hours;
    hSrc = t('sahne programı');
  } else {
    method = 'basit';
    ({ tD, tN, src: hSrc } = usageHours(zone, table));
    if (tD == null || tN == null) { issues.push(t('Kullanım saatleri (tD, tN) yok — bina tipi seçin ya da girin')); }
    const hBad = tD != null && tN != null && (tD < 0 || tN < 0 || tD + tN > ty);
    if (hBad) issues.push(`tD + tN = ${nf(tD + tN, 0)} h > ty ${nf(ty, 0)} h`);
    // Çarpanlar 0–1 arasındadır: yüzde olarak girilen değer (ör. 40) 1'e kırpılıp enerjiyi sıfırlamaz, sonuç verilmez
    const kotu = (...ks) => ks.filter((k) => finite(zone[k]) != null && (finite(zone[k]) < 0 || finite(zone[k]) > 1));
    const oran = (ks) => { for (const k of ks) issues.push(t('{k} = {v} geçersiz: 0 ile 1 arasında oran girin (%40 için 0,4)', { k, v: nf(finite(zone[k]), 3) })); return ks.length > 0; };
    const o = occupancyFactor(zone, table); FO = Number.isFinite(o.FO) ? o.FO : null; foSrc = o.src;
    if (oran(finite(zone.FO) != null ? kotu('FO') : kotu('FOC', 'FA'))) FO = null;
    else if (FO == null) issues.push(t('Doluluk faktörü FO hesaplanamadı: FOC {FOC} ile FA {FA} bağıntının geçerlik alanı dışında', { FOC: nf(o.FOC, 2), FA: nf(o.FA, 2) }));
    const d = daylightFactor(zone, table); FD = d.FD; fdSrc = d.src;
    if (d.FDS > 0 && d.FDC > 0 && finite(zone.AD) == null) issues.push(t('A_D girilmedi: gün ışığı tasarrufu sayılmadı (güvenli taraf)'));
    if (oran(finite(zone.FD) != null ? kotu('FD') : d.FDC > 0 ? kotu('FDS') : [])) FD = null;
    else if (d.FDS > 0 && d.FDC > 0 && A > 0 && (finite(zone.AD) > A * (1 + 1e-9) || finite(zone.AD) < 0)) { FD = null; issues.push(t('A_D = {AD} m² geçersiz: 0 ile bölge alanı A = {A} m² arasında olmalı', { AD: nf(finite(zone.AD), 1), A: nf(A, 1) })); }
    const hOk = tD != null && tN != null && !hBad;
    WL = Pn >= 0 && Pn != null && FO != null && FD != null && hOk ? Pn * FC * FO * (tD * FD + tN) / 1000 : null;
    opHours = hOk ? tD + tN : null;
  }
  // parazitik
  let WP = 0, wpSrc = t('yok');
  const par = zone.parasitic || 'yok';
  if (par === 'guc') {
    const Ppc = finite(zone.Ppc), Pem = finite(zone.Pem), te = finite(zone.te, finite(table.parazitik?.te_h, ty));
    const miss = [!(Ppc >= 0 && Ppc != null) && 'Ppc', !(Pem >= 0 && Pem != null) && 'Pem'].filter(Boolean); // eksi güç toplamı küçültmez
    if (miss.length) issues.push(t('Parazitik güç girilmedi: {list} (yoksa 0 yazın)', { list: miss.join(', ') }));
    WP = miss.length || opHours == null ? null : (Ppc * Math.max(0, ty - opHours) + Pem * te) / 1000;
    wpSrc = t('Ppc {Ppc} W, Pem {Pem} W × {te} h', { Ppc: nf(Ppc, 1), Pem: nf(Pem, 1), te: nf(te, 0) });
  } else if (par === 'varsayilan') {
    const v = table.parazitik?.varsayilan_kWh_m2 || {};
    const q = (finite(v.acil, 0) || 0) + (finite(v.kontrol, 0) || 0);
    WP = A > 0 ? q * A : null;
    wpSrc = t('varsayılan {q} kWh/(m²·a) (doğrulanmalı)', { q: nf(q, 2) });
  }
  const W = WL != null && WP != null ? WL + WP : null;
  const L = lpd({ P: Pn, A });
  const complete = A > 0 && Number.isFinite(W);
  return {
    id: zone.id, name: zone.name || '', A, Pn, method, tD, tN, opHours, FO, FD, FC, WL, WP, W,
    LENI: complete ? W / A : null, lpd: L.lpd, complete,
    src: { hours: hSrc, FO: foSrc, FD: fdSrc, FC: fcSrc, WP: wpSrc },
    issues,
  };
}

/**
 * Bölgeler toplamı ve bina LENI'si.
 * Bir bölge bile eksikse toplam enerji ve bina LENI'si verilmez (null): eksik bölgeyi atlayan toplam gerçeğinden küçük çıkar.
 * @returns {{zones: object[], A, Pn, WL, WP, W, LENI, complete: boolean, issues: string[]}}
 */
export function leni(zones, { table = DEFAULTS } = {}) {
  const out = (zones || []).slice(0, LIMITS.zones).map((z) => zoneEnergy(z, table));
  const sum = (k) => (out.every((z) => Number.isFinite(z[k])) ? out.reduce((s, z) => s + z[k], 0) : null);
  const A = sum('A'), W = sum('W');
  const issues = [];
  for (const z of out) for (const m of z.issues) issues.push(`${z.name}: ${m}`);
  const complete = out.length > 0 && out.every((z) => z.complete);
  return { zones: out, A, Pn: sum('Pn'), WL: sum('WL'), WP: sum('WP'), W, LENI: complete && A > 0 ? W / A : null, complete, issues };
}

// ------------------------------------------------------------------ sürücü ve MCB

/** MCB anlık açma aralığı (In katı) — IEC 60898-1 (doğrulanmalı) */
export const MCB_TRIP = Object.freeze({ B: Object.freeze({ min: 3, max: 5 }), C: Object.freeze({ min: 5, max: 10 }), D: Object.freeze({ min: 10, max: 20 }) });
/**
 * Ani akım denetim ayarları. pulse: [[tw µs, k], …] darbe süresi düzeltmesi (k ≥ 1 kısa darbede açma eşiğinin yükselmesi).
 * Varsayılan TEMKİNLİDİR (k = 1 her süre için): kısa darbe toleransı yalnız üretici / kullanıcı verisiyle artırılmalıdır.
 * pulseUser: kullanıcı darbe tablosunu kendi (üretici) verisinden girdi — aşım bulgusu "hata" olur (aksi halde "uyarı").
 * simultaneous: tepe akım çarpanı (≥ 1; ör. şebeke tepesinde anahtarlama payı). warn: uyarı eşiği (oran).
 */
export const DEFAULT_INRUSH = Object.freeze({ U: 230, lambda: 0.95, pulse: [[0, 1]], pulseUser: false, warn: 0.9, simultaneous: 1 });
/** Kullanıcı ani akım ayarlarını temizler (geçersiz alan → varsayılan) */
export function normInrushCfg(o = {}) {
  const c = { ...DEFAULT_INRUSH };
  if (!isObj(o)) return c;
  const U = finite(o.U), lam = finite(o.lambda), warn = finite(o.warn), sim = finite(o.simultaneous);
  if (U >= 50 && U <= 1000) c.U = U;
  if (lam > 0 && lam <= 1) c.lambda = lam;
  if (warn > 0 && warn <= 1) c.warn = warn;
  if (sim >= 1 && sim <= 5) c.simultaneous = sim;
  const pulse = parsePulseTable(o.pulse);
  if (pulse.length) c.pulse = pulse;
  c.pulseUser = !!o.pulseUser && pulse.length > 0 && pulse.some((r) => r[1] !== 1);
  return c;
}
/** Darbe tablosu: [[tw, k], …] ya da "100=2; 200=1,6" → sıralı [[tw, k]] (geçersiz satırlar atlanır) */
export function parsePulseTable(v) {
  let rows = [];
  if (Array.isArray(v)) rows = v.filter((r) => Array.isArray(r)).map((r) => [finite(r[0]), finite(r[1])]);
  else if (typeof v === 'string') rows = v.split(/[;\r\n]+/).map((p) => p.split('=')).filter((p) => p.length === 2).map(([a, b]) => [finite(a.trim().replace(',', '.')), finite(b.trim().replace(',', '.'))]);
  return rows.filter(([a, b]) => a != null && a >= 0 && b > 0 && b <= 20).sort((x, y) => x[0] - y[0]).slice(0, 50);
}
/** Biçimi gösteren ÖRNEK darbe tablosu — kurgusal, hiçbir denetimde kendiliğinden kullanılmaz */
export const SAMPLE_PULSE_TABLE = Object.freeze([[100, 2], [200, 1.6], [500, 1.3], [1000, 1.1], [10000, 1]]);
/** Kurgusal örnek sürücü (yalnız biçim / test) */
export const SAMPLE_DRIVER = Object.freeze({ id: 'ORNEK-SRC-40', name: t('Örnek LED sürücü 40 W ({SAMPLE_LABEL})', { SAMPLE_LABEL }), Ipeak: 30, tw: 200, P: 40, standby: 0.5, sample: true });

const MCB_KEY_RE = /^([BCD])\s*(\d+(?:[.,]\d+)?)$/i;
/** 'B16' / 'c 10' → {curve, In} | null */
export function parseMcbKey(s) {
  const m = MCB_KEY_RE.exec(String(s ?? '').trim());
  return m ? { curve: m[1].toUpperCase(), In: +m[2].replace(',', '.') } : null;
}
const mcbKey = (curve, In) => `${String(curve || '').toUpperCase()}${+In}`;

/**
 * Sürücü kimliği anahtarı: yerel ayardan bağımsız büyük harf; Türkçe 'İ' (eski kayıtlarda 'i' → 'İ') düz 'I' sayılır,
 * böylece JSON'dan gelen "drv-i1" ile özniteliğe yazılan "DRV-I1" aynı sürücüye eşlenir.
 */
export const driverKey = (s) => String(s ?? '').trim().toUpperCase().replace(/İ/g, 'I');

/** Sürücü kaydını doğrular → {driver, errors} */
export function normDriver(o) {
  const errors = [];
  if (!isObj(o)) return { driver: null, errors: [t('Sürücü kaydı nesne olmalı')] };
  const id = driverKey(clampName(o.id, '')).slice(0, 40);
  if (!id) errors.push(t('Sürücü kimliği (id) gerekli'));
  const d = { id, name: clampName(o.name, id) };
  const Ipeak = finite(o.Ipeak), tw = finite(o.tw), P = finite(o.P), Iin = finite(o.Iin), standby = finite(o.standby);
  if (Ipeak != null) { if (Ipeak > 0 && Ipeak < 10000) d.Ipeak = Ipeak; else errors.push(t('{id}: Ipeak 0–10000 A olmalı', { id })); }
  if (tw != null) { if (tw > 0 && tw <= 1e6) d.tw = tw; else errors.push(t('{id}: darbe süresi 0–10⁶ µs olmalı', { id })); }
  if (P != null) { if (P >= 0 && P < 1e5) d.P = P; else errors.push(t('{id}: güç geçersiz', { id })); }
  if (Iin != null) { if (Iin > 0 && Iin < 1000) d.Iin = Iin; else errors.push(t('{id}: giriş akımı geçersiz', { id })); }
  if (standby != null) { if (standby >= 0 && standby < 1000) d.standby = standby; else errors.push(t('{id}: bekleme gücü geçersiz', { id })); }
  if (isObj(o.maxPerMcb)) {
    const m = {};
    for (const [k, v] of Object.entries(o.maxPerMcb)) {
      const key = parseMcbKey(k), n = finite(v);
      if (!key || !(Number.isInteger(n) && n >= 0 && n < 100000)) { errors.push(t('{id}: "{k}" tablosu geçersiz (ör. "B16": 20)', { id, k })); continue; }
      m[mcbKey(key.curve, key.In)] = n;
    }
    if (Object.keys(m).length) d.maxPerMcb = m;
  }
  if (d.Ipeak == null && !d.maxPerMcb) errors.push(t('{id}: Ipeak ya da üretici "MCB başına en çok sürücü" tablosu gerekli', { id }));
  if (o.sample) d.sample = true;
  return { driver: errors.length ? null : d, errors };
}

/** Sürücü listesi (JSON dizisi ya da {surucu: […]}) → {drivers, errors} */
export function parseDriversJson(text) {
  let o;
  try { o = JSON.parse(String(text ?? '')); } catch (err) { return { drivers: [], errors: [t('JSON okunamadı: {message}', { message: err.message })] }; }
  const list = Array.isArray(o) ? o : Array.isArray(o?.surucu) ? o.surucu : Array.isArray(o?.drivers) ? o.drivers : null;
  if (!list) return { drivers: [], errors: [t('Sürücü dizisi bekleniyor ([{id, Ipeak, tw, P, …}])')] };
  const drivers = [], errors = [];
  for (const x of list.slice(0, LIMITS.drivers)) {
    const r = normDriver(x);
    if (r.driver) drivers.push(r.driver); else errors.push(...r.errors);
  }
  return { drivers, errors };
}

/** Darbe süresi düzeltmesi k(tw): tablo üzerinde doğrusal enterpolasyon, uçlarda sabit */
export function pulseFactor(tw, table = DEFAULT_INRUSH.pulse) {
  const t = (Array.isArray(table) ? table : []).filter((r) => Array.isArray(r) && Number.isFinite(+r[0]) && +r[1] > 0).map((r) => [+r[0], +r[1]]).sort((a, b) => a[0] - b[0]);
  if (!t.length) return 1;
  const x = finite(tw);
  if (x == null) return t[t.length - 1][1]; // süre bilinmiyor → en uzun darbenin (en küçük) düzeltmesi
  if (x <= t[0][0]) return t[0][1];
  for (let i = 1; i < t.length; i++) {
    if (x <= t[i][0]) { const [x0, y0] = t[i - 1], [x1, y1] = t[i]; return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0 || 1); }
  }
  return t[t.length - 1][1];
}

/** Ani akım açma eşiği (tepe): Î = √2 · m_min · In · k(tw) [A] */
export function tripPeak(curve, In, tw = null, cfg = DEFAULT_INRUSH) {
  const c = MCB_TRIP[String(curve || '').toUpperCase()];
  const i = finite(In);
  if (!c || !(i > 0)) return null;
  return D2 * c.min * i * pulseFactor(tw, cfg?.pulse);
}

/** Sürücünün sürekli giriş akımı [A]: Iin (veri) ya da P / (U · λ) */
export function driverCurrent(d, cfg = DEFAULT_INRUSH) {
  if (d?.Iin > 0) return d.Iin;
  const U = finite(cfg?.U, 230), lam = finite(cfg?.lambda, 0.95);
  return d?.P > 0 && U > 0 && lam > 0 ? d.P / (U * lam) : null;
}

/**
 * Bir MCB'ye bağlanabilecek en çok sürücü (tek tip).
 * @returns {{n: number|null, by: 'uretici'|'ani'|'surekli'|null, nInrush, nSteady, Itrip, k}}
 */
export function maxDriversPerMcb(d, mcb, cfg = DEFAULT_INRUSH) {
  if (!d || !mcb) return { n: null, by: null, nInrush: null, nSteady: null, Itrip: null, k: null };
  const key = mcbKey(mcb.curve, mcb.In);
  const mult = Math.max(1, finite(cfg?.simultaneous, 1)), row = d.maxPerMcb?.[key]; // eşzamanlılık çarpanı circuitInrush ile aynı
  const tab = Number.isInteger(row) ? Math.floor(row / mult + 1e-9) : row;
  const Iin = driverCurrent(d, cfg);
  const nSteady = Iin > 0 && mcb.In > 0 ? Math.floor(mcb.In / Iin + 1e-9) : null;
  if (Number.isInteger(tab)) return { n: tab, by: 'uretici', nInrush: tab, nSteady, Itrip: null, k: null };
  const Itrip = tripPeak(mcb.curve, mcb.In, d.tw, cfg);
  const nInrush = Itrip != null && d.Ipeak > 0 ? Math.floor(Itrip / (d.Ipeak * mult) + 1e-9) : null;
  let n = nInrush, by = nInrush != null ? 'ani' : null;
  if (nSteady != null && (n == null || nSteady < n)) { n = nSteady; by = 'surekli'; }
  return { n, by, nInrush, nSteady, Itrip, k: pulseFactor(d.tw, cfg?.pulse) };
}

/**
 * Devre ani akım değerlendirmesi. Aynı devredeki sürücüler aynı anda anahtarlanır (en kötü durum): tepe akımlar toplanır,
 * darbe süresi en uzun sürücününki alınır (en küçük k → temkinli). Üretici tablosu yalnız tek tip sürücülü devrede
 * kullanılır; karışık devrede kullanım oranı Σ n_i / n_max,i ile birleştirilir.
 * @param {{drivers: Object<string, number>, noDriver?: number}} c devre: sürücü kimliği → adet
 * @param {Map<string, object>|Object} lib sürücü kütüphanesi
 * @param {{curve, In}|null} mcb
 * @returns {{status: 'ok'|'warn'|'fail'|'unchecked'|'nodata'|'none', ratio, Ipk, Itrip, tw, nTotal, nMax, by, steady: {I, ok}|null, unknown: string[], text}}
 */
export function circuitInrush(c, lib, mcb, cfg = DEFAULT_INRUSH) {
  const get = (id) => (lib instanceof Map ? lib.get(id) : lib?.[id]) || null;
  const items = Object.entries(c?.drivers || {}).filter(([, n]) => n > 0);
  const nTotal = items.reduce((s, [, n]) => s + n, 0);
  const unknown = items.filter(([id]) => !get(id)).map(([id]) => id);
  const base = { ratio: null, Ipk: null, Itrip: null, tw: null, nTotal, nMax: null, by: null, steady: null, unknown };
  if (!nTotal) return { ...base, status: c?.noDriver ? 'nodata' : 'none', text: c?.noDriver ? t('sürücü verisi yok') : t('sürücü yok') };
  if (unknown.length === items.length) return { ...base, status: 'nodata', text: t('tanımsız sürücü: {unknown}', { unknown: unknown.join(', ') }) };
  if (!mcb || !MCB_TRIP[mcb.curve] || !(mcb.In > 0)) return { ...base, status: 'unchecked', text: t('MCB eğrisi / anma akımı bilinmiyor') };
  const known = items.filter(([id]) => get(id));
  const mult = Math.max(1, finite(cfg?.simultaneous, 1));
  // sürekli akım
  let Isum = 0, Iok = true;
  for (const [id, n] of known) { const I = driverCurrent(get(id), cfg); if (I > 0) Isum += I * n; else Iok = false; }
  const steady = Isum > 0 ? { I: Isum, ok: Isum <= mcb.In + 1e-9, partial: !Iok } : null;
  let ratio, Ipk = null, Itrip = null, tw = null, nMax = null, by;
  if (known.length === 1 && Number.isInteger(get(known[0][0]).maxPerMcb?.[mcbKey(mcb.curve, mcb.In)])) {
    nMax = get(known[0][0]).maxPerMcb[mcbKey(mcb.curve, mcb.In)];
    ratio = nMax > 0 ? (known[0][1] * mult) / nMax : Infinity;
    nMax = Math.floor(nMax / mult + 1e-9); // ratio > 1 ⇔ adet > nMax
    by = 'uretici';
  } else {
    const withPk = known.filter(([id]) => get(id).Ipeak > 0);
    const tableOnly = known.filter(([id]) => !(get(id).Ipeak > 0));
    Ipk = withPk.reduce((s, [id, n]) => s + get(id).Ipeak * n * mult, 0);
    const tws = withPk.map(([id]) => get(id).tw).filter((v) => v > 0);
    tw = withPk.length && tws.length === withPk.length ? Math.max(...tws) : null;
    Itrip = tripPeak(mcb.curve, mcb.In, tw, cfg);
    ratio = Itrip > 0 ? Ipk / Itrip : Infinity;
    // üretici tablosu olan ama Ipeak'i olmayan sürücüler: kullanım oranı eklenir
    const noTable = [];
    for (const [id, n] of tableOnly) {
      const t = get(id).maxPerMcb?.[mcbKey(mcb.curve, mcb.In)];
      if (Number.isInteger(t)) ratio += t > 0 ? (n * mult) / t : Infinity;
      else noTable.push(id);
    }
    if (noTable.length) {
      const txt = t('{noTable}: Ipeak yok ve üretici tablosunda {curve} satırı yok', { noTable: noTable.join(', '), curve: mcbKey(mcb.curve, mcb.In) });
      if (noTable.length === known.length) return { ...base, status: 'unchecked', steady, text: txt };
      base.partial = txt;
    }
    if (known.length === 1 && withPk.length === 1) nMax = Math.floor(Itrip / (get(known[0][0]).Ipeak * mult) + 1e-9);
    by = 'ani';
  }
  const warn = finite(cfg?.warn, 0.9);
  const status = ratio > 1 + 1e-9 ? 'fail' : (warn > 0 && ratio > warn) || (steady && !steady.ok) ? 'warn' : 'ok';
  // bilinen sürücüler sınırın altında ama devrede verisi olmayan sürücü / armatür var: toplam bir alt sınırdır, "uygun" denmez
  const eksik = [base.partial, unknown.length && t('tanımsız sürücü: {unknown}', { unknown: unknown.join(', ') }), c.noDriver > 0 && t('{n} armatürün sürücüsü bilinmiyor', { n: c.noDriver })].filter(Boolean);
  return { ...base, status: status === 'ok' && eksik.length ? 'unchecked' : status, ratio, Ipk, Itrip, tw, nMax, by, steady, unknown, text: status === 'ok' ? eksik.join('; ') : base.partial || '' };
}

// ------------------------------------------------------------------ devre bağlı yükü

/**
 * Armatür kayıtlarını devreye göre toplar.
 * @param {{uid?, pano, devre, n?: number, P: number|null (armatürler toplamı W), unknownP?: number, declared?: number|null,
 *          drivers?: Object<string, number>, noDriver?: number, label?}[]} lums üst düzey armatür (ekleme) başına kayıt
 * @returns {Map<string, {key, pano, devre, n, P, unknownP, declared, nDeclared, nEmptyDeclared, drivers, noDriver, uids}>}
 */
export function circuitLoads(lums) {
  const m = new Map();
  for (const L of lums || []) {
    const pano = String(L?.pano ?? '').trim(), devre = String(L?.devre ?? '').trim();
    const key = pano && devre ? `${pano}/${devre}` : '';
    const c = m.get(key) || { key, pano, devre, n: 0, P: 0, unknownP: 0, declared: 0, nDeclared: 0, nEmptyDeclared: 0, drivers: {}, noDriver: 0, uids: [] };
    const n = Math.max(1, Math.round(finite(L.n, 1)));
    c.n += n;
    if (finite(L.P) != null) c.P += +L.P;
    c.unknownP += Math.max(0, Math.round(finite(L.unknownP, finite(L.P) == null ? n : 0)));
    const dec = finite(L.declared);
    if (dec != null && dec > 0) { c.declared += dec; c.nDeclared++; } else c.nEmptyDeclared++;
    for (const [id, k] of Object.entries(L.drivers || {})) if (k > 0) c.drivers[id] = (c.drivers[id] || 0) + k;
    c.noDriver += Math.max(0, Math.round(finite(L.noDriver, 0)));
    if (L.uid && c.uids.length < 500) c.uids.push(L.uid);
    m.set(key, c);
  }
  return m;
}

/**
 * Elektrik bağı bulguları (kural motoru ham bulgu şeması: {code, severity, message, refs, key, clause, fix, fixCmd, data}).
 * @param {Map|object[]} loads circuitLoads çıktısı
 * @param {{lib?: Map|object, mcbOf?: (pano, devre) => ({curve, In}|null), cfg?: object, tol?: number}} o
 *   tol: GUC karşılaştırma toleransı (oran, varsayılan %5)
 */
export function electricalFindings(loads, { lib = new Map(), mcbOf = () => null, cfg = DEFAULT_INRUSH, tol = 0.05 } = {}) {
  const out = [];
  const list = loads instanceof Map ? [...loads.values()] : loads || [];
  for (const c of list) {
    const refs = { uids: c.uids || [], panel: c.pano || null, circuit: c.devre || null };
    if (!c.key) {
      if (c.n) out.push({ code: 'AYD.DEVRESIZ', severity: 'info', key: 'devresiz', refs: { uids: c.uids || [] },
        message: t('{n} armatür hiçbir devreye bağlı değil — bağlı yük ve ani akım kontrol edilemedi', { n: c.n }), fix: t('AUTODEVRE ya da PANO / DEVRE öznitelikleriyle devre atayın') });
      continue;
    }
    const nm = `${c.pano}/${c.devre}`;
    // bağlı yük
    if (c.unknownP) {
      out.push({ code: 'AYD.GUCBILINMIYOR', severity: 'info', key: c.key, refs,
        message: t('{nm}: {unknownP} armatürün gücü bilinmiyor (fotometri dosyasında güç yok, LENI → armatür güçleri tablosunda girilmemiş)', { nm, unknownP: c.unknownP }),
        fix: t('LENI komutunda armatür tipi gücünü girin') });
    }
    if (c.P > 0) {
      if (!c.nDeclared) {
        out.push({ code: 'AYD.GUCYOK', severity: 'warning', key: c.key, refs, fixCmd: 'AYDGUCYAZ',
          message: t('{nm}: armatür GUC öznitelikleri boş — armatür gücünden bağlı yük {P} W ({n} armatür)', { nm, P: nf(c.P, 1), n: c.n }),
          fix: t('AYDGUCYAZ ile armatür güçlerini sembollere ve pano cetveline yazın'), data: { P: c.P } });
      } else if (Math.abs(c.declared - c.P) > tol * Math.max(c.P, c.declared)) {
        out.push({ code: 'AYD.GUC', severity: 'warning', key: c.key, refs, fixCmd: 'AYDGUCYAZ',
          message: t('{nm}: GUC öznitelikleri toplamı {declared} W ≠ armatür gücünden {P} W (fark %{v}){v2}', { nm, declared: nf(c.declared, 1), P: nf(c.P, 1), v: nf((100 * (c.declared - c.P)) / c.P, 1), v2: c.nEmptyDeclared ? t('; {nEmptyDeclared} armatürde GUC boş', { nEmptyDeclared: c.nEmptyDeclared }) : '' }),
          fix: t('AYDGUCYAZ ile sembol ve cetvel gücünü armatür gücüne eşitleyin ya da armatür tipi gücünü düzeltin'), data: { P: c.P, declared: c.declared } });
      }
    }
    // ani akım
    const mcb = mcbOf(c.pano, c.devre);
    const r = circuitInrush(c, lib, mcb, cfg);
    const mcbTxt = mcb ? `${mcb.curve}${nf(mcb.In, 1)}` : '?';
    if (r.status === 'fail' || r.status === 'warn') {
      const pct = Number.isFinite(r.ratio) ? nf(100 * r.ratio, 0) : '∞';
      const how = r.by === 'uretici' ? t('üretici tablosu: {mcbTxt} için en çok {nMax} sürücü', { mcbTxt, nMax: r.nMax })
        : t('ΣÎ = {Ipk} A, açma eşiği √2·{v}·{In} A{v2} = {Itrip} A{v3}', { Ipk: nf(r.Ipk, 1), v: MCB_TRIP[mcb.curve].min, In: nf(mcb.In, 1), v2: r.tw ? `·k(${nf(r.tw, 0)} µs)` : '', Itrip: nf(r.Itrip, 1), v3: r.nMax != null ? t('; en çok {nMax} sürücü', { nMax: r.nMax }) : '' });
      // Üretici tablosu ya da kullanıcının girdiği darbe tablosu yoksa (k = 1) sonuç temkinli bir tahmindir: uyarı düzeyinde kalır
      const firm = r.by === 'uretici' || cfg?.pulseUser === true;
      const est = firm ? '' : t(' — temkinli tahmin (darbe süresi düzeltmesi yok); üretici "MCB başına sürücü" tablosuyla doğrulayın');
      if (r.ratio > 1 + 1e-9) {
        out.push({ code: 'AYD.ANIAKIM', severity: firm ? 'error' : 'warning', key: c.key, refs, clause: `${CLAUSE.mcb}; ${CLAUSE.inrush}`,
          message: t('{nm} ({mcbTxt}): {nTotal} LED sürücü — ani akım açma eşiğinin %{pct}\'i ({how}){est}', { nm, mcbTxt, nTotal: r.nTotal, pct, how, est }),
          fix: t('Devreyi bölün, C eğrisi / daha büyük In seçin (kablo korumasıyla birlikte), ani akım sınırlayıcı kullanın ya da sürücüleri kademeli anahtarlayın'),
          data: { ratio: r.ratio, nTotal: r.nTotal, nMax: r.nMax, Ipk: r.Ipk, Itrip: r.Itrip, by: r.by, firm } });
      } else if (r.ratio > finite(cfg?.warn, 0.9)) {
        out.push({ code: 'AYD.ANIAKIMSINIR', severity: 'warning', key: c.key, refs, clause: `${CLAUSE.mcb}; ${CLAUSE.inrush}`,
          message: t('{nm} ({mcbTxt}): {nTotal} LED sürücü — ani akım açma eşiğinin %{pct}\'i, sınıra yakın ({how}){est}', { nm, mcbTxt, nTotal: r.nTotal, pct, how, est }),
          fix: t('Genişleme payı için devreyi bölün ya da üretici tablosuyla doğrulayın'), data: { ratio: r.ratio } });
      }
      if (r.steady && !r.steady.ok) {
        out.push({ code: 'AYD.SUREKLI', severity: 'warning', key: c.key, refs,
          message: t('{nm} ({mcbTxt}): sürücülerin sürekli giriş akımı toplamı {I} A > In {In} A', { nm, mcbTxt, I: nf(r.steady.I, 2), In: nf(mcb.In, 1) }),
          fix: t('Devreyi bölün ya da koruma / kesit boyutunu yeniden seçin'), data: { I: r.steady.I } });
      }
    } else if (r.status === 'unchecked') {
      out.push({ code: 'AYD.MCB', severity: 'unchecked', key: c.key, refs,
        message: t('{nm}: {nTotal} LED sürücü — ani akım kontrol edilemedi ({text})', { nm, nTotal: r.nTotal, text: r.text }),
        fix: mcb ? t('Sürücünün Ipeak / darbe süresini ya da bu MCB için üretici tablosunu girin') : t('Pano cetvelinde devreyi tanımlayın (eğri B/C/D ve In)') });
    }
    if (r.partial) {
      out.push({ code: 'AYD.SURUCUVERI', severity: 'info', key: `${c.key}#kismi`, refs, message: t('{nm}: {partial} — bu sürücüler ani akım toplamına katılmadı', { nm, partial: r.partial }),
        fix: t('Sürücünün Ipeak / darbe süresini girin') });
    }
    if (r.unknown.length) {
      out.push({ code: 'AYD.SURUCUTANIMSIZ', severity: 'warning', key: `${c.key}#tanimsiz`, refs,
        message: t('{nm}: tanımsız sürücü kimliği: {v}', { nm, v: [...new Set(r.unknown)].join(', ') }), fix: t('LENI → sürücü kütüphanesinde tanımlayın') });
    }
    if (c.noDriver && r.nTotal) {
      out.push({ code: 'AYD.SURUCUVERI', severity: 'info', key: `${c.key}#veri`, refs,
        message: t('{nm}: {noDriver} armatürün sürücü verisi yok — ani akım yalnız {nTotal} sürücüyle değerlendirildi', { nm, noDriver: c.noDriver, nTotal: r.nTotal }),
        fix: t('Armatür tipine sürücü atayın (LENI → armatür güçleri ve sürücüler)') });
    }
  }
  return out;
}

/**
 * LPD bulguları. results: [{name, lpd, lpdn, profile?}], profiles: lpdProfiles(); varsayılan profil defProfile.
 */
export function lpdFindings(results, profiles = {}, defProfile = '') {
  const out = [];
  for (const r of results || []) {
    const key = r.profile || defProfile;
    const p = key ? profiles[key] : null;
    if (!p) continue;
    const chk = lpdCheck(r, p);
    if (!chk || chk.ok) continue;
    if (chk.ok === null) {
      out.push({ code: 'AYD.LPD', severity: 'unchecked', key: `lpd#${r.name}`, refs: { uids: r.uids || [] }, clause: CLAUSE.lpd,
        message: t('{name}: LPD sınırı kontrol edilemedi — eksik: {list}', { name: r.name, list: chk.missing.join(', ') }), fix: t('LENI komutunda armatür tipi gücünü girin') });
      continue;
    }
    const parts = chk.fails.map((f) => (f.k === 'lpd' ? `LPD ${nf(f.val, 2)} W/m² > ${nf(f.max, 2)}` : `LPD/100 lx ${nf(f.val, 2)} > ${nf(f.max, 2)} W/(m²·100 lx)`));
    out.push({ code: 'AYD.LPD', severity: 'warning', key: `lpd#${r.name}`, refs: { uids: r.uids || [] }, clause: `${CLAUSE.lpd}: ${p.ad || key}${p.kaynak ? ` (${p.kaynak})` : ''}`,
      message: `${r.name}: ${parts.join('; ')}`, fix: t('Daha verimli armatür seçin ya da armatür sayısını / gücünü azaltın'), data: { lpd: r.lpd, lpdn: r.lpdn } });
  }
  return out;
}
