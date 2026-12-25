// EN 1838 acil (güvenlik) aydınlatması denetimi — saf mantık, DOM yok. Arayüz: src/ext/emergency.js
// Belge: docs/features/emergency.md · Testler: tests/emergency*.test.js · Sınır tablosu: src/rules/en1838.json
//
// Hesap çekirdeği src/light/illum.js'tir (doğrudan bileşen, 3B armatür duruşu). Acil durumda:
//   Φ_acil = Φ_anma · BLF   (BLF: acil akı faktörü; ya da üreticinin verdiği acil akı Φ_acil doğrudan girilir)
//   → armatür tipinin akı çarpanı Φ_acil / Φ_anma ile ölçeklenir; yansıma 0 (yalnız doğrudan bileşen), MF ayrıca uygulanır.
// Denetimler (madde numaraları EN 1838:2013; 2024 baskısının farkları doğrulanmadı — bkz. en1838.json):
//   4.2 kaçış yolu     merkez hattında Emin ≥ 1 lx, genişliğin %50'si olan orta bantta Emin ≥ 0,5 lx, merkez hattında Emax/Emin ≤ 40;
//                      genişlik > 2 m: yol ⌈w/2⌉ eşit şeride bölünür, her şerit ayrı denetlenir
//   4.3 anti-panik     0,5 m kenar bandı dışındaki çekirdek alanda Emin ≥ 0,5 lx, Emax/Emin ≤ 40
//   4.4 yüksek risk    E ≥ max(0,1·E_görev, 15 lx), düzgünlük ≥ 0,1 (varsayılan Emin/Emax — güvenli yönde; tabloda uo_tanim 'ort' ile Emin/Ē)
//   4.1 vurgu noktası  noktaya yatayda ≤ 2 m uzaklıkta acil armatür; ekipman noktasında (yangın/ilk yardım/alarm) E ≥ 5 lx
//   kamaşma            düşeyden 60°–90° bölgesinde tüm azimutlarda I ≤ I_max(montaj yüksekliği)
//   5 işaret           görüş mesafesi d = Z·h (Z = 100 dıştan, 200 içten aydınlatmalı)
// Bağıntılar ve kabuller VoltCAD'in kendi ifadesidir; standart metni ve tabloları kopyalanmamıştır.

import EN1838 from '../rules/en1838.json' with { type: 'json' };
import { prepareInstance, illuminanceAt, measureSpec, localAngles, intensityC, lampSetScale } from './illum.js';
import { luminousFlux, insideRing, ringArea } from '../photometry.js';
import { decimalSep, getOutLang, N_, t, tOut } from '../i18n.js';
import { birlesik, kararImi, kararMetni, sinir } from '../karar.js';

const D2R = Math.PI / 180, R2D = 180 / Math.PI;
export const DEFAULT_RULES = EN1838;
export const SAMPLE_LABEL = t('Kurgusal örnek — gerçek ürün verisi değildir');
/** Bulgu ve rapor dipnotu (can güvenliği) */
const DISCLAIMER_IDS = [
  N_('Tasarım yardımıdır; Binaların Yangından Korunması Hakkında Yönetmelik, itfaiye onayı ve mühendis doğrulaması esastır. '),
  N_('Yalnız doğrudan bileşen hesaplanır (yansıma 0): sonuç gerçek değerin altında kalır.'),
];
export const DISCLAIMER = DISCLAIMER_IDS.map((m) => t(m)).join('');
/** Dipnotun belge çıktı dilindeki metni (PDF raporu) */
export const disclaimerOut = () => DISCLAIMER_IDS.map((m) => tOut(m)).join('');
export const LIMITS = Object.freeze({ samples: 20000, gridNodes: 40000, points: 5000, signs: 2000 });

// ------------------------------------------------------------------ kural tablosu

const isObj = (o) => o && typeof o === 'object' && !Array.isArray(o);
function deepMerge(a, b) {
  if (!isObj(b)) return a;
  const out = { ...a };
  for (const [k, v] of Object.entries(b)) {
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
    out[k] = isObj(v) && isObj(a?.[k]) ? deepMerge(a[k], v) : v;
  }
  return out;
}
/** Kullanıcı tablosunu (kısmi olabilir) varsayılanın üzerine birleştirir */
export function rulesTable(user = null) { return user ? deepMerge(DEFAULT_RULES, user) : DEFAULT_RULES; }

const num = (v) => (v === '' || v == null ? NaN : +v);
/** Tabloyu doğrular → hata iletileri (boş: geçerli) */
export function validateRules(tbl) {
  const errs = [];
  if (!isObj(tbl)) return [t('Tablo nesne olmalı')];
  const pos = (path, v, { allowZero = false, max = Infinity } = {}) => {
    const n = num(v);
    if (!(Number.isFinite(n) && (allowZero ? n >= 0 : n > 0) && n <= max)) errs.push(allowZero ? t('{path} ≥ 0 sayı olmalı', { path }) : t('{path} > 0 sayı olmalı', { path }));
  };
  const k = tbl.kacis_yolu || {}, a = tbl.antipanik || {}, r = tbl.yuksek_risk || {}, v = tbl.vurgu || {}, g = tbl.kamasma || {}, s = tbl.isaret || {};
  pos('kacis_yolu.genislik_max_m', k.genislik_max_m); pos('kacis_yolu.merkez_min_lx', k.merkez_min_lx);
  pos('kacis_yolu.bant_orani', k.bant_orani, { max: 1 }); pos('kacis_yolu.bant_min_lx', k.bant_min_lx); pos('kacis_yolu.oran_max', k.oran_max);
  pos('antipanik.min_lx', a.min_lx); pos('antipanik.kenar_bandi_m', a.kenar_bandi_m, { allowZero: true }); pos('antipanik.oran_max', a.oran_max);
  pos('yuksek_risk.oran_gorev', r.oran_gorev, { max: 1 }); pos('yuksek_risk.min_lx', r.min_lx); pos('yuksek_risk.uo_min', r.uo_min, { max: 1 });
  if (r.olcut != null && !['min', 'ort'].includes(r.olcut)) errs.push(t("yuksek_risk.olcut 'min' ya da 'ort' olmalı"));
  if (r.uo_tanim != null && !['max', 'ort'].includes(r.uo_tanim)) errs.push(t("yuksek_risk.uo_tanim 'max' ya da 'ort' olmalı"));
  pos('vurgu.mesafe_max_m', v.mesafe_max_m); pos('vurgu.ekipman_min_lx', v.ekipman_min_lx);
  if (v.ekipman_olcu != null && !['Eh', 'Ev'].includes(v.ekipman_olcu)) errs.push(t("vurgu.ekipman_olcu 'Eh' ya da 'Ev' olmalı"));
  pos('isaret.z_dis', s.z_dis); pos('isaret.z_ic', s.z_ic);
  pos('kamasma.gamma_min', g.gamma_min, { allowZero: true, max: 180 }); pos('kamasma.gamma_max', g.gamma_max, { max: 180 });
  if (!(num(g.gamma_min) < num(g.gamma_max))) errs.push(t('kamasma.gamma_min < gamma_max olmalı'));
  if (!Array.isArray(g.kademeler) || !g.kademeler.length) errs.push(t('kamasma.kademeler boş olmayan dizi olmalı'));
  else {
    let prev = -Infinity;
    g.kademeler.forEach((x, i) => {
      if (!isObj(x)) { errs.push(t('kamasma.kademeler[{i}] nesne olmalı', { i })); return; }
      const last = i === g.kademeler.length - 1;
      if (!(last && x.h_max == null)) {
        if (!(num(x.h_max) > prev)) errs.push(t('kamasma.kademeler[{i}].h_max artan sayı olmalı (son kademe null olabilir)', { i }));
        prev = num(x.h_max);
      }
      pos(`kamasma.kademeler[${i}].kacis_cd`, x.kacis_cd); pos(`kamasma.kademeler[${i}].yuksek_risk_cd`, x.yuksek_risk_cd);
    });
  }
  pos('genel.sure_min_dk', tbl.genel?.sure_min_dk);
  return errs;
}
/** JSON metninden kullanıcı tablosu → {table, errors} (eksik alanlar varsayılandan) */
export function parseRulesJson(text) {
  let o;
  try { o = JSON.parse(String(text ?? '')); } catch (err) { return { table: null, errors: [t('JSON okunamadı: {message}', { message: err.message })] }; }
  if (!isObj(o)) return { table: null, errors: [t('Tablo nesne olmalı')] };
  const merged = rulesTable(o);
  const errors = validateRules(merged);
  return errors.length ? { table: null, errors } : { table: o, errors: [] };
}

// ------------------------------------------------------------------ acil armatür veri modeli

export const MODES = { maintained: t('Sürekli (normalde de yanar)'), 'non-maintained': t('Sürekli olmayan (yalnız acilde)') };
export const SUPPLIES = { self: t('Kendinden akülü'), central: t('Merkezi akü') };
/**
 * Acil armatür kaydı (tip başına): {emFlux, blf, durationMin, mode, supply, responseS?}
 *   emFlux: acil durumda armatür akısı [lm] (verilirse BLF'nin önüne geçer), blf: acil akı faktörü (0 < BLF ≤ 1),
 *   durationMin: anma süresi [dk], mode: 'maintained' | 'non-maintained', supply: 'self' | 'central'
 */
export function normEmergency(o) {
  const r = { emFlux: null, blf: null, durationMin: null, mode: 'non-maintained', supply: 'self', responseS: null };
  if (!isObj(o)) return r;
  const f = num(o.emFlux); if (Number.isFinite(f) && f > 0) r.emFlux = f;
  const b = num(o.blf); if (Number.isFinite(b) && b > 0 && b <= 1) r.blf = b;
  const d = num(o.durationMin); if (Number.isFinite(d) && d > 0) r.durationMin = Math.min(d, 10000);
  if (o.mode in MODES) r.mode = o.mode;
  if (o.supply in SUPPLIES) r.supply = o.supply;
  const t = num(o.responseS); if (Number.isFinite(t) && t >= 0) r.responseS = t;
  return r;
}
/** Tipin anma (normal işletme) armatür akısı [lm]: dağılımdan integral × lamba seti × kullanıcı akı ölçeği */
export function ratedFlux(type) {
  if (!type?.ph) return 0;
  if (!(type._fluxDist > 0)) type._fluxDist = luminousFlux(type.ph);
  return type._fluxDist * lampSetScale(type.ph, type.lampSet ?? 0) * (type.fluxScale ?? 1);
}
/** Acil akı anma akısını aşamaz (pay: katalog yuvarlaması); aşan değer geçersizdir, "veri yok" sayılır */
const EM_FLUX_TOL = 1.05;
/**
 * Acil işletme akı çarpanı k_acil = Φ_acil / Φ_anma.
 * Öncelik: kayıttaki emFlux → kayıttaki BLF → tipin kendi acil verisi (type.emergency: GLDF vb.) → 1 (veri yok, uyarı).
 * @returns {{k:number, src:'emFlux'|'blf'|'tip'|'yok', emFlux:number, rated:number}}
 */
export function emergencyFactor(type, rec = null) {
  const em = normEmergency(rec);
  const own = normEmergency(type?.emergency);
  const rated = ratedFlux(type);
  const pick = (e, src) => {
    if (e.emFlux > 0 && rated > 0 && e.emFlux <= rated * EM_FLUX_TOL) return { k: e.emFlux / rated, src, emFlux: e.emFlux, rated };
    if (e.blf > 0) return { k: e.blf, src: src === 'emFlux' ? 'blf' : src, emFlux: rated * e.blf, rated };
    return null;
  };
  return pick(em, 'emFlux') || pick(own, 'tip') || { k: 1, src: 'yok', emFlux: rated, rated, over: rated > 0 && (em.emFlux > 0 || own.emFlux > 0) };
}
/** Tip için birleşik acil verisi (kayıt alanı boşsa tipin kendi verisi) */
export function emergencyData(type, rec = null) {
  const em = normEmergency(rec), own = normEmergency(type?.emergency);
  // kayıtta açıkça verilen alanlar tipin kendi verisinin (GLDF vb.) önüne geçer
  const given = Object.fromEntries(Object.entries(em).filter(([k, v]) => v != null && rec?.[k] != null && rec[k] !== ''));
  return { ...own, ...given, ...emergencyFactor(type, rec) };
}
/**
 * Acil işletme tipleri: her tipin akı ölçeği k_acil ile çarpılır (özgün tip nesnesi değişmez).
 * @param {object[]} types illum.js LuminaireType listesi @param {object} recs {tipKodu: kayıt}
 */
export function emergencyTypes(types, recs = {}) {
  return (types || []).map((t) => {
    const em = emergencyData(t, recs?.[t.id]);
    return { ...t, fluxScale: (t.fluxScale ?? 1) * em.k, em, base: t };
  });
}

/**
 * Kurgusal örnek acil armatür (Lambert dağılımı I(γ) = Φ/π · cos γ, γ ≤ 90°; mutlak fotometri). Gerçek ürün değildir:
 * fotometri dosyası yüklenmemiş projelerde ön tasarım içindir ve raporda "örnek" olarak işaretlenir.
 */
export function sampleEmergencyType(emFlux = 200, id = 'ACIL-ORNEK') {
  const F = num(emFlux) > 0 ? +emFlux : 200;
  const g = Array.from({ length: 181 }, (_, i) => i);
  const v = g.map((x) => (x < 90 ? (F / Math.PI) * Math.cos(x * D2R) : 0));
  const ph = { format: 'ÖRNEK', sym: 'rot', planes: [{ a: 0, v }], pa: [0], gAngles: g, absolute: true, Imax: F / Math.PI, info: { lumName: SAMPLE_LABEL, sets: [] }, warnings: [], tilt: null };
  return { id, name: `${SAMPLE_LABEL} (${Math.round(F)} lm, Lambert)`, file: t('(örnek)'), ph, fluxScale: 1, lampSet: 0, sample: true, _fluxDist: F, emergency: { emFlux: F, durationMin: 60 } };
}

// ------------------------------------------------------------------ geometri yardımcıları

/** [[x,y],…] ya da düz dizi → [[x,y],…] (ardışık yinelenen noktalar atılır) */
export function toPts(a) {
  const out = [];
  if (!Array.isArray(a)) return out;
  const flat = typeof a[0] === 'number';
  const n = flat ? a.length / 2 : a.length;
  for (let i = 0; i < n; i++) {
    const x = flat ? a[2 * i] : a[i]?.[0] ?? a[i]?.x, y = flat ? a[2 * i + 1] : a[i]?.[1] ?? a[i]?.y;
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    const p = out[out.length - 1];
    if (p && Math.hypot(p[0] - x, p[1] - y) < 1e-9) continue;
    out.push([x, y]);
  }
  return out;
}
const flatOf = (pts) => pts.flat();
export function polylineLength(pts) { let L = 0; for (let i = 1; i < pts.length; i++) L += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); return L; }
/** Noktanın doğru parçasına uzaklığı */
export function segDist(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy;
  const t = L2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / L2)) : 0;
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}
/** Noktanın kapalı çokgen kenarlarına en küçük uzaklığı (düz dizi halka) */
export function ringEdgeDist(x, y, r) {
  let d = Infinity;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) d = Math.min(d, segDist(x, y, r[j], r[j + 1], r[i], r[i + 1]));
  return d;
}
/** İki doğru parçası kesişiyor mu (uç noktada değme dahil değil) */
export function segmentsCross(a, b, c, d) {
  const o = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  const d1 = o(c, d, a), d2 = o(c, d, b), d3 = o(a, b, c), d4 = o(a, b, d);
  const eps = 1e-12;
  return ((d1 > eps && d2 < -eps) || (d1 < -eps && d2 > eps)) && ((d3 > eps && d4 < -eps) || (d3 < -eps && d4 > eps));
}
/** EN 12464-1'den ödünç ızgara aralığı p = 0,2·5^log10(d) [m] (EN 1838 ızgara tanımlamaz), 0,05…10 m */
export function autoSpacing(d) {
  if (!(d > 0)) return 0.5;
  return Math.max(0.05, Math.min(10, 0.2 * Math.pow(5, Math.log10(d))));
}
const statsOf = (vals) => {
  let mn = Infinity, mx = -Infinity, s = 0, iMin = -1;
  vals.forEach((v, i) => { if (v < mn) { mn = v; iMin = i; } if (v > mx) mx = v; s += v; });
  const avg = vals.length ? s / vals.length : 0;
  return { Emin: vals.length ? mn : 0, Emax: vals.length ? mx : 0, Eavg: avg, iMin, ratio: vals.length ? (mn > 0 ? mx / mn : Infinity) : NaN, U0: avg > 0 ? mn / avg : 0 };
};
const fmtSep = (ds) => (v, d = 2) => (Number.isFinite(v) ? (+v).toFixed(d).replace('.', ds) : v === Infinity ? '∞' : '—');
const fmt = (v, d = 2) => fmtSep(decimalSep())(v, d);
/** Çıktı (rapor / çizim) dilinin ondalık ayırıcısıyla */
const fmtO = (v, d = 2) => fmtSep(decimalSep(getOutLang()))(v, d);
export { fmt as fmtTr };

// ------------------------------------------------------------------ 4.2 kaçış yolu

/**
 * Kaçış yolu örnekleri: merkez hattı boyunca adım aralıklı kesitler; her kesitte şerit merkezi ve orta bant noktaları.
 * Genişlik > genislik_max_m ise yol n = ⌈w / w_max⌉ eşit şeride bölünür.
 * @param {number[][]} pts merkez hattı [m] @param {number} width [m]
 * @returns {{strips: {offset, width, centre: {x,y,s}[], band: {x,y,s}[]}[], length:number, step:number}}
 */
export function routeSamples(pts, width, { step = 0.5, bandPts = 5, rules = DEFAULT_RULES } = {}) {
  const P = toPts(pts);
  if (P.length < 2) throw new Error(t('Kaçış yolu en az iki noktalı merkez hattı olmalı'));
  if (!(width > 0)) throw new Error(t('Kaçış yolu genişliği > 0 olmalı'));
  const L = polylineLength(P);
  if (!(L > 0)) throw new Error(t('Kaçış yolu uzunluğu sıfır'));
  const K = rules.kacis_yolu;
  const wMax = +K.genislik_max_m || 2;
  const n = Math.max(1, Math.ceil(width / wMax - 1e-9));
  const ws = width / n;
  let st = +step > 0 ? +step : 0.5;
  const nStep = Math.ceil(L / st - 1e-9);
  const perSec = n * (1 + Math.max(2, bandPts));
  if (perSec * 2 > LIMITS.samples) throw new Error(t('{v} olanaksız büyük — değeri ve birimini denetleyin', { v: `${t('Genişlik')} = ${Math.round(width)} m` })); // örnek sayısı sınırsız büyürdü
  if ((nStep + 1) * perSec > LIMITS.samples) st = L / Math.max(1, Math.floor(LIMITS.samples / perSec) - 1);
  // kesit konumları: eşit adım + köşeler
  const sects = [];
  let acc = 0;
  for (let i = 0; i < P.length - 1; i++) {
    const [ax, ay] = P[i], [bx, by] = P[i + 1];
    const sl = Math.hypot(bx - ax, by - ay);
    const nx = -(by - ay) / sl, ny = (bx - ax) / sl;
    const k = Math.max(1, Math.ceil(sl / st - 1e-9));
    for (let j = 0; j <= k; j++) {
      if (j === 0 && i > 0) continue; // köşe bir önceki parçanın sonunda eklendi
      const t = j / k;
      sects.push({ x: ax + (bx - ax) * t, y: ay + (by - ay) * t, s: acc + sl * t, nx, ny });
    }
    acc += sl;
  }
  const nb = Math.max(2, Math.round(bandPts));
  const strips = [];
  for (let i = 0; i < n; i++) {
    const off = -width / 2 + ws * (i + 0.5);
    const half = (ws * (+K.bant_orani || 0.5)) / 2;
    const centre = [], band = [];
    for (const c of sects) {
      centre.push({ x: c.x + c.nx * off, y: c.y + c.ny * off, s: c.s });
      for (let j = 0; j < nb; j++) {
        const o = off - half + (2 * half * j) / (nb - 1);
        band.push({ x: c.x + c.nx * o, y: c.y + c.ny * o, s: c.s });
      }
    }
    strips.push({ offset: off, width: ws, half, centre, band });
  }
  return { strips, length: L, step: st, n };
}

// Acil akısı bilinmeyen armatürler (tip kaydında ne Φ_acil ne BLF, src = 'yok'): sahne anma akısının tamamıyla hesaplanır. Bu bir
// ÜST SINIRDIR (akü / evirici ile çalışan armatür anma akısını aşmaz). Tam akıyla bile sağlanmayan ölçüt "uygun değil"dir; tam
// akıyla sağlanan ölçüt ise ancak akısı bilinen armatürler tek başına yetiyorsa "uygun", yoksa "kontrol edilemedi" olur.
function fluxUnknown(scene) {
  const un = (scene || []).filter((L) => L?.type?.em?.src === 'yok');
  return { n: un.length, known: un.length ? scene.filter((L) => !un.includes(L)) : scene, all: un.length === (scene || []).length, ids: [...new Set(un.map((L) => String(L.type.id ?? '')))] };
}
const judgeMin = (U) => (value, limit, lower) => {
  const ok = sinir(value, '≥', limit);
  if (!U.n || ok !== true) return ok;
  return U.known.length && sinir(lower(), '≥', limit) === true ? true : null;
};
/** Oran ölçütü (Emax/Emin, U0): bütün armatürler aynı tipse akı çarpanından bağımsızdır; değilse akı bilinmeden karar verilemez */
const judgeRatio = (ok, U) => (!U.n || (U.all && U.ids.length === 1 && ok === false) ? ok : null);

/**
 * Kaçış yolu denetimi (4.2). scene: illum.js prepareScene çıktısı (acil akı çarpanları uygulanmış, MF dahil).
 * @param {{pts:number[][], width:number, z?:number, label?:string}} route z: zemin kotu [m] (ölçüm zeminde)
 * @returns {{kind:'route', strips, Emin, Emax, ratio, bandMin, length, width, checks: object[], ok:boolean|null}} ok null: kontrol edilemedi (fluxMissing: acil akısı girilmemiş tipler)
 */
export function evalRoute(scene, route, { step = 0.5, rules = DEFAULT_RULES, visible = null } = {}) {
  const K = rules.kacis_yolu;
  const z = (+route.z || 0) + (+K.olcum_yuksekligi_m || 0);
  const S = routeSamples(route.pts, +route.width, { step, rules });
  const m = measureSpec('Eh');
  const E = (p) => illuminanceAt(scene, [p.x, p.y, z], m, { visible });
  const U = fluxUnknown(scene), judge = judgeMin(U);
  const Elow = (p) => illuminanceAt(U.known, [p.x, p.y, z], m, { visible });
  const strips = S.strips.map((s) => {
    const cv = s.centre.map(E), bv = s.band.map(E);
    const c = statsOf(cv), b = statsOf(bv);
    return {
      offset: s.offset, width: s.width,
      centre: { ...c, minAt: s.centre[c.iMin] || null, n: cv.length, values: cv, pts: s.centre },
      band: { ...b, minAt: s.band[b.iMin] || null, n: bv.length },
    };
  });
  const worst = (f) => strips.reduce((a, s) => (f(s) < f(a) ? s : a), strips[0]);
  const cMin = worst((s) => s.centre.Emin), bMin = worst((s) => s.band.Emin);
  const rMax = strips.reduce((a, s) => (s.centre.ratio > a.centre.ratio ? s : a), strips[0]);
  const clause = `EN 1838 ${K.madde}`;
  const checks = [
    { key: 'merkez', label: t('Merkez hattında Emin'), labelOut: tOut('Merkez hattında Emin'), value: cMin.centre.Emin, limit: +K.merkez_min_lx, op: '≥', ok: judge(cMin.centre.Emin, +K.merkez_min_lx, () => Math.min(...S.strips.map((s) => Math.min(...s.centre.map(Elow))))), at: cMin.centre.minAt, clause },
    { key: 'bant', label: t('Orta bantta (genişliğin %{v}\'i) Emin', { v: Math.round((+K.bant_orani || 0.5) * 100) }), labelOut: tOut('Orta bantta (genişliğin %{v}\'i) Emin', { v: Math.round((+K.bant_orani || 0.5) * 100) }), value: bMin.band.Emin, limit: +K.bant_min_lx, op: '≥', ok: judge(bMin.band.Emin, +K.bant_min_lx, () => Math.min(...S.strips.map((s) => Math.min(...s.band.map(Elow))))), at: bMin.band.minAt, clause },
    { key: 'oran', label: t('Merkez hattında Emax/Emin'), labelOut: tOut('Merkez hattında Emax/Emin'), value: rMax.centre.ratio, limit: +K.oran_max, op: '≤', ok: judgeRatio(sinir(rMax.centre.ratio, '≤', +K.oran_max), U), at: rMax.centre.minAt, clause },
  ];
  return {
    kind: 'route', label: route.label || '', width: +route.width, length: S.length, step: S.step, nStrips: S.n, strips,
    Emin: cMin.centre.Emin, Emax: Math.max(...strips.map((s) => s.centre.Emax)), ratio: rMax.centre.ratio, bandMin: bMin.band.Emin,
    checks, ok: birlesik(checks), fluxMissing: U.ids, wide: S.n > 1,
  };
}

// ------------------------------------------------------------------ alan ızgarası (4.3 / 4.4)

/**
 * Alan ızgarası (hücre merkezli; aralık verilmezse EN 12464-1'den ödünç p). border: kenar bandı [m] (bu bandın içindeki
 * noktalar atılır). Düğüm sayısı sınırı aşılırsa aralık büyütülür.
 * @param {number[]} ring düz dizi [m]
 */
export function areaGrid(ring, { spacing = 'auto', border = 0 } = {}) {
  if (!Array.isArray(ring) || ring.length < 6) throw new Error(t('Alan en az üç köşeli kapalı çokgen olmalı'));
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < ring.length; i += 2) { x0 = Math.min(x0, ring[i]); x1 = Math.max(x1, ring[i]); y0 = Math.min(y0, ring[i + 1]); y1 = Math.max(y1, ring[i + 1]); }
  const W = x1 - x0, H = y1 - y0;
  if (!(W > 0 && H > 0)) throw new Error(t('Alan geçersiz (sıfır alan)'));
  let p = spacing === 'auto' || !(+spacing > 0) ? autoSpacing(Math.max(W, H)) : +spacing;
  let nx = Math.max(1, Math.ceil(W / p - 1e-9)), ny = Math.max(1, Math.ceil(H / p - 1e-9));
  while (nx * ny > LIMITS.gridNodes) { p *= 1.25; nx = Math.max(1, Math.ceil(W / p - 1e-9)); ny = Math.max(1, Math.ceil(H / p - 1e-9)); }
  const sx = W / nx, sy = H / ny;
  const pts = [];
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const x = x0 + sx * (i + 0.5), y = y0 + sy * (j + 0.5);
    if (!insideRing(x, y, ring)) continue;
    if (border > 0 && ringEdgeDist(x, y, ring) < border - 1e-9) continue;
    pts.push({ x, y });
  }
  return { pts, sx, sy, nx, ny, spacing: Math.max(sx, sy), area: ringArea(ring), dims: [W, H] };
}

const smallNote = (area, lim, out = false) => (out ? tOut : t)('Alan {area} m² ≤ {alan_esigi_m2} m²: anti-panik aydınlatması yalnız risk değerlendirmesi gerektiriyorsa zorunludur', { area: (out ? fmtO : fmt)(area, 1), alan_esigi_m2: lim });

/**
 * Anti-panik (açık) alan denetimi (4.3): 0,5 m kenar bandı dışında zeminde Emin ≥ 0,5 lx, Emax/Emin ≤ 40.
 * @param {{ring:number[], z?:number, label?:string}} area
 */
export function antiPanic(scene, area, { spacing = 'auto', rules = DEFAULT_RULES, visible = null } = {}) {
  const A = rules.antipanik;
  const z = (+area.z || 0) + (+A.olcum_yuksekligi_m || 0);
  const G = areaGrid(area.ring, { spacing, border: +A.kenar_bandi_m || 0 });
  const clause = `EN 1838 ${A.madde}`;
  const base = { kind: 'antipanic', label: area.label || '', area: G.area, spacing: G.spacing, n: G.pts.length, pts: G.pts };
  if (!G.pts.length) {
    return { ...base, Emin: NaN, Emax: NaN, Eavg: NaN, ratio: NaN, ok: null, unchecked: true,
      checks: [{ key: 'cekirdek', label: t('Kenar bandı dışında hesap noktası'), labelOut: tOut('Kenar bandı dışında hesap noktası'), value: 0, limit: 1, op: '≥', ok: null, unchecked: true, clause }] };
  }
  const m = measureSpec('Eh');
  const vals = G.pts.map((p) => illuminanceAt(scene, [p.x, p.y, z], m, { visible }));
  const s = statsOf(vals);
  const U = fluxUnknown(scene), judge = judgeMin(U);
  const checks = [
    { key: 'min', label: t('Çekirdek alanda Emin'), labelOut: tOut('Çekirdek alanda Emin'), value: s.Emin, limit: +A.min_lx, op: '≥', ok: judge(s.Emin, +A.min_lx, () => Math.min(...G.pts.map((p) => illuminanceAt(U.known, [p.x, p.y, z], m, { visible })))), at: G.pts[s.iMin], clause },
    { key: 'oran', label: 'Emax/Emin', value: s.ratio, limit: +A.oran_max, op: '≤', ok: judgeRatio(sinir(s.ratio, '≤', +A.oran_max), U), at: G.pts[s.iMin], clause },
  ];
  const small = G.area <= +A.alan_esigi_m2;
  return { ...base, ...s, values: vals, checks, ok: birlesik(checks), fluxMissing: U.ids, small,
    note: small ? smallNote(G.area, A.alan_esigi_m2) : '', noteOut: small ? smallNote(G.area, A.alan_esigi_m2, true) : '' };
}

/**
 * Yüksek riskli görev alanı (4.4): E ≥ max(oran·E_görev, min_lx), düzgünlük ≥ uo_min.
 * Düzgünlüğün tanımı doğrulanmadı: uo_tanim 'max' → Emin/Emax (varsayılan; güvenli yönde, "en büyük:en küçük ≤ 10:1" okuması),
 * 'ort' → U0 = Emin/Ē (EN 12665 genel tanımı; daha gevşek). Sonuçta her ikisi de (U0, Umax) raporlanır.
 * @param {{ring:number[], Etask:number, wp?:number, z?:number, label?:string}} area wp: görev düzlemi yüksekliği [m]
 */
export function highRisk(scene, area, { spacing = 'auto', rules = DEFAULT_RULES, visible = null } = {}) {
  const R = rules.yuksek_risk;
  const Et = +area.Etask;
  if (!(Et > 0)) throw new Error(t('Görevin gerekli bakımlı aydınlık düzeyi (E_görev) > 0 olmalı'));
  const Ereq = Math.max((+R.oran_gorev || 0.1) * Et, +R.min_lx || 15);
  const z = (+area.z || 0) + (+area.wp || 0);
  const G = areaGrid(area.ring, { spacing, border: 0 });
  if (!G.pts.length) throw new Error(t('Alan içinde hesap noktası yok'));
  const m = measureSpec('Eh');
  const vals = G.pts.map((p) => illuminanceAt(scene, [p.x, p.y, z], m, { visible }));
  const s = statsOf(vals);
  const U = fluxUnknown(scene), judge = judgeMin(U);
  const crit = R.olcut === 'ort' ? 'ort' : 'min';
  const Ev = crit === 'ort' ? s.Eavg : s.Emin;
  const clause = `EN 1838 ${R.madde}`;
  const uoDef = R.uo_tanim === 'ort' ? 'ort' : 'max';
  const Umax = s.Emax > 0 ? s.Emin / s.Emax : 0;
  const Uval = uoDef === 'ort' ? s.U0 : Umax;
  const checks = [
    { key: 'e', label: t('{v} (gerekli max({oran_gorev}%·{Et}; {v2}) lx)', { v: crit === 'ort' ? 'Ē' : 'Emin', oran_gorev: fmt(+R.oran_gorev * 100, 0), Et: fmt(Et, 0), v2: fmt(+R.min_lx, 0) }), labelOut: tOut('{v} (gerekli max({oran_gorev}%·{Et}; {v2}) lx)', { v: crit === 'ort' ? 'Ē' : 'Emin', oran_gorev: fmtO(+R.oran_gorev * 100, 0), Et: fmtO(Et, 0), v2: fmtO(+R.min_lx, 0) }), value: Ev, limit: Ereq, op: '≥', ok: judge(Ev, Ereq, () => { const lo = statsOf(G.pts.map((p) => illuminanceAt(U.known, [p.x, p.y, z], m, { visible }))); return crit === 'ort' ? lo.Eavg : lo.Emin; }), at: G.pts[s.iMin], clause },
    { key: 'uo', label: uoDef === 'ort' ? 'U0 = Emin/Ē' : 'Emin/Emax', value: Uval, limit: +R.uo_min, op: '≥', ok: judgeRatio(sinir(Uval, '≥', +R.uo_min), U), at: G.pts[s.iMin], clause },
  ];
  return { kind: 'highrisk', label: area.label || '', area: G.area, spacing: G.spacing, n: G.pts.length, pts: G.pts, values: vals, ...s, Umax, uoDef, Ereq, Etask: Et, crit, checks, ok: birlesik(checks), fluxMissing: U.ids };
}

// ------------------------------------------------------------------ 4.1 vurgu noktaları

/** Vurgu noktası türleri: Türkçe ileti kimlikleri (çıktıda tOut) ve arayüz etiketleri (EMPHASIS_KINDS) */
const EMPHASIS_IDS = {
  cikis: N_('Çıkış kapısı'), merdiven: N_('Merdiven'), kot: N_('Kot farkı'), yon: N_('Yön değişimi'), kesisim: N_('Koridor kesişimi'), son_cikis: N_('Son çıkış (dışarıda)'),
  yangin: N_('Yangın söndürme ekipmanı'), ilkyardim: N_('İlk yardım noktası'), alarm: N_('Yangın alarm butonu'), isaret: N_('Güvenlik işareti'),
};
export const EMPHASIS_KINDS = Object.fromEntries(Object.entries(EMPHASIS_IDS).map(([k, m]) => [k, t(m)]));
/**
 * Vurgu noktaları: her noktaya yatayda ≤ mesafe_max_m uzaklıkta en az bir acil armatür; ekipman noktalarında E ≥ ekipman_min_lx
 * (ölçü 'Eh': zeminde yatay — 2013 değerleriyle tutarlı varsayılan; 'Ev': ekipman yüzünde düşey, az yönüne bakan, ekipman_yukseklik_m'de).
 * @param {{x,y,z?,kind,az?,label?,uid?}[]} points az: ekipman yüzünün baktığı yön [°]
 */
export function emphasisCheck(scene, points, { rules = DEFAULT_RULES, visible = null, measure = null } = {}) {
  const V = rules.vurgu;
  const dMax = +V.mesafe_max_m || 2;
  const equip = new Set(V.ekipman || []);
  const meas = measure || V.ekipman_olcu || 'Eh';
  const clause = `EN 1838 ${V.madde}`;
  const U = fluxUnknown(scene), judge = judgeMin(U);
  return (points || []).slice(0, LIMITS.points).map((p) => {
    let dmin = Infinity, near = null;
    for (const L of scene) { const d = Math.hypot(L.x - p.x, L.y - p.y); if (d < dmin) { dmin = d; near = L; } }
    const checks = [{ key: 'mesafe', label: t('En yakın acil armatüre yatay uzaklık'), labelOut: tOut('En yakın acil armatüre yatay uzaklık'), value: dmin, limit: dMax, op: '≤', ok: dmin <= dMax + 1e-9, at: p, clause }];
    let E = null;
    if (equip.has(p.kind)) {
      const z0 = +p.z || 0;
      const at = (sc) => (meas === 'Eh'
        ? illuminanceAt(sc, [p.x, p.y, z0], measureSpec('Eh'), { visible })
        : illuminanceAt(sc, [p.x, p.y, z0 + (+V.ekipman_yukseklik_m || 1.2)], measureSpec('Ev', { az: +p.az || 0 }), { visible }));
      E = at(scene);
      checks.push({ key: 'e', label: t('Ekipman noktasında {v}', { v: meas === 'Eh' ? t('Eh (zemin)') : t('Ev (düşey)') }), labelOut: tOut('Ekipman noktasında {v}', { v: meas === 'Eh' ? tOut('Eh (zemin)') : tOut('Ev (düşey)') }), value: E, limit: +V.ekipman_min_lx, op: '≥', ok: judge(E, +V.ekipman_min_lx, () => at(U.known)), at: p, clause });
    }
    return { kind: 'emphasis', point: p, dist: dmin, nearest: near ? { x: near.x, y: near.y } : null, E, measure: meas, checks, ok: birlesik(checks), fluxMissing: U.ids };
  });
}

// ------------------------------------------------------------------ kamaşma

/** Montaj yüksekliğine göre en büyük ışık şiddeti [cd]; kind: 'kacis' (kaçış yolu / anti-panik) | 'yuksek_risk' */
export function glareLimit(h, kind = 'kacis', rules = DEFAULT_RULES) {
  const list = rules.kamasma?.kademeler || [];
  const col = kind === 'yuksek_risk' ? 'yuksek_risk_cd' : 'kacis_cd';
  for (const k of list) if (k.h_max == null || h < +k.h_max) return +k[col];
  return list.length ? +list[list.length - 1][col] : Infinity;
}
/**
 * Armatürün dünya çerçevesinde düşeyden gamma_min…gamma_max bölgesindeki en büyük şiddeti (tüm azimutlar; eğimli armatür dahil).
 * prep: illum.js prepareInstance (MF = 1 ile hazırlanmalı: kamaşma gerçek akıyla değerlendirilir).
 */
export function maxIntensityInZone(prep, { gMin = 60, gMax = 90, dA = 5, dG = 1, dB = 0.1 } = {}) {
  let best = { I: 0, az: 0, gamma: gMin };
  const ph = prep.ph, R = prep.R;
  // dünya yönü (az, γ) [°] için şiddet
  const atWorld = (azD, gD) => {
    const sg = Math.sin(gD * D2R), cg = Math.cos(gD * D2R);
    const { C, gamma } = localAngles(prep, sg * Math.cos(azD * D2R), sg * Math.sin(azD * D2R), -cg);
    const I = intensityC(ph, C, gamma) * prep.k;
    if (I > best.I) best = { I, az: azD, gamma: gD };
  };
  // 1) kaba ızgara
  const nA = Math.round(360 / dA), nG = Math.max(1, Math.round((gMax - gMin) / dG));
  for (let i = 0; i < nA; i++) for (let j = 0; j <= nG; j++) atWorld(i * dA, gMin + ((gMax - gMin) * j) / nG);
  // I(C, γ) ölçüm hücrelerinde çift doğrusaldır: bölgedeki en büyük değer ya bölge içindeki bir ölçüm düğümünde ya da bölge
  // sınırında (dünya γ = gMin / gMax) bulunur. Izgara arasına düşen dar tepe bu yüzden düğümlerden yakalanır.
  // 2) simetriyle açılmış tüm C düzlemleri (yerel)
  const Cs = new Set();
  if (ph.sym === 'rot' || ph.planes.length === 1) { for (let c = 0; c < 360; c += 0.5) Cs.add(c); } else {
    const m = (c) => ((c % 360) + 360) % 360;
    for (const { a } of ph.planes) {
      Cs.add(m(a));
      if (ph.sym === 'c0') Cs.add(m(360 - a));
      else if (ph.sym === 'quad') { Cs.add(m(180 - a)); Cs.add(m(180 + a)); Cs.add(m(360 - a)); } else if (ph.sym === 'c90') Cs.add(m(180 - a));
    }
  }
  const s = prep.s < 0 ? -1 : 1;
  const toWorld = (Cd, gd) => {
    const sg = Math.sin(gd * D2R), lx = sg * Math.cos(Cd * D2R), ly = s * sg * Math.sin(Cd * D2R), lz = -Math.cos(gd * D2R);
    const wx = R[0] * lx + R[1] * ly + R[2] * lz, wy = R[3] * lx + R[4] * ly + R[5] * lz, wz = R[6] * lx + R[7] * ly + R[8] * lz;
    return { az: ((Math.atan2(wy, wx) * R2D) % 360 + 360) % 360, gamma: Math.atan2(Math.hypot(wx, wy), -wz) * R2D };
  };
  const evalLocal = (Cd, gd, w) => {
    const I = intensityC(ph, Cd, gd) * prep.k;
    if (I > best.I) best = { I, az: w.az, gamma: w.gamma };
  };
  const eps = 1e-9;
  for (const c of Cs) for (const g of ph.gAngles) {
    const w = toWorld(c, g);
    if (w.gamma >= gMin - eps && w.gamma <= gMax + eps) evalLocal(c, g, w);
  }
  // 3) bölge sınırı. Eğimsiz armatürde dünya γ = yerel γ → sınır köşeleri (C düzlemi, gMin/gMax) kesin;
  //    eğimli armatürde sınır eğrisi dB adımla taranır.
  const upright = Math.abs(R[8] - 1) < 1e-12;
  if (upright) { for (const c of Cs) for (const g of [gMin, gMax]) evalLocal(c, g, toWorld(c, g)); } else {
    const nB = Math.round(360 / dB);
    for (let i = 0; i < nB; i++) { atWorld(i * dB, gMin); atWorld(i * dB, gMax); }
  }
  return best;
}
/** Akı bilinmiyorsa Imax üst sınırdır: sınırın altındaysa kesin uygundur, üstündeyse karar verilemez */
function glareOk(I, limit, type) {
  const ok = sinir(I, '≤', limit);
  return ok === false && type?.em?.src === 'yok' ? null : ok;
}
/**
 * Kamaşma denetimi (tip × montaj yüksekliği başına bir kez).
 * @param {object[]} instances illum.js örnekleri (type: acil tipi) @param {{floorZ?:number, kind?:string}} o
 */
export function glareCheck(instances, { rules = DEFAULT_RULES, floorZ = 0, kind = 'kacis' } = {}) {
  const G = rules.kamasma;
  const seen = new Map();
  for (const inst of instances || []) {
    const h = (+inst.z || 0) - floorZ;
    const key = `${inst.type?.id ?? inst.typeId}|${h.toFixed(2)}|${(+inst.tilt || 0).toFixed(3)}|${(+inst.roll || 0).toFixed(3)}|${(inst.fluxScale ?? 1).toFixed(4)}`;
    const cur = seen.get(key);
    if (cur) { cur.n++; cur.uids.push(...(inst.uid ? [inst.uid] : [])); continue; }
    const prep = prepareInstance(inst, inst.type, { MF: 1 });
    const mx = maxIntensityInZone(prep, { gMin: +G.gamma_min, gMax: +G.gamma_max });
    const limit = glareLimit(h, kind, rules);
    seen.set(key, { typeId: inst.type?.id ?? inst.typeId, h, Imax: mx.I, az: mx.az, gamma: mx.gamma, limit, ok: glareOk(mx.I, limit, inst.type), fluxMissing: inst.type?.em?.src === 'yok', n: 1, uids: inst.uid ? [inst.uid] : [], kind: 'glare', use: kind, clause: `EN 1838 ${G.madde}` });
  }
  return [...seen.values()];
}

// ------------------------------------------------------------------ 5 güvenlik işaretleri

/** Görüş mesafesi d = Z · h [m]; illum: 'ic' (içten aydınlatmalı) | 'dis' (dıştan) */
export function signDistance(h, illum = 'ic', rules = DEFAULT_RULES) {
  const S = rules.isaret;
  const Z = illum === 'dis' ? +S.z_dis : +S.z_ic;
  return +h > 0 ? Z * +h : 0;
}
/**
 * İşaret kapsamı: hedef noktaların her biri en az bir işaretten görülebiliyor mu (uzaklık ≤ d, işaret yüzüne dikle açı ≤ görüş
 * açısı, aradaki duvar parçalarıyla kesişme yok).
 * @param {{x,y,dir:number,h:number,illum:'ic'|'dis',uid?,label?}[]} signs dir: işaret yüzünün baktığı yön [rad]
 * @param {{x,y}[]} points  @param {{segments?: number[][][]}} o segments: [[[x1,y1],[x2,y2]], …] engel (duvar) parçaları
 */
export function signCoverage(signs, points, { rules = DEFAULT_RULES, segments = [] } = {}) {
  const S = rules.isaret;
  const cosMax = Math.cos((+S.gorus_aci_max || 80) * D2R);
  const list = (signs || []).slice(0, LIMITS.signs).map((s) => ({ ...s, d: signDistance(s.h, s.illum, rules) }));
  const out = (points || []).slice(0, LIMITS.samples).map((p) => {
    let by = -1, dist = Infinity;
    for (let i = 0; i < list.length; i++) {
      const s = list[i];
      const dx = p.x - s.x, dy = p.y - s.y, d = Math.hypot(dx, dy);
      if (!(d <= s.d + 1e-9)) continue;
      if (d > 1e-9 && Number.isFinite(s.dir) && (dx * Math.cos(s.dir) + dy * Math.sin(s.dir)) / d < cosMax - 1e-12) continue;
      if (segments.some((g) => segmentsCross([s.x, s.y], [p.x, p.y], g[0], g[1]))) continue;
      if (d < dist) { dist = d; by = i; }
    }
    return { ...p, by, dist, ok: by >= 0 };
  });
  return { signs: list, points: out, covered: out.filter((p) => p.ok).length, total: out.length, ok: birlesik(out) };
}

// ------------------------------------------------------------------ süre / renksel geriverim

/** Akü süresi denetimi: anma süresi ≥ gerekli (dk) */
export function durationCheck(em, requiredMin = null, rules = DEFAULT_RULES) {
  const req = +requiredMin > 0 ? +requiredMin : +rules.genel.sure_min_dk;
  const d = normEmergency(em).durationMin;
  return { required: req, value: d, ok: sinir(d, '≥', req), missing: d == null, clause: 'EN 1838 4.2 / 4.3' };
}
/** Tipin renksel geriverim indeksi (EULUMDAT lamba seti CRI; yoksa null) */
export function typeRa(type) {
  const sets = type?.ph?.info?.sets;
  const s = Array.isArray(sets) && sets.length ? sets[Math.max(0, Math.min(sets.length - 1, +type.lampSet || 0))] : null;
  const v = num(s?.cri);
  return Number.isFinite(v) && v > 0 ? v : null;
}

// ------------------------------------------------------------------ bulgular (kural motoru şeması: src/rules.js makeFinding)

const chkText = (c, out = false) => {
  const T = out ? tOut : t, F = out ? fmtO : fmt;
  return T('{label} {value} (sınır {op} {limit})', { label: out ? c.labelOut ?? c.label : c.label, value: F(c.value, c.key === 'oran' ? 1 : 2), op: c.op, limit: F(c.limit, c.key === 'uo' ? 2 : c.key === 'oran' ? 0 : 1) });
};
/** Adsız nesnenin kendiliğinden etiketi ("Kaçış yolu #130") tür adıyla başlar; iletide tür adı yinelenmesin → "#130" */
function shortLabel(r) {
  const l = r?.label || '';
  const kinds = { route: [t('Kaçış yolu'), tOut('Kaçış yolu')], antipanic: [t('Anti-panik alanı'), tOut('Anti-panik alanı')], highrisk: [t('Yüksek riskli görev alanı'), tOut('Yüksek riskli görev alanı')] }[r?.kind] || [];
  const k = kinds.find((x) => l.startsWith(`${x} #`));
  return k ? l.slice(k.length + 1) : l;
}
/**
 * Denetim sonuçlarını ham bulgulara çevirir: {code, severity, message, clause, refs: {uids}, key, data}
 * @param {object[]} results evalRoute / antiPanic / highRisk / emphasisCheck / glareCheck / signs / durations sonuçları
 *   (her birinde isteğe bağlı uid, label)
 * @param {{out?: boolean}} [o] out: iletiler belgenin çıktı dilinde (PDF raporu) — varsayılan arayüz dili
 */
export function toFindings(results, { out: outLang = false } = {}) {
  const T = outLang ? tOut : t, F = outLang ? fmtO : fmt, ck = (c) => chkText(c, outLang);
  const out = [];
  const push = (code, severity, message, r, c, key = '') => out.push({
    code, severity, message, clause: c?.clause || r?.clause || '', refs: { uids: [...new Set([].concat(r?.uid || [], r?.uids || []))].filter(Boolean) },
    key: key || c?.key || '', data: { value: c?.value ?? null, limit: c?.limit ?? null, at: c?.at ? { x: c.at.x, y: c.at.y } : null },
  });
  const sev = (c, bad = 'error') => (c.ok === false ? bad : 'unchecked');
  // denetlenemeyen ölçütün nedeni (eksik girdi adıyla)
  const why = (r, c) => (c.ok === false ? '' : r.fluxMissing?.length
    ? T(N_(' — kontrol edilemedi: {ids} için acil akı (Φ_acil) ya da BLF girilmemiş; değer anma akısının tamamıyla'), { ids: r.fluxMissing.join(', ') })
    : T(N_(' — kontrol edilemedi: değer ya da sınır hesaplanamadı')));
  for (const r of results || []) {
    if (!r) continue;
    const sl = shortLabel(r), name = !sl ? '' : sl !== r.label ? sl : `"${sl}"`;
    if (r.kind === 'route') {
      for (const c of r.checks) if (c.ok !== true) push(`EM.KACIS.${c.key.toUpperCase()}`, sev(c), T('Kaçış yolu {name}: {c}{v}', { name, c: ck(c) + why(r, c), v: r.wide ? T(' — {nStrips} şeride bölündü', { nStrips: r.nStrips }) : '' }), r, c);
    } else if (r.kind === 'antipanic') {
      if (r.unchecked) push('EM.ANTIPANIK.CEKIRDEK', 'unchecked', T('Anti-panik alanı {name}: kenar bandı dışında hesap noktası kalmadı (alan çok küçük)', { name }), r, r.checks[0]);
      else for (const c of r.checks) if (c.ok !== true) push(`EM.ANTIPANIK.${c.key.toUpperCase()}`, sev(c), T('Anti-panik alanı {name}: {c}', { name, c: ck(c) + why(r, c) }), r, c);
      if (r.small && !r.unchecked) push('EM.ANTIPANIK.ALAN', 'info', T('Anti-panik alanı {name}: {note}', { name, note: outLang ? r.noteOut ?? r.note : r.note }), r, null, 'alan');
    } else if (r.kind === 'highrisk') {
      for (const c of r.checks) if (c.ok !== true) push(`EM.YR.${c.key.toUpperCase()}`, sev(c), T('Yüksek riskli görev alanı {name}: {c}', { name, c: ck(c) + why(r, c) }), r, c);
    } else if (r.kind === 'emphasis') {
      const lbl = r.point?.label || (EMPHASIS_IDS[r.point?.kind] ? T(EMPHASIS_IDS[r.point.kind]) : '') || T('Vurgu noktası');
      for (const c of r.checks) if (c.ok !== true) push(c.key === 'mesafe' ? 'EM.VURGU.MESAFE' : 'EM.VURGU.E', c.key === 'mesafe' ? sev(c, 'warning') : sev(c), `${lbl}: ${ck(c)}${why(r, c)}`, { ...r, uid: r.point?.uid }, c);
    } else if (r.kind === 'glare') {
      if (r.ok === null) push('EM.KAMASMA', 'unchecked', T(N_('Acil armatür tipi {typeId}: kamaşma sınırı kontrol edilemedi — acil akı (Φ_acil) ya da BLF girilmemiş (anma akısıyla {Imax} cd, sınır {limit} cd)'), { typeId: r.typeId, Imax: F(r.Imax, 0), limit: F(r.limit, 0) }), r, { key: `${r.typeId}|${r.h.toFixed(2)}`, clause: r.clause, value: r.Imax, limit: r.limit });
      else if (!r.ok) push('EM.KAMASMA', 'warning', T('Acil armatür tipi {typeId} (h = {h} m): {v}° / azimut {az}° yönünde I = {Imax} cd > {limit} cd (kamaşma sınırı)', { typeId: r.typeId, h: F(r.h, 2), v: +r.gamma.toFixed(0), az: F(r.az, 0), Imax: F(r.Imax, 0), limit: F(r.limit, 0) }), r, { key: `${r.typeId}|${r.h.toFixed(2)}`, clause: r.clause, value: r.Imax, limit: r.limit });
    } else if (r.kind === 'signs') {
      if (r.ok !== true) push('EM.ISARET.KAPSAM', r.ok === null ? 'unchecked' : 'warning', T('Güvenlik işareti kapsamı {name}: {total}/{total2} yol noktası hiçbir işaretin görüş mesafesinde değil (d = Z·h)', { name, total: r.total - r.covered, total2: r.total }), r, { key: 'kapsam', clause: r.clause || 'EN 1838 5', value: r.covered, limit: r.total, at: r.firstGap });
    } else if (r.kind === 'duration') {
      if (r.missing) push('EM.SURE', 'unchecked', T('Acil armatür tipi {typeId}: anma süresi girilmemiş (gerekli ≥ {required} dk)', { typeId: r.typeId, required: r.required }), r, { key: r.typeId, clause: r.clause });
      else if (!r.ok) push('EM.SURE', 'error', T('Acil armatür tipi {typeId}: anma süresi {value} dk < {required} dk', { typeId: r.typeId, value: r.value, required: r.required }), r, { key: r.typeId, clause: r.clause, value: r.value, limit: r.required });
    } else if (r.kind === 'ra') {
      if (r.value == null) push('EM.RA', 'unchecked', T(N_('Acil armatür tipi {typeId}: Ra kontrol edilemedi — fotometri dosyasında renksel geriverim yok (gerekli ≥ {limit})'), { typeId: r.typeId, limit: r.limit }), r, { key: r.typeId, clause: 'EN 1838 4.2 / 4.3', limit: r.limit });
      else if (r.value < r.limit) push('EM.RA', 'warning', T('Acil armatür tipi {typeId}: Ra {value} < {limit}', { typeId: r.typeId, value: r.value, limit: r.limit }), r, { key: r.typeId, clause: 'EN 1838 4.2 / 4.3', value: r.value, limit: r.limit });
    } else if (r.kind === 'flux') {
      if (r.src === 'yok' && r.over) push('EM.AKI', 'unchecked', T('Acil armatür tipi {typeId}: girilen acil akı (Φ_acil) anma akısından büyük, geçersiz — anma akısının tamamı kullanıldı', { typeId: r.typeId }), r, { key: r.typeId, clause: 'EN 1838 4.1' });
      else if (r.src === 'yok') push('EM.AKI', 'unchecked', T('Acil armatür tipi {typeId}: acil akı (Φ_acil) ya da BLF girilmemiş — anma akısının tamamı kullanıldı', { typeId: r.typeId }), r, { key: r.typeId, clause: 'EN 1838 4.1' });
      if (r.sample) push('EM.ORNEK', 'info', T('Acil armatür tipi {typeId}: {SAMPLE_LABEL} — gerçek fotometri yükleyin', { typeId: r.typeId, SAMPLE_LABEL }), r, { key: r.typeId, clause: '' });
    }
  }
  return out;
}

/** Sonuç özeti (rapor / komut satırı): "Kaçış yolu: Emin 1,25 lx ✓ …" */
export function summaryLine(r) {
  const tail = r?.ok == null && r?.fluxMissing?.length ? tOut(' — KONTROL EDİLEMEDİ: {ids} için acil akı (Φ_acil) ya da BLF girilmemiş (değerler anma akısının tamamıyla)', { ids: r.fluxMissing.join(', ') }) : '';
  return summaryText(r) + tail;
}
function summaryText(r) {
  const ok = kararImi;
  switch (r?.kind) {
    case 'route': return tOut('Kaçış yolu {label} (w {width} m, L {length} m{v}): merkez Emin {Emin} lx {v2} · bant Emin {bandMin} lx {v3} · Emax/Emin {ratio} {v4}', { label: shortLabel(r), width: fmtO(r.width, 2), length: fmtO(r.length, 1), v: r.wide ? tOut(', {nStrips} şerit', { nStrips: r.nStrips }) : '', Emin: fmtO(r.Emin), v2: ok(r.checks[0].ok), bandMin: fmtO(r.bandMin), v3: ok(r.checks[1].ok), ratio: fmtO(r.ratio, 1), v4: ok(r.checks[2].ok) });
    case 'antipanic': return r.unchecked ? `${tOut('Anti-panik {label}: çekirdek alan yok', { label: shortLabel(r) })} — ${kararMetni(null, { out: true })}` : tOut('Anti-panik {label} ({area} m²): Emin {Emin} lx {v} · Emax/Emin {ratio} {v2}', { label: shortLabel(r), area: fmtO(r.area, 1), Emin: fmtO(r.Emin), v: ok(r.checks[0].ok), ratio: fmtO(r.ratio, 1), v2: ok(r.checks[1].ok) });
    case 'highrisk': return tOut('Yüksek risk {label} ({area} m²): {v} {v2} / {Ereq} lx {v3} · {v4} {v5} {v6}', { label: shortLabel(r), area: fmtO(r.area, 1), v: r.crit === 'ort' ? 'Ē' : 'Emin', v2: fmtO(r.crit === 'ort' ? r.Eavg : r.Emin), Ereq: fmtO(r.Ereq, 1), v3: ok(r.checks[0].ok), v4: r.checks[1].labelOut ?? r.checks[1].label, v5: fmtO(r.checks[1].value), v6: ok(r.checks[1].ok) });
    default: return '';
  }
}
export { flatOf };
