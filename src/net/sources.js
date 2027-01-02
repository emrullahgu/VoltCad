// Kaynak boyutlandırma: trafo seçimi (yük + eşzamanlılık + yedek), trafo verimi / PEI / ekotasarım kademe denetimi,
// toplam sahip olma maliyeti (TOC) karşılaştırması ve temel jeneratör boyutlandırması (motor kalkış basamağı).
// DOM içermez. Arayüz: src/ext/losses.js · Kayıp bağıntıları: src/losses.js · Belge: docs/features/losses.md
//
// Bağıntılar (yeniden türetilmiş; standart / tüzük metni gömülmez):
//   Sgerek  = Syük·kd·(1 + yedek)                         gereken görünür güç [kVA]
//   Sr ≥ Sgerek / (n'·βmax)                               n' = n (paralel eşit trafo) ya da n − 1 (yedekli, n−1 ölçütü)
//   PEI     = 1 − 2·(P0 + Pc0)/(Sr·√((P0 + Pc0)/Pk))       en yüksek verim indeksi (= 1 − 2·√((P0+Pc0)·Pk)/Sr)
//             tanım: IEC TS 60076-20:2017 · AB Komisyon Tüzüğü 548/2014 (2019/1783 ile değişik) Ek I
//   PVF     = ((1+i)^n − 1)/(i·(1+i)^n)                   bugünkü değer çarpanı (i: iskonto oranı, n: yıl)
//   A       = ce·Tenerji·PVF                              boşta kayıp kapitalizasyonu [para/kW]
//   B       = ce·T·LLF·β²·PVF                             yük kaybı kapitalizasyonu [para/kW] (β: tepe yük / Sr)
//   TOC     = fiyat + A·P0 + B·Pk                         toplam sahip olma maliyeti (IEC TS 60076-20 kapitalizasyon yaklaşımı)
//   Jeneratör: Ssürekli = Σ Si·kd / βmax ; motor kalkış basamağı Skalkış = Pm/(η·cosφ)·(Ist/In)·kyöntem ;
//              yumuşak yol verici ve sürücüde akım sınırlıdır: Skalkış = Pm/(η·cosφ)·(k×In), kilitli rotor akımından bağımsız
//              geçici gerilim çökmesi d ≈ x′d·s/(1 + x′d·s), s = Skalkış/Sgen  →  Sgen ≥ Skalkış·x′d·(1 − d)/d
//              (basitleştirilmiş eşdeğer devre; ISO 8528-5 geçici başarım sınıfı proje şartnamesinden seçilir)
// Kademe tabloları (EN 50708-2-1 / 548/2014 Ek I) DAĞITILMAZ: kullanıcı CSV ile girer. Örnek tablo KURGUSALDIR.

import { transformerLoss, transformerEfficiency, optimalLoading, lossLoadFactor, HOURS_YEAR } from '../losses.js';
import { t, numLocale, localeNum, brokenDigits } from '../i18n.js';
import * as i18n from '../i18n.js';
import { alanDenetimi } from '../karar.js';
import { ETA_DEFAULT } from '../panel.js';

export const REFS = {
  pei: t('IEC TS 60076-20:2017 (PEI tanımı, kayıp kapitalizasyonu yaklaşımı); AB Komisyon Tüzüğü 548/2014 Ek I, 2019/1783 ile değişik'),
  tiers: t('EN 50708-1-1:2020 (genel), EN 50708-2-1:2020 (orta güç trafoları) — kademe değerleri kullanıcı verisidir'),
  ratings: t('IEC 60076-1 / IEC 60038 tercih edilen anma güçleri (R10 dizisi)'),
  gen: t('ISO 8528-1 (anma), ISO 8528-5 (geçici başarım sınıfları G1…G4 — sınır değeri şartnameden)'),
};

/** Tercih edilen dağıtım trafosu anma güçleri [kVA] (R10 dizisi) */
export const TRAFO_KVA = [50, 63, 100, 125, 160, 200, 250, 315, 400, 500, 630, 800, 1000, 1250, 1600, 2000, 2500, 3150];
/** Jeneratör anma güçleri [kVA] (yaygın piyasa basamakları — kabul; kendi listenizi verin) */
export const GEN_KVA = [20, 30, 45, 60, 80, 100, 125, 150, 200, 250, 300, 350, 400, 450, 500, 630, 750, 800, 1000, 1250, 1500, 1750, 2000, 2250, 2500, 3000];
/** Kalkış yöntemi (kabul; üretici verisiyle değiştirin) — k: kilitli rotor gücünün katı, x: anma akımının katı (motorstart.js MS_DEFAULTS ile aynı) */
export const START_METHODS = {
  DOL: { label: t('Doğrudan yol verme'), k: 1 },
  YD: { label: t('Yıldız-üçgen'), k: 1 / 3 },
  AT: { label: t('Oto-trafo (a²)'), k: 0.65 ** 2 },
  SS: { label: t('Yumuşak yol verici'), x: 3 },
  VFD: { label: t('Frekans çevirici'), x: 1 },
};

const num = (v, d = NaN) => (v === '' || v == null || isNaN(+v) ? d : +v);
const pos = (v) => { const x = num(v); return isFinite(x) && x > 0 ? x : null; };
const fmt = (v, d = 2) => (v == null || v === '' || !isFinite(v) ? '—' : localeNum(+v, numLocale(), d));

// ---------------- PEI ve verim ----------------
/** PEI = 1 − 2·(P0 + Pc0)/(Sr·√((P0 + Pc0)/Pk)); P0, Pc0, Pk [kW], Sr [kVA]. Döner: oran (0…1) */
export function pei({ Sr, P0, Pk, Pc0 = 0 }) {
  const sr = pos(Sr), pk = pos(Pk);
  const p0 = Math.max(0, num(P0, 0)) + Math.max(0, num(Pc0, 0));
  if (!sr || !pk || !(p0 > 0)) return null;
  return 1 - (2 * p0) / (sr * Math.sqrt(p0 / pk));
}
/** PEI'nin gerçekleştiği yük oranı βPEI = √((P0 + Pc0)/Pk) */
export const peiLoading = ({ P0, Pk, Pc0 = 0 }) => optimalLoading({ P0: num(P0, 0) + num(Pc0, 0), Pk });

// ---------------- Kademe tablosu (kullanıcı verisi) ----------------
/**
 * KURGUSAL ÖRNEK — gerçek tüzük/standart değerleri DEĞİLDİR. Biçimi göstermek içindir.
 * Sütunlar: Sr [kVA]; P0max [W]; Pkmax [W]; PEImin [%] (boş bırakılabilir); kademe adı
 */
export const SAMPLE_TIER_CSV = [
  'Sr_kVA;P0max_W;Pkmax_W;PEImin_pct;Kademe',
  t('# KURGUSAL ÖRNEK — gerçek sınır değerleri değildir; kendi kademe tablonuzu (EN 50708-2-1 / 548/2014 Ek I) girin'),
  // veri satırları çevrilmez (parseTierCsv girdisi); yalnız kademe adı çevrilebilir
  ...[[100, 200, 1600], [250, 400, 3000], [400, 550, 4300], [630, 750, 6000], [1000, 1000, 9000], [1600, 1450, 13500], [2500, 2100, 20000]]
    .map(([sr, p0, pk]) => `${sr};${p0};${pk};;${t('ÖRNEK-A')}`),
].join('\n');

/** Kademe CSV'si: ';' / ',' / sekme ayraçlı; '#' ile başlayan satır açıklama; ondalık virgül kabul. */
export function parseTierCsv(text) {
  const rows = [], errors = [];
  const lines = String(text || '').split(/\r\n|\r|\n/).map((l) => l.replace(/^﻿/, '').trim()).filter((l) => l && !l.startsWith('#'));
  for (const [i, l] of lines.entries()) {
    const sep = l.includes(';') ? ';' : l.includes('\t') ? '\t' : ',';
    const c = l.split(sep).map((x) => x.trim());
    const n = (x) => (x === '' || x == null ? null : brokenDigits(x) ? NaN : num(String(x).replace(/\s/g, '').replace(',', '.'), NaN));
    const Sr = n(c[0]);
    if (!(Sr > 0)) { if (!(i === 0 && isNaN(Sr))) errors.push(t('Satır {v1}: Sr okunamadı', { v1: i + 1 })); continue; } // ilk satır başlık olabilir
    const P0max = n(c[1]), Pkmax = n(c[2]), PEImin = n(c[3]);
    if ([P0max, Pkmax, PEImin].some((v) => v != null && isNaN(v))) { errors.push(t('Satır {v1}: sayı okunamadı', { v1: i + 1 })); continue; }
    rows.push({ Sr, P0max, Pkmax, PEImin, label: c[4] || '' });
  }
  rows.sort((a, b) => a.Sr - b.Sr);
  return { rows, errors };
}

/**
 * Trafonun kademe tablosuna uygunluğu. Sr tabloda yoksa komşu iki satır arasında doğrusal ara değer (kabul);
 * tablo dışında denetim yapılmaz. P0, Pk [kW] girilir; tablo W.
 */
export function tierCheck({ Sr, P0, Pk }, tiers) {
  const rows = (tiers || []).filter((r) => r.Sr > 0);
  if (!rows.length || !(Sr > 0)) return null;
  let lim = rows.find((r) => Math.abs(r.Sr - Sr) < 1e-6);
  let interp = false;
  if (!lim) {
    const i = rows.findIndex((r) => r.Sr > Sr);
    if (i <= 0) return { ok: null, outside: true, text: i18n.t('Sr = {Sr} kVA kademe tablosu aralığı dışında', { Sr: fmt(Sr, 0) }) };
    const a = rows[i - 1], b = rows[i], t = (Sr - a.Sr) / (b.Sr - a.Sr);
    const L = (x, y) => (x == null || y == null ? null : x + t * (y - x));
    lim = { Sr, P0max: L(a.P0max, b.P0max), Pkmax: L(a.Pkmax, b.Pkmax), PEImin: L(a.PEImin, b.PEImin), label: a.label === b.label ? a.label : `${a.label}/${b.label}` };
    interp = true;
  }
  const p0 = num(P0, NaN) * 1000, pk = num(Pk, NaN) * 1000;
  const okP0 = lim.P0max == null || !isFinite(p0) ? null : p0 <= lim.P0max + 1e-9;
  const okPk = lim.Pkmax == null || !isFinite(pk) ? null : pk <= lim.Pkmax + 1e-9;
  const pe = pei({ Sr, P0, Pk });
  const okPei = lim.PEImin == null || pe == null ? null : pe * 100 >= lim.PEImin - 1e-9;
  const checks = [okP0, okPk, okPei].filter((v) => v != null);
  return { ok: checks.length ? checks.every(Boolean) : null, okP0, okPk, okPei, lim, interp, pei: pe };
}

// ---------------- Kapitalizasyon ve TOC ----------------
/** Bugünkü değer çarpanı PVF = ((1+i)^n − 1)/(i·(1+i)^n); i [%]. i = 0 → n */
export function pvFactor(ratePct, years) {
  const i = num(ratePct, 0) / 100, n = Math.max(0, num(years, 0));
  if (!(n > 0)) return 0;
  if (Math.abs(i) < 1e-12) return n;
  const q = Math.pow(1 + i, n);
  return (q - 1) / (i * q);
}
/**
 * Kayıp kapitalizasyon katsayıları [para/kW].
 * @param {object} p {price: para/kWh, years, rate (%), T (h/yıl, yük), Tenergized (h/yıl), LLF, beta (tepe yük/Sr)}
 */
export function capitalization(p) {
  const ce = Math.max(0, num(p.price, 0));
  const T = pos(p.T) ?? HOURS_YEAR, Ten = pos(p.Tenergized) ?? T;
  const LLF = num(p.LLF, NaN) >= 0 ? num(p.LLF) : lossLoadFactor(num(p.LF, 1), num(p.k, 0.3));
  const beta = Math.max(0, num(p.beta, 1));
  const pvf = pvFactor(p.rate, p.years);
  return { A: ce * Ten * pvf, B: ce * T * LLF * beta * beta * pvf, pvf, LLF, beta, T, Ten, ce };
}
/** TOC = fiyat + A·P0 + B·Pk (P0, Pk kW) */
export function toc({ price = 0, P0 = 0, Pk = 0 }, { A, B }) {
  return num(price, 0) + num(A, 0) * num(P0, 0) + num(B, 0) * num(Pk, 0);
}

/**
 * Alternatif trafoların TOC karşılaştırması. Her alternatifin yük oranı β = Syük/Sr (Syük verilmişse),
 * aksi halde cap.beta. Döner: sıralı satırlar (rank 1 = en düşük TOC) ve en iyi seçenek.
 * @param {object[]} alts [{name, Sr, P0, Pk, price}]
 * @param {object} p capitalization() girdileri + {Sload (kVA), tiers}
 */
export function compareAlternatives(alts, p = {}) {
  const Sload = pos(p.Sload);
  const errors = [...(p.errors || []), ...alanDenetimi([[p.years, i18n.t('Değerlendirme süresi [yıl]'), 0, 100, { acik: true }], [p.rate, i18n.t('İskonto oranı [%]'), 0, 100],
    [p.price, i18n.t('Enerji fiyatı [/kWh]'), 0, 1e6, { bos: true }], ...(Sload ? [] : [[p.beta, i18n.t('Tepe yük oranı β (elle)'), 0, 10, { acik: true, bos: true }]])])];
  const rows = (alts || []).map((a, idx) => {
    const Sr = pos(a.Sr), P0 = pos(a.P0), Pk = pos(a.Pk), price = num(a.price);
    if (!Sr) return { idx, name: a.name || t('Seçenek {v1}', { v1: idx + 1 }), ok: false, error: t('Sr girilmeli') };
    // girilmeyen kayıp ya da fiyat 0 sayılırsa verisi olmayan seçenek en ucuz çıkar
    const kayip = { acik: true }, bos = (v) => String(v ?? '').trim() === '';
    const alan = [[a.Sr, 'Sr', 0, 1e6], [a.P0, 'P0', 0, 1e4, kayip], [a.Pk, 'Pk', 0, 1e4, kayip], [a.price, i18n.t('Fiyat'), 0, 1e9]], miss = alan.filter((x) => bos(x[0]));
    const bad = [...errors, ...(miss.length ? [t('Sıralamaya alınmadı, eksik ya da geçersiz: {list}', { list: miss.map((x) => x[1]).join(', ') })] : []), ...alanDenetimi(alan.filter((x) => !bos(x[0])))];
    if (bad.length) return { idx, name: a.name || t('Seçenek {v1}', { v1: idx + 1 }), ok: false, error: bad.join('; ') };
    const beta = Sload ? Sload / Sr : Math.max(0, num(p.beta, 1));
    const cap = capitalization({ ...p, beta });
    const T = toc({ price, P0, Pk }, cap);
    const loss = transformerLoss({ Sr, P0, Pk, S: beta * Sr });
    const ti = p.tiers ? tierCheck({ Sr, P0, Pk }, p.tiers) : null;
    return {
      idx, name: a.name || t('Seçenek {v1}', { v1: idx + 1 }), ok: true, Sr, P0, Pk, price, beta, A: cap.A, B: cap.B, capP0: cap.A * P0, capPk: cap.B * Pk, TOC: T,
      Ppeak: loss.P, Eyear: P0 * cap.Ten + Pk * beta * beta * cap.LLF * cap.T, eta: transformerEfficiency({ Sr, P0, Pk, beta, cos: num(p.cos, 1) }),
      betaOpt: optimalLoading({ P0, Pk }), pei: pei({ Sr, P0, Pk }), tier: ti, overload: beta > 1 + 1e-9,
    };
  });
  const valid = rows.filter((r) => r.ok && !r.overload);
  const sorted = [...valid].sort((a, b) => a.TOC - b.TOC);
  sorted.forEach((r, i) => { r.rank = i + 1; });
  const best = sorted[0] || null;
  for (const r of valid) r.delta = best ? r.TOC - best.TOC : null;
  return { rows, best, errors, pvf: pvFactor(p.rate, p.years) };
}

// ---------------- Trafo seçimi ----------------
/**
 * Yükten trafo seçimi.
 * @param {object} p {loadKVA, diversity (kd), reserve (%), maxLoading (%), n (paralel adet), redundant (n−1),
 *   ratings: kVA[], criterion: 'technical'|'toc', alternatives: [{name,Sr,P0,Pk,price}], cap: capitalization girdileri, tiers}
 */
export function selectTransformer(p) {
  const errors = [], warnings = [];
  const load = num(p.loadKVA, NaN);
  if (!(load > 0)) errors.push(t('Yük gücü (kVA) sıfırdan büyük olmalı'));
  errors.push(...alanDenetimi([[p.diversity, i18n.t('Eşzamanlılık kd'), 0, 1, { acik: true }], [p.reserve, i18n.t('Yedek / büyüme payı [%]'), 0, 1000],
    [p.maxLoading, i18n.t('En büyük yüklenme βmax [%]'), 0, 200, { acik: true }], [p.n, i18n.t('Paralel trafo sayısı'), 1, 100]]));
  const kd = num(p.diversity, 1) > 0 ? Math.min(1, num(p.diversity, 1)) : 1;
  const reserve = Math.max(0, num(p.reserve, 0)) / 100;
  const bmax = (num(p.maxLoading, 100) > 0 ? num(p.maxLoading, 100) : 100) / 100;
  const nIn = num(p.n, 1), nBad = !(Number.isInteger(nIn) && nIn >= 1);
  const n = Math.max(1, Math.round(nIn));
  const redundant = !!p.redundant && n > 1;
  const blocked = nBad || (p.redundant && n < 2); // istenen koşul sağlanmadan güç önerilmez
  if (nBad) warnings.push(t('Paralel trafo sayısı 1 ya da daha büyük tam sayı olmalı ({n})', { n: String(p.n) }));
  else if (blocked) warnings.push(t('Yedekli (n−1) seçim için en az 2 trafo gerekir: trafo önerilmedi, sayıyı artırın ya da yedekliyi kapatın'));
  if (errors.length) return { ok: false, errors, warnings, Sr: null };
  const Sreq = load * kd * (1 + reserve);
  const nEff = redundant ? n - 1 : n;
  const SperUnit = Sreq / (nEff * bmax);
  const ratings = (Array.isArray(p.ratings) && p.ratings.length ? p.ratings : TRAFO_KVA).map(Number).filter((x) => x > 0).sort((a, b) => a - b);
  const Sr = blocked ? null : ratings.find((r) => r >= SperUnit - 1e-9) ?? null;
  if (Sr == null && !blocked) warnings.push(t('Gereken birim güç {SperUnit} kVA en büyük anma gücünü ({v1} kVA) aşıyor — trafo sayısını artırın', { SperUnit: fmt(SperUnit, 0), v1: fmt(ratings[ratings.length - 1], 0) }));
  const beta = Sr ? (load * kd) / (n * Sr) : null; // normal işletmede (tüm trafolar çalışırken) yük oranı
  const out = { ok: true, errors, warnings, load, kd, reserve, bmax, n, redundant, nEff, Sreq, SperUnit, Sr, beta, criterion: 'technical' };
  if (!blocked && p.criterion === 'toc' && Array.isArray(p.alternatives) && p.alternatives.length) {
    const okAlts = p.alternatives.filter((a) => pos(a.Sr) && +a.Sr >= SperUnit - 1e-9);
    if (!okAlts.length) warnings.push(t('Alternatiflerin hiçbiri gereken birim gücü karşılamıyor — teknik seçim gösterildi'));
    else {
      const cmp = compareAlternatives(okAlts, { ...(p.cap || {}), Sload: (load * kd) / n, tiers: p.tiers });
      if (cmp.best) { out.criterion = 'toc'; out.best = cmp.best; out.compare = cmp; out.Sr = cmp.best.Sr; out.beta = cmp.best.beta; }
      else if (cmp.errors.length) warnings.push(...cmp.errors.map((neden) => t('TOC ile seçilemedi, teknik seçim gösterildi: {neden}', { neden })));
      else warnings.push(t('Gereken gücü karşılayan alternatiflerin P0, Pk ya da fiyatı eksik: TOC ile seçilemedi, teknik seçim gösterildi'));
    }
  }
  return out;
}

// ---------------- Jeneratör ----------------
/** Yükün çalışma görünür gücü [kVA]: motorlarda P mil gücüdür (Pel = P/η) */
export function loadKVA(l) {
  const P = Math.max(0, num(l.kW, 0)), cos = num(l.cos, 0.85) > 0 ? Math.min(1, num(l.cos, 0.85)) : 0.85;
  const eta = l.motor ? (num(l.eta) > 0 && num(l.eta) <= 1 ? num(l.eta) : ETA_DEFAULT) : 1;
  return (P / eta) / cos;
}
/** Motor kalkış görünür gücü [kVA] = Sçalışma·(Ist/In)·kyöntem; akım sınırlı yöntemde Sçalışma·x (startX: girilmiş ×In; yumuşak yol verici kilitli rotor akımını aşmaz) */
export function startKVA(l) {
  if (!l.motor) return 0;
  const kst = num(l.kst, 7) > 0 ? num(l.kst, 7) : 7;
  const m = START_METHODS[l.start] || START_METHODS.DOL;
  if (num(l.startFactor) > 0) return loadKVA(l) * kst * num(l.startFactor);
  const x = m.x && (num(l.startX) > 0 ? num(l.startX) : m.x);
  return loadKVA(l) * (m.x ? (l.start === 'SS' ? Math.min(x, kst) : x) : kst * m.k);
}
/** Motor yükünde girilmemiş, hesapta kabul edilen değerler (loadKVA / startKVA varsayılanları) */
export function motorAssumed(l) {
  if (!l.motor) return [];
  const ok = (v) => num(v, NaN) > 0 && num(v) <= 1, m = START_METHODS[l.start], par = num(l.startFactor) > 0 || num(l.startX) > 0;
  return [!ok(l.cos) && `cos φ = ${fmt(0.85, 2)}`, !ok(l.eta) && `η = ${fmt(ETA_DEFAULT, 2)}`, !(num(l.kst, NaN) > 0) && l.start !== 'VFD' && `Ist/In = ${fmt(7, 0)}`, !par && m?.x && `Ist = ${fmt(m.x, 0)}×In`, !par && l.start === 'AT' && `a = ${fmt(0.65, 2)}`].filter(Boolean);
}
/** Geçici gerilim çökmesi d ≈ x′d·s/(1 + x′d·s), s = Skalkış/Sgen */
export function voltageDip(Sstep, Sgen, xd = 0.25) {
  const s = num(Sstep, 0) / num(Sgen, NaN);
  if (!isFinite(s) || s <= 0) return 0;
  return (xd * s) / (1 + xd * s);
}

/**
 * Temel jeneratör boyutlandırması.
 * @param {object} p {loads: [{name, kW, cos, eta, motor, kst, start, startFactor, startX}], diversity, maxLoading (%), xd (p.u.),
 *   dip (% izin verilen geçici çökme), startCap (kalkışta kısa süreli kVA kapasitesi / anma), ratings}
 */
export function sizeGenerator(p) {
  const errors = [], warnings = [];
  if (p.incomplete?.length) errors.push(t('Gücü girilmemiş devreler: {list}. Pano toplamı eksik, jeneratör gücü kontrol edilemedi: güçleri PANO cetvelinde girin ya da toplamı elle yazın', { list: p.incomplete.join(', ') }));
  // boş / okunamayan yük satırı listeden sessizce düşerse ve cos φ varsayılana dönerse jeneratör küçük seçilir
  for (const [i, l] of (p.loads || []).entries()) {
    const ad = l.name || i18n.t('Yük {n}', { n: i + 1 });
    errors.push(...alanDenetimi([[l.kW ?? '', `${ad}, kW`, 0, 1e5]]));
    if (num(l.kW, 0) > 0) errors.push(...alanDenetimi([[l.cos, `${ad}, cos φ`, 0, 1, { acik: true, bos: !!l.motor }], ...(l.motor ? [[l.eta, `${ad}, η`, 0, 1, { acik: true, bos: true }], [l.kst, `${ad}, Ist/In`, 0, 20, { acik: true, bos: true }]] : [])]));
  }
  errors.push(...alanDenetimi([[p.diversity, i18n.t('Eşzamanlılık kd'), 0, 1, { acik: true }], [p.maxLoading, i18n.t('Sürekli yüklenme sınırı [%]'), 0, 150, { acik: true }],
    [p.xd, 'x′d [p.u.]', 0, 2, { acik: true }], [p.dip, i18n.t('İzin verilen gerilim çökmesi [%]'), 0, 99, { acik: true }], [p.startCap, i18n.t('Kalkış kVA kapasitesi [×Sr]'), 0, 20, { acik: true }]]));
  const loads = (p.loads || []).filter((l) => num(l.kW, 0) > 0);
  if (!loads.length) errors.push(t('En az bir yük (kW > 0) girilmeli'));
  const kd = num(p.diversity, 1) > 0 ? Math.min(1, num(p.diversity, 1)) : 1;
  const bmax = (num(p.maxLoading, 80) > 0 ? num(p.maxLoading, 80) : 80) / 100;
  const xd = num(p.xd, 0.25) > 0 ? num(p.xd, 0.25) : 0.25;
  const dip = (num(p.dip, 15) > 0 && num(p.dip, 15) < 100 ? num(p.dip, 15) : 15) / 100;
  const startCap = num(p.startCap, 2.5) > 0 ? num(p.startCap, 2.5) : 2.5;
  if (errors.length) return { ok: false, errors, warnings, incomplete: p.incomplete };
  const rows = loads.map((l) => ({ name: l.name || '', kW: +l.kW, motor: !!l.motor, S: loadKVA(l), Sstart: startKVA(l), method: l.motor ? (START_METHODS[l.start] ? l.start : 'DOL') : null }));
  const asm = loads.map((l) => ({ name: l.name || 'Motor', a: motorAssumed(l) })).filter((x) => x.a.length);
  if (asm.length) warnings.push(t('Motor verisi girilmedi, kabul edilen: {list}', { list: asm.map((x) => `${x.name} (${x.a.join(', ')})`).join('; ') }));
  const Srun = rows.reduce((s, r) => s + r.S, 0) * kd;
  const Scont = Srun / bmax;
  // en büyük kalkış basamağı: en büyük motor en son yol alır (diğer yükler çalışırken)
  const motors = rows.filter((r) => r.motor);
  const step = motors.length ? motors.reduce((a, b) => (b.Sstart > a.Sstart ? b : a)) : null;
  const Sdip = step ? (step.Sstart * xd * (1 - dip)) / dip : 0;
  // kalkış kVA kapasitesi: en ağır toplamı en büyük kalkışlı motor vermeyebilir (çalışırken büyük pay alan motor çıkarılır)
  const peakOf = (r) => Math.max(0, Srun - r.S * kd) + r.Sstart;
  const capStep = motors.length ? motors.reduce((a, b) => (peakOf(b) > peakOf(a) ? b : a)) : null;
  const Speak = capStep ? peakOf(capStep) : 0;
  const Scap = step ? Speak / startCap : 0;
  const Sreq = Math.max(Scont, Sdip, Scap);
  const governing = Sreq === Scont ? t('sürekli yük') : Sreq === Sdip ? t('kalkışta gerilim çökmesi') : t('kalkış kVA kapasitesi');
  const ratings = (Array.isArray(p.ratings) && p.ratings.length ? p.ratings : GEN_KVA).map(Number).filter((x) => x > 0).sort((a, b) => a - b);
  const Sgen = ratings.find((r) => r >= Sreq - 1e-9) ?? null;
  if (Sgen == null) warnings.push(t('Gereken güç {Sreq} kVA listedeki en büyük jeneratörü aşıyor — paralel jeneratör ya da kalkış yöntemi değişikliği düşünün', { Sreq: fmt(Sreq, 0) }));
  const dipAt = step && Sgen ? voltageDip(step.Sstart, Sgen, xd) : 0;
  if (step && step.method === 'DOL' && Sdip > 2 * Scont) warnings.push(t('{v1} doğrudan yol vermede jeneratörü büyütüyor — yumuşak yol verici / frekans çevirici değerlendirin', { v1: step.name || t('En büyük motor') }));
  return { ok: true, errors, warnings, rows, kd, bmax, xd, dip, startCap, Srun, Scont, step, capStep, Sdip, Speak, Scap, Sreq, governing, Sgen, dipAt, loadAt: Sgen ? Srun / Sgen : null };
}

// ---- d3a/thermeq ----
/**
 * Trafo ısıl modeli (IEC 60076-7, src/net/txaging.js) için kayıp verisi: R = Pk/P0 (anma yükünde yük kaybı / boşta kayıp)
 * ve anma gücü. P0 kayıp durumundan (KAYIPRAPOR) önceliklidir; yoksa kaynak tanımından. Eksikse R = null.
 * @param {object} source proje kaynak tanımı {Sr (kVA), Pk (kW), P0 (kW)}
 * @param {object} [lossSt] kayıp durumu {P0 (kW)} (src/ext/losses.js lossState)
 * @returns {{Sr, P0, Pk, R, from}}
 */
export function transformerLossRatio(source = {}, lossSt = {}) {
  const Sr = pos(source?.Sr);
  const P0 = pos(lossSt?.P0) ?? pos(source?.P0);
  const Pk = pos(source?.Pk);
  return { Sr, P0, Pk, R: P0 && Pk ? Pk / P0 : null, from: pos(lossSt?.P0) ? t('kayıp durumu (P0)') : pos(source?.P0) ? t('kaynak tanımı') : null };
}
