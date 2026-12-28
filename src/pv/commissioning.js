// FV devreye alma testleri — IEC 62446-1 Kategori 1 test listesi, string başına beklenen Voc / Isc ve yalıtım direnci sınırları
// (Dalga 3, pvcomm). Saf mantık, DOM yok. Arayüz: src/ext/pvcomm.js (GESTEST) · Kural paketi: src/rules/pvcomm.js
// Şablonlar: forms/pv/*.vform (rapor kaynakları aşağıda) · Belge: docs/features/pvcomm.md
//
// Bağıntılar (yeniden türetilmiş; standart metni çoğaltılmaz):
//   T_hücre (ölçüm)  = ölçülen modül (arka yüz) sıcaklığı; yoksa T_ortam + (NOCT − 20 °C) · G / 800 W/m²
//                      — STRING sıcaklık modeli: src/pv/strings.js cellTemps (aynı işlev çağrılır)
//                      NOCT/NMOT yoksa T_ortam + ΔT · G / 1000 (ΔT = STRING dTcellDefault, 30 K; tasarım kabulü ışınımla ölçeklenir)
//   Voc,mod(T)       = Voc,STC · [1 + βVoc/100 · (T − 25)]          (src/pv/strings.js moduleAt — STRING ile aynı)
//   ΔVoc(G)          = Nc · n · (k·T/q) · ln(G / 1000)               (tek diyot modelinin açık devre bağıntısından; Nc: seri hücre
//                      sayısı, n: ideallik çarpanı — proje girdisi, varsayılan 1,2; Nc bilinmiyorsa terim atlanır)
//   Voc,string       = Ns · [Voc,mod(T) + ΔVoc(G)]
//   Isc,string       = Isc,STC · (G / 1000) · [1 + αIsc/100 · (T − 25)]   (seri stringde akım modül akımıdır)
//   Sapma            = (ölçülen − beklenen) / beklenen · 100 %;  |sapma| > tolerans (varsayılan %5) → FV.TEST
//   Yalıtım direnci  : sistem gerilimi sınıfına göre test gerilimi ve en küçük direnç — gerilim dayanağı proje girdisi
//                      (usysBasis: 'stc125' Ns · Voc,STC · 1,25 · 'tmin' STRING Voc,maks = Ns · Voc(T_min) · 'max' ikisinin büyüğü,
//                      varsayılan; dayanak lisanslı metinden doğrulanmalı). Tablo PROJE GİRDİSİDİR (dağıtılan değerler doğrulanmamış
//                      başlangıç değeridir; strict satır: U < uMax); min(R+, R−) ≥ R_min
// IEC 62446-1:2016+A1:2018 Kategori 1 test rejimi; madde numaraları lisanslı metinden doğrulanmalıdır.
import { checkDesign, normalizeDesign, cellTemps, moduleAt, tempCoeffs } from './strings.js';

import { tOut, t, N_, numLocale, getOutLang, tc } from '../i18n.js';
import { pctOut, nameOut } from '../i18nout.js';
import { alanDenetimi } from '../karar.js';
export const COMM_VERSION = 1;
export const COMM_REF = N_('IEC 62446-1:2016+A1:2018 — Kategori 1 test rejimi (madde no. lisanslı metinden doğrulanmalı)');
export const K_B = 1.380649e-23, Q_E = 1.602176634e-19;

/**
 * Kategori 1 test listesi (kendi sözlerimizle; standart metni değildir). kind: 'manual' elle işaretlenir, 'strings' string ölçüm
 * tablosundan türetilir, 'earth' topraklama denetimlerine bağlıdır, 'box' birleştirici kutu varsa uygulanır.
 */
export const CAT1_TESTS = Object.freeze([
  { id: 'K1.AC', kind: 'manual', title: N_('AC devre testleri'), criterion: N_('Evirici AC çıkışından bağlantı noktasına IEC 60364-6 doğrulama testleri (süreklilik, yalıtım, çevrim empedansı, KAK)') },
  { id: 'K1.PE', kind: 'earth', title: N_('Koruyucu topraklama / eşpotansiyel iletken sürekliliği'), criterion: N_('Çerçeve / taşıyıcı bağlama noktalarından ana topraklama barasına süreklilik (düşük direnç)') },
  { id: 'K1.POL', kind: 'strings', field: 'pol', title: N_('Kutup (polarite) testi'), criterion: N_('Her string kablosunda kutuplar doğru; birleştirmeden önce') },
  { id: 'K1.BOX', kind: 'box', title: N_('Birleştirici kutu testi'), criterion: N_('Sigortalar takılmadan önce stringlerin gerilimleri karşılaştırılır; ters bağlı string yok') },
  { id: 'K1.VOC', kind: 'strings', field: 'voc', title: N_('String açık devre gerilimi (Voc)'), criterion: N_('Ölçülen Voc, ölçüm koşuluna çevrilmiş beklenen değerden en çok ±tolerans sapar; aynı MPPT stringleri birbiriyle tutarlı') },
  { id: 'K1.ISC', kind: 'strings', field: 'isc', title: N_('String akımı (kısa devre)'), criterion: N_('Ölçülen Isc, ışınım ve sıcaklığa çevrilmiş beklenen değerden en çok ±tolerans sapar') },
  { id: 'K1.FUNC', kind: 'manual', title: N_('İşlevsel testler'), criterion: N_('Ayırıcılar, evirici çalışması, şebeke kesilmesinde durma (ada işletme koruması)') },
  { id: 'K1.RISO', kind: 'strings', field: 'riso', title: N_('DC devre yalıtım direnci'), criterion: N_('Artı–toprak ve eksi–toprak direnci, sistem gerilimine göre test geriliminde en küçük değerin üstünde') },
]);

/**
 * Yalıtım direnci sınırları — PROJE GİRDİSİ. Dağıtılan başlangıç değerleri yaygın yayımlanmış sınıflardır ve lisanslı metinle
 * karşılaştırılmamıştır (verified: false). uMax: sistem gerilimi üst sınırı [V] (null: üstü), testV [V DC], min [MΩ].
 */
export const DEFAULT_RISO = Object.freeze({
  verified: false,
  source: 'IEC 62446-1 yalıtım direnci tablosu (değerler doğrulanmalı — proje girdisi)',
  rows: Object.freeze([
    Object.freeze({ uMax: 120, testV: 250, min: 0.5, strict: true }),
    Object.freeze({ uMax: 500, testV: 500, min: 1 }),
    Object.freeze({ uMax: null, testV: 1000, min: 1 }),
  ]),
});

export const META_FIELDS = [
  ['tesis', N_('Tesis / proje')], ['adres', N_('Adres')], ['musteri', N_('Müşteri')], ['kurulum', N_('Kurulum firması')], ['testEden', N_('Testi yapan')],
  ['tarih', N_('Test tarihi')], ['aletRiso', N_('Yalıtım ölçer (marka / seri no / kalibrasyon)')], ['aletV', N_('Multimetre / pens ampermetre (seri no / kalibrasyon)')],
  ['aletG', N_('Işınım ölçer (seri no / kalibrasyon)')], ['hava', N_('Hava durumu')],
];
export const POLARITY = { '': '—', ok: N_('doğru'), rev: N_('TERS') };
export const ITEM_RESULTS = { '': '—', ok: N_('uygun'), fail: N_('uygun değil'), na: N_('uygulanmaz') };

/** Yalıtım testi için sistem gerilimi dayanağı (proje girdisi; lisanslı metinden doğrulanmalı) */
export const USYS_BASIS = Object.freeze({
  max: N_('ikisinin büyüğü (Ns · Voc,STC · 1,25 ve Ns · Voc(Tmin))'),
  stc125: N_('Ns · Voc,STC · 1,25'),
  tmin: N_('Ns · Voc(Tmin) (STRING Voc,maks)'),
});

export const COMM_DEFAULTS = Object.freeze({
  cond: Object.freeze({ G: null, Tamb: null, Tmod: null, n: 1.2, irr: true }),
  tol: 5, tolSpread: 5, usysBasis: 'max',
  riso: DEFAULT_RISO,
  meta: Object.freeze({}), rows: Object.freeze({}), items: Object.freeze({}),
});

const EPS = 1e-9;
const numv = (v) => { if (v === '' || v == null) return null; const n = typeof v === 'number' ? v : +String(v).trim().replace(',', '.'); return Number.isFinite(n) ? n : null; };
const str = (v, n = 300) => (v == null ? '' : String(v).trim().slice(0, n));
export const fmtTR = (v, d = 1) => (v == null || v === '' || !Number.isFinite(+v) ? '—' : (+(+v).toFixed(d)).toLocaleString(numLocale(), { maximumFractionDigits: d }));
const f = fmtTR;
/** Rapor (çıktı dili) sayısı */
const fOut = (v, d = 1) => (v == null || v === '' || !Number.isFinite(+v) ? '—' : (+(+v).toFixed(d)).toLocaleString(numLocale(getOutLang()), { maximumFractionDigits: d }));
const sgn = (v, d = 1) => (v == null ? '—' : `${v > 0 ? '+' : v < 0 ? '−' : ''}${f(Math.abs(v), d)}`);

/** Yalıtım tablosunu doğrular: satırlar uMax'a göre artan, son satır üst sınırsız. eksik: boş / geçersiz hücre var (birden çok üst sınırsız satır dahil) */
export function normalizeRiso(r) {
  const o = r && typeof r === 'object' ? r : DEFAULT_RISO;
  const ham = (Array.isArray(o.rows) ? o.rows : DEFAULT_RISO.rows).slice(0, 12);
  const eksik = o.eksik === true || ham.some((x) => !(numv(x?.testV) > 0 && numv(x?.min) > 0 && (numv(x?.uMax) == null || numv(x.uMax) > 0))) || ham.filter((x) => numv(x?.uMax) == null).length > 1;
  const rows = ham.map((x) => ({ uMax: numv(x?.uMax), testV: numv(x?.testV), min: numv(x?.min), ...(x?.strict === true ? { strict: true } : {}) }))
    .filter((x) => x.testV > 0 && x.min > 0 && (x.uMax == null || x.uMax > 0));
  rows.sort((a, b) => (a.uMax ?? Infinity) - (b.uMax ?? Infinity));
  return { verified: o.verified === true, source: str(o.source) || DEFAULT_RISO.source, rows: rows.length ? rows : DEFAULT_RISO.rows.map((x) => ({ ...x })), ...(eksik ? { eksik } : {}) };
}

/** Ölçüm verisini kanonik biçime getirir (kopya) */
export function normalizeComm(c = {}) {
  const o = c && typeof c === 'object' ? c : {};
  const cond = { ...COMM_DEFAULTS.cond };
  for (const k of ['G', 'Tamb', 'Tmod', 'n']) { const v = numv(o.cond?.[k]); cond[k] = v ?? COMM_DEFAULTS.cond[k]; }
  if (!(cond.n > 0)) cond.n = COMM_DEFAULTS.cond.n;
  if (cond.G != null && !(cond.G > 0)) cond.G = null;
  cond.irr = o.cond?.irr !== false;
  const tol = numv(o.tol), tolSpread = numv(o.tolSpread);
  const rows = {};
  for (const [id, r] of Object.entries(o.rows && typeof o.rows === 'object' ? o.rows : {})) {
    if (!r || typeof r !== 'object') continue;
    rows[id] = {
      voc: numv(r.voc), isc: numv(r.isc), pol: Object.prototype.hasOwnProperty.call(POLARITY, r.pol ?? '') ? (r.pol ?? '') : '',
      risoP: numv(r.risoP), risoN: numv(r.risoN), testV: numv(r.testV), G: numv(r.G) > 0 ? numv(r.G) : null, Tmod: numv(r.Tmod), note: str(r.note),
    };
  }
  const items = {};
  for (const [id, it] of Object.entries(o.items && typeof o.items === 'object' ? o.items : {})) {
    if (!it || typeof it !== 'object') continue;
    items[id] = { result: Object.prototype.hasOwnProperty.call(ITEM_RESULTS, it.result ?? '') ? (it.result ?? '') : '', note: str(it.note) };
  }
  const meta = {};
  for (const [k] of META_FIELDS) if (o.meta?.[k] != null && str(o.meta[k])) meta[k] = str(o.meta[k]);
  const usysBasis = Object.prototype.hasOwnProperty.call(USYS_BASIS, o.usysBasis ?? '') ? o.usysBasis : COMM_DEFAULTS.usysBasis;
  return { cond, usysBasis, tol: tol > 0 && tol < 100 ? tol : COMM_DEFAULTS.tol, tolSpread: tolSpread > 0 && tolSpread < 100 ? tolSpread : COMM_DEFAULTS.tolSpread, riso: normalizeRiso(o.riso), meta, rows, items };
}

/**
 * Tasarımın stringleri (tüm eviriciler, kullanılan MPPT'ler). Kimlik: "E<evirici>.M<mppt>.S<sıra>" (1'den).
 * @returns {{id, inv, mppt, k, ns}[]}
 */
export function enumerateStrings(design = {}) {
  const d = normalizeDesign(design);
  const out = [];
  for (let i = 1; i <= d.config.nInv; i++) {
    d.config.mppts.forEach((m, mi) => {
      if (!(m.ns > 0 && m.np > 0)) return;
      for (let k = 1; k <= m.np; k++) out.push({ id: `E${i}.M${mi + 1}.S${k}`, inv: i, mppt: mi + 1, k, ns: m.ns });
    });
  }
  return out;
}

/** Ölçüm koşulundaki hücre sıcaklığı (STRING sıcaklık modeli: cellTemps) */
export function measurementCellTemp(mod = {}, cond = {}, opts = {}) {
  const G = numv(cond.G) ?? 1000;
  const Tmod = numv(cond.Tmod);
  if (Tmod != null) return { T: Tmod, basis: t('ölçülen modül sıcaklığı') };
  const Tamb = numv(cond.Tamb);
  if (Tamb == null) return { T: 25, basis: t('STC (ölçüm sıcaklığı girilmedi)') };
  const ct = cellTemps(mod, { TambMax: Tamb, G, TcellMin: -100 }, opts);
  if (ct.basis === 'NOCT' || ct.basis === 'NMOT') return { T: ct.Tmax, basis: t('ortam + {basis}', { basis: ct.basis }), notes: [] };
  // NOCT/NMOT yok: STRING'in tasarım kabulü (ortam + ΔT, en kötü durum) ölçüm anının ışınımıyla ölçeklenir
  const dT = numv(opts.dTcellDefault) ?? (ct.Tmax - Tamb);
  return {
    T: Tamb + dT * G / 1000, basis: `${t('ortam + {d} K', { d: f(dT) })} · G/1000`,
    notes: [t('NOCT/NMOT yok: hücre sıcaklığı ortam + {dT} K · G/1000 W/m² kabul edildi (yaklaşık) — modül sıcaklığını ölçüp girin', { dT: f(dT) })],
  };
}

/**
 * Bir stringin ölçüm koşulundaki beklenen değerleri.
 * @param {object} mod modül · @param {number} ns seri modül · @param {{G, Tamb, Tmod, n, irr}} cond
 * @returns {{T, G, basis, vocMod, voc, isc, dVocG, vocStc, iscStc, notes: string[]}}
 */
export function expectedString(mod = {}, ns = 1, cond = {}, opts = {}) {
  const notes = [];
  const G = numv(cond.G) ?? 1000;
  if (numv(cond.G) == null) notes.push(t('Işınım girilmedi: G = 1000 W/m² (STC) alındı'));
  const Tc = measurementCellTemp(mod, cond, opts);
  if (Tc.notes?.length) notes.push(...Tc.notes);
  const at = moduleAt(mod, Tc.T, opts);
  let dVocG = 0;
  const nc = numv(mod.cellsSeries);
  if (cond.irr !== false && G !== 1000) {
    if (nc > 0) dVocG = nc * (numv(cond.n) ?? 1.2) * (K_B * (Tc.T + 273.15) / Q_E) * Math.log(G / 1000);
    else notes.push(t('Modülün seri hücre sayısı yok: Voc ışınım düzeltmesi yapılmadı'));
  }
  const c = tempCoeffs(mod, opts);
  const iscMod = (numv(mod.Isc_A) ?? 0) * (G / 1000) * (1 + (c.aIsc / 100) * (Tc.T - 25));
  return {
    T: Tc.T, G, basis: Tc.basis, vocMod: at.Voc, dVocG, voc: ns * (at.Voc + dVocG), isc: iscMod,
    vocStc: ns * (numv(mod.Voc_V) ?? 0), iscStc: numv(mod.Isc_A) ?? 0, notes: [...c.notes, ...notes],
  };
}

/** Sistem gerilimine göre yalıtım sınırı: {testV, min, uMax}; tabloda boş hücre varsa ya da gerilime uyan satır yoksa null (başka satır kullanılmaz). strict satır: U < uMax (ör. "< 120 V"); diğerleri U ≤ uMax */
export function isoLimit(riso, Usys) {
  const rt = normalizeRiso(riso);
  if (rt.eksik) return null;
  const U = numv(Usys) ?? 0;
  return rt.rows.find((r) => r.uMax == null || (r.strict ? U < r.uMax - EPS : U <= r.uMax + EPS)) || null;
}

/** Yalıtım testi sistem gerilimi: basis 'max' | 'stc125' | 'tmin' (ns: seri modül, vocStc / vocTmin: modül değerleri) */
export function systemVoltage(ns, vocStc, vocTmin, basis = COMM_DEFAULTS.usysBasis) {
  const a = ns * (numv(vocStc) ?? 0) * 1.25, b = ns * (numv(vocTmin) ?? 0);
  return basis === 'stc125' ? a : basis === 'tmin' ? b : Math.max(a, b);
}

const N_BAD = N_('İdeallik çarpanı n geçersiz: Voc değerlendirilmedi');
const dev = (meas, exp) => (meas != null && exp ? ((meas - exp) / exp) * 100 : null);

/**
 * Devreye alma modeli: string satırları (beklenen + ölçülen + sapma), Kategori 1 test durumu ve bulgular.
 * @param {{design: object, comm?: object, earth?: object, elec?: object, project?: object}} o
 *   earth: src/pv/earthing.js analyzePvEarthing sonucu (K1.PE uygulanabilirliği) · elec: analyzePvElec sonucu (birleştirici kutu)
 * @returns {{ok, errors, design, comm, Usys, iso, strings, tests, findings, summary, notes}}
 */
export function commissioningModel(o = {}) {
  const design = o.design || {};
  const comm = normalizeComm(o.comm);
  const name = design.name || design.id || t('FV tasarımı');
  const chk = checkDesign(design);
  if (chk.errors?.length) return { ok: false, errors: chk.errors, design, comm, strings: [], tests: [], findings: [], summary: null, notes: [] };
  const d = chk.design;
  const mod = d.module;
  const L = chk.limits;
  const tol = comm.tol;
  const list = enumerateStrings(design);
  const notes = [];
  // sistem gerilimi: dayanak proje girdisi (usysBasis), stringlerin en büyüğü
  const Usys = Math.max(...list.map((s) => systemVoltage(s.ns, mod.Voc_V, L.vocTmin, comm.usysBasis)));
  const isoBul = isoLimit(comm.riso, Usys);
  const iso = isoBul || { uMax: null, testV: null, min: null }; // sınır belirlenemedi: hiçbir yalıtım ölçümü onaylanmaz
  if (!isoBul) notes.push(t('Yalıtım direnci sınır tablosunda boş ya da geçersiz değer var: test gerilimi ve en küçük direnç belirlenemedi, yalıtım ölçümleri değerlendirilmedi'));
  notes.push(t('Yalıtım testi sistem gerilimi: {USYS_BASIS} = {Usys} V (dayanak lisanslı metinden doğrulanmalı)', { USYS_BASIS: t(USYS_BASIS[comm.usysBasis]), Usys: f(Usys, 0) }));
  // %100 ve üstü tolerans her ölçümü onaylardı: geçersiz sayılır (normalizeComm varsayılanı alır)
  const rawTol = numv(o.comm?.tol);
  for (const [k, alan] of [['n', t('İdeallik çarpanı n')], ['tolSpread', t('Aynı MPPT Voc farkı sınırı [%]')]]) for (const m of alanDenetimi([[k === 'n' ? o.comm?.cond?.n : o.comm?.tolSpread, alan, 0, k === 'n' ? 5 : 99, { acik: true }]])) notes.push(t('{ileti} — {v} ile hesaplandı', { ileti: m, v: f(k === 'n' ? comm.cond.n : comm.tolSpread) }));
  if (rawTol == null && [null, ''].includes(o.comm?.tol)) notes.push(t('{ileti} — {v} ile hesaplandı', { ileti: alanDenetimi([['', t('Voc / Isc sapma toleransı [%]'), 0, 100]])[0], v: f(comm.tol) }));
  if (rawTol != null && !(rawTol > 0 && rawTol < 100)) notes.push(t('Tolerans %{rawTol} geçersiz: varsayılan ±%{tol} kullanıldı', { rawTol: f(rawTol), tol: f(COMM_DEFAULTS.tol) }));
  if (!comm.riso.verified) notes.push(t('Yalıtım direnci sınırları doğrulanmamış başlangıç değerleridir ({source}) — proje için doğrulayıp işaretleyin', { source: comm.riso.source }));
  // yazılmış geçersiz n beklenen Voc'yi kaydırır (n = 10 bozuk stringi "uygun" gösterirdi): düzeltmeye giriyorsa Voc kararı verilmez
  const badN = !['', null, undefined].includes(o.comm?.cond?.n) && alanDenetimi([[o.comm.cond.n, 'n', 0, 5, { acik: true }]]).length > 0;
  const findings = [];
  const strings = list.map((s, idx) => {
    const m = comm.rows[s.id] || {};
    const cond = { ...comm.cond, ...(m.G != null ? { G: m.G } : {}), ...(m.Tmod != null ? { Tmod: m.Tmod } : {}) };
    const e = expectedString(mod, s.ns, cond, d.opts);
    // ışınım girilmediyse Isc STC'ye göre değerlendirilemez (sahada G ≠ 1000) → denetlenmez
    const gKnown = cond.G != null;
    // ölçüm sıcaklığı yoksa beklenen Voc bilinmez (25 °C sayılırsa sıcak günde bozuk string de, sağlam string de yanlış karar alır)
    const tKnown = cond.Tmod != null || cond.Tamb != null;
    const vocDev = dev(m.voc, e.voc), iscDev = gKnown ? dev(m.isc, e.isc) : null;
    if (m.isc != null && !gKnown) e.notes.push(t('Işınım girilmedi: Isc değerlendirilmedi (G girin)'));
    const risoMin = m.risoP != null || m.risoN != null ? Math.min(m.risoP ?? Infinity, m.risoN ?? Infinity) : null;
    const st = { voc: null, isc: null, riso: null, pol: null };
    if (m.voc != null && !tKnown) e.notes.push(t('Ölçüm sıcaklığı girilmedi: Voc değerlendirilmedi (modül ya da ortam sıcaklığını girin)'));
    const nHata = badN && e.dVocG !== 0;
    if (nHata) e.notes.push(t(N_BAD));
    if (vocDev != null && tKnown && !nHata) st.voc = Math.abs(vocDev) <= tol + EPS;
    if (iscDev != null) st.isc = Math.abs(iscDev) <= tol + EPS;
    if (risoMin != null && isoBul) {
      // iki kutup da ölçülmüş ve test gerilimi yazılmış olmalı; eksikse "uygun" denmez (bilinen kötü değer yine uygunsuzdur)
      const low = risoMin < iso.min - EPS || (m.testV != null && m.testV < iso.testV - EPS);
      st.riso = low ? false : m.risoP != null && m.risoN != null && m.testV != null ? true : null;
      if (st.riso === null) e.notes.push(t('Yalıtım testi eksik: R+, R− ve test gerilimi birlikte girilmeden sonuç verilmez'));
    }
    if (m.pol) st.pol = m.pol === 'ok';
    const label = `${name} — ${s.id}`;
    const key = `${d.id}|${s.id}`;
    if (st.voc === false) findings.push({ code: 'FV.TEST', severity: 'warning', key: `${key}|voc`, data: { design: d.id, string: s.id },
      message: t('{label}: Voc ölçülen {voc} V, beklenen {voc2} V (T = {T} °C, G = {G} W/m²) — sapma %{vocDev} > ±%{tol}', { label, voc: f(m.voc), voc2: f(e.voc), T: f(e.T), G: f(e.G, 0), vocDev: sgn(vocDev), tol: f(tol) }) });
    if (st.isc === false) findings.push({ code: 'FV.TEST', severity: 'warning', key: `${key}|isc`, data: { design: d.id, string: s.id },
      message: t('{label}: Isc ölçülen {isc} A, beklenen {isc2} A (G = {G} W/m², T = {T} °C) — sapma %{iscDev} > ±%{tol}', { label, isc: f(m.isc, 2), isc2: f(e.isc, 2), G: f(e.G, 0), T: f(e.T), iscDev: sgn(iscDev), tol: f(tol) }) });
    if (st.riso === false) {
      const why = risoMin < iso.min - EPS ? `min(R+, R−) = ${f(risoMin, 2)} MΩ < ${f(iso.min, 2)} MΩ` : `test gerilimi ${f(m.testV, 0)} V < ${f(iso.testV, 0)} V`;
      findings.push({ code: 'FV.TEST.RISO', severity: 'error', key: `${key}|riso`, data: { design: d.id, string: s.id }, message: t('{label}: yalıtım direnci — {why} (sistem gerilimi {Usys} V)', { label, why, Usys: f(Usys, 0) }) });
    }
    if (st.pol === false) findings.push({ code: 'FV.TEST.POL', severity: 'error', key: `${key}|pol`, data: { design: d.id, string: s.id }, message: t('{label}: kutuplar ters bağlı', { label }) });
    const measured = m.voc != null || m.isc != null || risoMin != null || !!m.pol;
    const vals = Object.values(st).filter((x) => x != null);
    const result = !measured ? '' : vals.every(Boolean) ? (st.voc != null && st.isc != null && st.riso != null && st.pol != null ? N_('uygun') : N_('eksik')) : N_('uygun değil');
    return {
      no: idx + 1, ...s, label: s.id, T: e.T, G: e.G, basis: e.basis, vocMod: e.vocMod, dVocG: e.dVocG, vocStc: e.vocStc, vocExp: e.voc, iscExp: e.isc, iscStc: e.iscStc,
      vocMeas: m.voc, iscMeas: m.isc, vocDev, iscDev, pol: m.pol || '', risoP: m.risoP, risoN: m.risoN, risoMin, testV: m.testV,
      risoLimit: iso.min, testVReq: iso.testV, status: st, measured, result, note: m.note || '', nHata, expNotes: e.notes,
    };
  });
  // düzen değişince karşılığı kalmayan ölçümler sessizce düşmez
  const ids = new Set(list.map((s) => s.id)), lost = Object.entries(comm.rows).filter(([id, m]) => !ids.has(id) && (m.pol || ['voc', 'isc', 'risoP', 'risoN'].some((k) => m[k] != null))).map(([id]) => id);
  if (lost.length) findings.push({ code: 'FV.TEST', severity: 'warning', key: `${d.id}|lost`, data: { design: d.id },
    message: t('{name}: tasarımda artık bulunmayan stringlerin saha ölçümü var ({n} adet: {list}) — formlarda yer almaz, düzeni denetleyin', { name, n: lost.length, list: lost.slice(0, 8).join(', ') + (lost.length > 8 ? ' …' : '') }) });
  // aynı MPPT girişindeki stringler arası tutarlılık
  const groups = new Map();
  for (const r of strings) { const g = `E${r.inv}.M${r.mppt}`; if (!groups.has(g)) groups.set(g, []); groups.get(g).push(r); }
  for (const [g, rs] of groups) {
    const v = rs.filter((r) => r.vocMeas != null).map((r) => r.vocMeas / (r.vocExp || 1));
    if (v.length < 2) continue;
    const mean = v.reduce((a, b) => a + b, 0) / v.length, spread = ((Math.max(...v) - Math.min(...v)) / mean) * 100;
    if (spread > comm.tolSpread + EPS) findings.push({ code: 'FV.TEST.FARK', severity: 'warning', key: `${d.id}|${g}|spread`, data: { design: d.id, group: g },
      message: t('{name} — {g}: string Voc değerleri arasında fark %{spread} > %{tolSpread} (beklenene oranla; ters / eksik modül, gölge ya da bağlantı hatası olabilir)', { name, g, spread: f(spread), tolSpread: f(comm.tolSpread) }) });
  }
  // Kategori 1 test durumları
  const anyBox = o.elec?.totals?.boxes > 0 || (o.elec?.groups || []).some((g) => g.combinerUsed);
  const tests = CAT1_TESTS.map((tst) => {
    const man = comm.items[tst.id] || {};
    let applicable = true, auto = null, detail = '';
    if (tst.kind === 'box') { applicable = o.elec ? anyBox : true; if (!applicable) detail = t('Birleştirici kutu yok'); }
    if (tst.kind === 'earth' && o.earth) {
      const b = o.earth.bond || {};
      applicable = !!(b.provided || b.required);
      detail = b.provided ? t('Bağlama iletkeni var{v}', { v: b.toLps ? t(' (YKS bağlantılı)') : '' }) : b.required ? t('Bağlama gerekli ancak tasarımda yok (GESTOPRAK)') : t('Sınıf II modül, bağlama yok — uygulanmaz');
    }
    if (tst.kind === 'strings') {
      const k = tst.field;
      const done = strings.filter((r) => r.status[k] != null);
      const bad = done.filter((r) => r.status[k] === false);
      detail = `${done.length} / ${strings.length} string${bad.length ? t(', {length} uygun değil', { length: bad.length }) : ''}`;
      auto = !done.length ? '' : bad.length ? 'fail' : done.length === strings.length ? 'ok' : 'partial';
    }
    const result = man.result || (applicable ? (auto === 'partial' ? '' : auto ?? '') : 'na');
    return { ...tst, applicable, auto, detail, result, resultLabel: auto === 'partial' && !man.result ? N_('eksik') : ITEM_RESULTS[result] ?? '—', note: man.note || '', clause: COMM_REF };
  });
  const measured = strings.filter((r) => r.measured).length;
  const summary = {
    strings: strings.length, measured, ok: strings.filter((r) => r.result === 'uygun').length, fail: strings.filter((r) => r.result === 'uygun değil').length,
    Usys, iso, tol, findings: findings.length,
  };
  if (strings.some((r) => r.expNotes.length)) for (const n of new Set(strings.flatMap((r) => r.expNotes))) notes.push(n);
  notes.push(t('Ölçüm koşulu: {v}; {v2}{v3}', { v: comm.cond.Tmod != null ? t('modül {Tmod} °C', { Tmod: f(comm.cond.Tmod) }) : comm.cond.Tamb != null ? t('ortam {Tamb} °C', { Tamb: f(comm.cond.Tamb) }) : t('sıcaklık girilmedi'), v2: comm.cond.G != null ? `G = ${f(comm.cond.G, 0)} W/m²` : t('ışınım girilmedi'), v3: comm.cond.irr ? t('; Voc ışınım düzeltmesi n = {n}', { n: f(comm.cond.n, 2) }) : '' }));
  return { ok: !findings.some((x) => x.severity === 'error'), errors: [], design: d, source: design, comm, Usys, iso, strings, tests, findings, summary, notes, limits: L };
}

// ---------------------------------------------------------------- rapor kaynakları (forms/pv/*.vform)

const blankIf = (blank, v) => (blank ? '' : v ?? '');
const r2 = (v, d) => (v == null || !Number.isFinite(v) ? '' : +v.toFixed(d));

/**
 * Rapor motoru kaynakları. getData(ctx) → {model, earth?, design, blank?}; ctx.pvcomm verilirse o kullanılır.
 * blank: boş form (ölçülen değerler ve sonuçlar boş; beklenen değerler yazılır).
 */
export function reportSources(getData) {
  const data = (ctx) => (ctx?.pvcomm || getData?.(ctx) || null);
  const out = {
    fv_kunye: {
      label: t('FV devreye alma künyesi'),
      fields: [['bolum', t('Bölüm')], ['alan', tc('veri', 'Alan')], ['deger', t('Değer')]],
      rows: (ctx) => {
        const x = data(ctx); if (!x?.model?.design || x.model.errors?.length) return [];
        const { model: m, blank } = x;
        const d = m.design, c = m.comm;
        const out = [];
        const row = (bolum, alan, deger) => out.push({ bolum, alan, deger: deger ?? '' });
        for (const [k, l] of META_FIELDS) row(tOut('1. Künye'), tOut(l), blankIf(blank, c.meta[k]));
        row(tOut('2. Tasarım'), tOut('FV dizi tasarımı'), d.name || d.id);
        const raw = m.source || {};
        row(tOut('2. Tasarım'), tOut('Modül'), `${nameOut(raw.moduleLabel) || d.moduleId || '—'} — Pmax ${fOut(d.module.Pmax_W, 0)} W, Voc ${fOut(d.module.Voc_V, 2)} V, Isc ${fOut(d.module.Isc_A, 2)} A, βVoc ${fOut(tempCoeffs(d.module, d.opts).bVoc, 3)} %/K`);
        row(tOut('2. Tasarım'), tOut('Evirici'), `${nameOut(raw.inverterLabel) || d.inverterId || '—'} × ${d.config.nInv}`);
        row(tOut('2. Tasarım'), tOut('String sayısı'), String(m.strings.length));
        row(tOut('2. Tasarım'), tOut('Sistem gerilimi Voc,maks'), `${fOut(m.Usys, 0)} V`);
        row(tOut('3. Ölçüm koşulu'), tOut('Işınım G [W/m²]'), blankIf(blank, c.cond.G != null ? fOut(c.cond.G, 0) : ''));
        row(tOut('3. Ölçüm koşulu'), tOut('Ortam sıcaklığı [°C]'), blankIf(blank, c.cond.Tamb != null ? fOut(c.cond.Tamb) : ''));
        row(tOut('3. Ölçüm koşulu'), tOut('Modül sıcaklığı [°C]'), blankIf(blank, c.cond.Tmod != null ? fOut(c.cond.Tmod) : ''));
        row(tOut('4. Kabul ölçütleri'), tOut('Voc / Isc sapma toleransı'), `±${pctOut(fOut(c.tol))}`);
        row(tOut('4. Kabul ölçütleri'), tOut('Yalıtım: test gerilimi / en küçük direnç'), `${fOut(m.iso.testV, 0)} V / ${fOut(m.iso.min, 2)} MΩ${c.riso.verified ? '' : tOut(' (doğrulanmamış başlangıç değeri)')}`);
        row(tOut('4. Kabul ölçütleri'), tOut('Dayanak'), tOut(COMM_REF));
        return out;
      },
    },
    fv_test_listesi: {
      label: t('FV Kategori 1 test listesi'),
      fields: [['id', t('No')], ['title', t('Test')], ['criterion', t('Ölçüt')], ['detail', t('Kapsam / durum')], ['resultLabel', t('Sonuç')], ['note', t('Not')]],
      rows: (ctx) => {
        const x = data(ctx); if (!x?.model?.tests) return [];
        return x.model.tests.map((tst, i) => ({
          no: i + 1, id: tst.id, title: tOut(tst.title), criterion: tOut(tst.criterion),
          detail: x.blank ? (tst.applicable ? '' : tst.detail) : tst.detail,
          resultLabel: x.blank ? (tst.applicable ? '' : tOut('uygulanmaz')) : tOut(tst.resultLabel), note: x.blank ? '' : tst.note,
        }));
      },
    },
    fv_string_olcum: {
      label: t('FV string ölçüm tablosu'),
      fields: [['label', 'String'], ['mppt', 'MPPT'], ['ns', 'Ns'], ['vocExp', t('Voc beklenen')], ['vocMeas', t('Voc ölçülen')], ['vocDev', t('Voc sapma %')],
        ['iscExp', t('Isc beklenen')], ['iscMeas', t('Isc ölçülen')], ['iscDev', t('Isc sapma %')], ['polLabel', tc('polarite', 'Kutup')], ['risoP', 'R+ (MΩ)'], ['risoN', 'R− (MΩ)'], ['result', t('Sonuç')]],
      rows: (ctx) => {
        const x = data(ctx); if (!x?.model?.strings) return [];
        const b = !!x.blank;
        return x.model.strings.map((r) => ({
          no: r.no, label: r.label, inv: `E${r.inv}`, mppt: `E${r.inv}.M${r.mppt}`, ns: r.ns,
          T: r2(r.T, 1), G: r2(r.G, 0), vocStc: r2(r.vocStc, 1), vocExp: r2(r.vocExp, 1), iscExp: r2(r.iscExp, 2),
          vocMeas: b ? '' : r2(r.vocMeas, 1), iscMeas: b ? '' : r2(r.iscMeas, 2), vocDev: b ? '' : r2(r.vocDev, 1), iscDev: b ? '' : r2(r.iscDev, 1),
          polLabel: b ? '' : (r.pol ? tOut(POLARITY[r.pol]) : ''), risoP: b ? '' : r2(r.risoP, 2), risoN: b ? '' : r2(r.risoN, 2), risoLimit: r2(r.risoLimit, 2), testV: b ? '' : r2(r.testV, 0),
          result: b ? '' : (r.result ? tOut(r.result) : ''), note: b ? '' : [r.nHata && r.vocMeas != null && tOut(N_BAD), r.note].filter(Boolean).join('; '),
        }));
      },
    },
    fv_topraklama: {
      label: t('FV topraklama ve eşpotansiyel denetimi'),
      fields: [['code', t('Kod')], ['message', t('Denetim')], ['status', t('Tasarım')], ['field', t('Saha kontrolü')]],
      rows: (ctx) => {
        const x = data(ctx); const e = x?.earth; if (!e?.checks) return [];
        const lbl = (k) => (k.ok === true ? tOut('uygun') : k.ok === null ? tOut('kontrol edilemedi') : k.severity === 'error' ? tOut('UYGUN DEĞİL') : k.severity === 'warning' ? tOut('uyarı') : tOut('bilgi'));
        return e.checks.map((k, i) => ({ no: i + 1, code: k.code, message: k.message, status: lbl(k), clause: k.clause, field: '' }));
      },
    },
  };
  // rapor motoru alan listesi biçimi: [{key, label}]
  for (const s of Object.values(out)) s.fields = s.fields.map(([key, label]) => ({ key, label }));
  return out;
}
