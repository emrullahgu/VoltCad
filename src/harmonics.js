// Harmonik analizi (DOM'suz, test edilir): PCC/bara empedansı, yük spektrumlarının toplanması (aritmetik / IEC 61000-3-6
// toplama yasası), THDi / TDD / THDv, IEEE 519-2022 sınırları, kondansatör (reaktörsüz / filtreli) ile paralel rezonans
// ve Z(h), K-faktörü / FHL ve IEEE C57.110 trafo yük azaltma, 3F4T nötr akımı, IEC 60364-5-52 Ek E kablo azaltma katsayısı.
// Bağıntılar, kaynaklar (URL) ve kabuller: docs/features/harmonics.md
//
//   X1 = Un² / Sk  (Sk: baradaki kısa devre gücü; trafodan: X1 = XQ + XT, XQ = Un²/S"kQ, XT = uk·Un²/Sn), R1 = (R/X)·X1
//   Zs(h) = R1 + j·h·X1;  kondansatör kolu Zb(h) = j·(h·XL − Xc/h), XL = p·Xc, Xc = Un²/(Qc·(1−p))
//   Z(h) = Zs·Zb / (Zs + Zb);  Vh = Ih·|Z(h)|;  paralel rezonans h_r = √(Xc / (X1 + XL))  (p = 0: √(Sk/Qc))
//   THDi = √ΣIh² / I1;  TDD = √ΣIh² / IL;  THDv = √ΣVh² / U1  (h = 2…50)
//   FHL = Σ(Ih/I1)²h² / Σ(Ih/I1)²  (h = 1…50);  Imax(pu) = √(PLL-R(pu) / (1 + FHL·PEC-R(pu)))
import { harmFindings, reportFinding } from './rules/calcfind.js';
import { t, tOut, N_, numLocale, getOutLang } from './i18n.js';
import { pctOut } from './i18nout.js';
import { alanDenetimi } from './karar.js';
import { csvRow, csvDec } from './csvout.js';

// analyze() iletileri (errors / warnings, yük ve kablo devresi adları) hem diyalogda hem PDF raporunda gösterilir:
// N_ ile işaretlenir, tl() o anki dilde çevirir — varsayılan arayüz dili (t, sayılar fmtUI); harmonicsReport
// inOutLang(() => analyze(st)) ile belge çıktı dilinde (tOut, sayılar fmtTR) üretir.
let T = t;
const tl = (msg, params) => T(msg, params);
const nfl = (v, d) => (T === tOut ? fmtTR(v, d) : fmtUI(v, d));
/** fn'i çıktı dilinde (tOut) çalıştır: içinde üretilen hesap iletileri belgeye yazılacak dilde olur */
export function inOutLang(fn) {
  const prev = T;
  T = tOut;
  try { return fn(); } finally { T = prev; }
}

export const H_MAX = 50;
const SQ3 = Math.sqrt(3);

/** Sayı okuma: '' / null → NaN, ondalık virgül kabul edilir */
export function num(v) {
  if (v === '' || v == null) return NaN;
  const x = typeof v === 'number' ? v : +String(v).trim().replace(',', '.');
  return Number.isFinite(x) ? x : NaN;
}

// ---------------- Karmaşık sayı ----------------
const C = (re, im) => ({ re, im });
const cadd = (a, b) => C(a.re + b.re, a.im + b.im);
const cmul = (a, b) => C(a.re * b.re - a.im * b.im, a.re * b.im + a.im * b.re);
const cdiv = (a, b) => { const d = b.re * b.re + b.im * b.im; return C((a.re * b.re + a.im * b.im) / d, (a.im * b.re - a.re * b.im) / d); };
const cabs = (a) => Math.hypot(a.re, a.im);

// ---------------- IEEE 519-2022 ----------------
/** Tablo 1 — gerilim bozulma sınırları (PCC), yalnız ≤ 69 kV satırları; bireysel: h ≤ 50 */
export const IEEE519_VOLTAGE = [
  { maxV: 1000, ind: 5.0, thd: 8.0, label: 'V ≤ 1,0 kV' },
  { maxV: 69000, ind: 3.0, thd: 5.0, label: '1 kV < V ≤ 69 kV' },
];
export function ieee519Voltage(UnV) {
  const U = num(UnV);
  if (!(U > 0)) return null;
  return IEEE519_VOLTAGE.find((r) => U <= r.maxV) || null;
}

/** Gerilim sınıfı etiketi: "1,0" istenen dilin sayı biçiminde (varsayılan arayüz dili) */
export const voltLabel = (row, code = undefined) => row.label.replace('1,0', (1).toLocaleString(numLocale(code), { minimumFractionDigits: 1 }));

/** Tablo 2 — akım bozulma sınırları, 120 V – 69 kV (% IL). Harmonik aralıkları: 2≤h<11, 11≤h<17, 17≤h<23, 23≤h<35, 35≤h≤50 */
export const IEEE519_BANDS = [[2, 11], [11, 17], [17, 23], [23, 35], [35, 51]];
export const IEEE519_CURRENT = [
  { label: '< 20', lim: [4.0, 2.0, 1.5, 0.6, 0.3], tdd: 5.0 },
  { label: '20 – 50', lim: [7.0, 3.5, 2.5, 1.0, 0.5], tdd: 8.0 },
  { label: '50 – 100', lim: [10.0, 4.5, 4.0, 1.5, 0.7], tdd: 12.0 },
  { label: '100 – 1000', lim: [12.0, 5.5, 5.0, 2.0, 1.0], tdd: 15.0 },
  { label: '> 1000', lim: [15.0, 7.0, 6.0, 2.5, 1.4], tdd: 20.0 },
];
/** Isc/IL sınıfı. Sınır değerleri (kabul): 20 ≤ r < 50, 50 ≤ r < 100, 100 ≤ r ≤ 1000, r > 1000 */
export function ieee519Class(ratio) {
  const r = num(ratio);
  if (!(r > 0)) return null;
  const i = r < 20 ? 0 : r < 50 ? 1 : r < 100 ? 2 : r <= 1000 ? 3 : 4;
  return { index: i, ...IEEE519_CURRENT[i] };
}
/** Bireysel harmonik akım sınırı (% IL). 2022 dipnot a: h ≤ 6 çift harmonikler tablo değerinin %50'si; h > 6 çiftler tablo değeri */
export function ieee519CurrentLimit(cls, h) {
  if (!cls || !(h >= 2 && h <= H_MAX)) return null;
  const b = IEEE519_BANDS.findIndex(([lo, hi]) => h >= lo && h < hi);
  if (b < 0) return null;
  const base = cls.lim[b];
  return h % 2 === 0 && h <= 6 ? base / 2 : base;
}

// ---------------- IEC 61000-3-6 toplama yasası ----------------
/** Toplama üssü α (IEC TR 61000-3-6 Tablo 3, gösterge değerler): h < 5 → 1; 5 ≤ h ≤ 10 → 1,4; h > 10 → 2 */
export const iecAlpha = (h) => (h < 5 ? 1 : h <= 10 ? 1.4 : 2);

// ---------------- Spektrum ----------------
/** İdeal p darbeli konvertör (TEORİ): h = k·p ± 1, Ih/I1 = 1/h (%) — gerçek spektrum üretici / ölçüm verisidir */
export function idealSpectrum(p, hmax = H_MAX) {
  const out = {};
  for (let k = 1; k * p - 1 <= hmax; k++) for (const h of [k * p - 1, k * p + 1]) if (h >= 2 && h <= hmax) out[h] = 100 / h;
  return out;
}
export const SPECTRUM_KINDS = [
  ['table', t('Tablo (üretici / ölçüm verisi)')],
  ['6p', t('İdeal 6 darbeli konvertör (teori: h = 6k ± 1, Ih/I1 = 1/h)')],
  ['12p', t('İdeal 12 darbeli konvertör (teori: h = 12k ± 1, Ih/I1 = 1/h)')],
];

/** Yükün spektrumu {h: Ih/I1 %} (h = 2…50, yalnız > 0 değerler) */
export function loadSpectrum(L) {
  if (L?.spec === '6p') return idealSpectrum(6);
  if (L?.spec === '12p') return idealSpectrum(12);
  const out = {};
  for (let h = 2; h <= H_MAX; h++) { const v = num(L?.pct?.[h]); if (v > 0) out[h] = v; }
  return out;
}

/** Yükün temel bileşen akımı (A): I1 doğrudan ya da I1 = P / (√3·Un·cosφ1) */
export function loadFundamental(L, Un) {
  if (L?.mode === 'P') {
    const P = num(L.P), c = num(L.cos);
    const cos = c > 0 && c <= 1 ? c : 1;
    return P > 0 && Un > 0 ? (P * 1000) / (SQ3 * Un * cos) : NaN;
  }
  const I = num(L?.I1);
  return I > 0 ? I : NaN;
}

/** Boş alan "girilmedi" demektir; dolu ama okunamayan ya da aralık dışı değer sessizce varsayılana çevrilmez */
const blank = (v) => v == null || (typeof v === 'string' && v.trim() === '');
const badField = (v, ok) => { if (blank(v)) return false; const x = num(v); return !(Number.isFinite(x) && ok(x)); };
const nonNeg = (x) => x >= 0, positive = (x) => x > 0;
/** İsteğe bağlı ağ / trafo alanlarının girdi hataları (ileti dizisi) */
export function fieldErrors(st) {
  const out = [];
  const chk = (key, field) => { if (badField(st?.[key], nonNeg)) out.push(tl(N_('{field}: okunamayan ya da negatif değer ("{v}")'), { field, v: String(st[key]) })); };
  if (st?.src !== 'sk') chk('SkQ', 'S"kQ [MVA]');
  chk('RX', 'R/X'); chk('Qc', 'Qc [kvar]'); chk('p', 'p [%]'); chk('PECR', 'PEC-R');
  // A yerine mA / kvar yerine var: olanaksız büyük IL TDD'yi, Qc THDv'yi sıfıra indirip uygun gösterirdi
  for (const [key, field] of [['IL', 'IL [A]'], ['Qc', 'Qc [kvar]'], ...(st?.src !== 'sk' ? [['Sn', 'Sn [kVA]']] : [])]) if (num(st?.[key]) > 1e6) out.push(...alanDenetimi([[st[key], field, 0, 1e6]], T));
  // sıfırın anlamı olmayan alanlar: 0 da sessizce 50 Hz / I1 / 1 + PEC-R sayılmaz
  for (const [key, field] of [['IL', 'IL [A]'], ['f', 'f [Hz]'], ['PLLR', 'PLL-R']]) if (badField(st?.[key], positive) || (key === 'f' && st?.f === '')) out.push(tl(N_('{field}: 0\'dan büyük bir sayı olmalı (girilen "{v}")'), { field, v: String(st[key]) }));
  return out;
}

/**
 * Yüklerin harmonik akımlarını toplar.
 * Temel bileşen: fazör toplamı Σ n·I1·(cosφ − j·sinφ) (cosφ girilmezse 1 → aritmetik toplam).
 * Harmonikler: 'arith' → Σ n·Ih (faz açıları aynı: en kötü durum); 'iec' → (Σ n·Ih^α)^(1/α).
 */
export function aggregate(loads, Un, law = 'arith') {
  const errors = [], parts = [], names = [];
  let re = 0, im = 0;
  (loads || []).forEach((L, i) => {
    const name = String(L?.name || tl(N_('Yük {n}'), { n: i + 1 }));
    names.push(name);
    const I1 = loadFundamental(L, Un);
    if (!(I1 > 0)) { errors.push(tl(N_('{name}: {field} > 0 girilmeli'), { name, field: L?.mode === 'P' ? 'P [kW]' : 'I1 [A]' })); return; }
    if (badField(L.cos, (x) => x > 0 && x <= 1)) { errors.push(tl(N_('{name}: cos φ 0 ile 1 arasında olmalı (girilen "{v}")'), { name, v: String(L.cos) })); return; }
    if (badField(L.n, (x) => Math.round(x) >= 1)) { errors.push(tl(N_('{name}: adet en az 1 olmalı (girilen "{v}")'), { name, v: String(L.n) })); return; }
    if (L.spec !== '6p' && L.spec !== '12p') {
      const bad = Object.entries(L.pct || {}).filter(([h, v]) => +h >= 2 && +h <= H_MAX && badField(v, nonNeg)).map(([h]) => h);
      if (bad.length) { errors.push(tl(N_('{name}: h = {list} için okunamayan ya da negatif Ih/I1 değeri'), { name, list: bad.join(', ') })); return; }
      // boş tablo "harmonik yok" demek değildir; doğrusal yük açıkça yazılan 0 ile bildirilir
      if (!Object.entries(L.pct || {}).some(([h, v]) => +h >= 2 && +h <= H_MAX && !blank(v))) { errors.push(tl(N_('{name}: spektrum tablosu boş. Ih/I1 değerlerini girin; yük harmonik üretmiyorsa h = 3 için 0 yazın.'), { name })); return; }
    }
    const nn = Math.round(num(L.n));
    const n = nn >= 1 ? nn : 1;
    const c = num(L.cos), cos = c > 0 && c <= 1 ? c : 1;
    re += n * I1 * cos; im -= n * I1 * Math.sqrt(1 - cos * cos);
    parts.push({ i, name, n, I1, cos, spec: loadSpectrum(L), kind: L?.spec || 'table' });
  });
  const Ih = new Array(H_MAX + 1).fill(0);
  for (let h = 2; h <= H_MAX; h++) {
    if (law === 'iec') {
      const a = iecAlpha(h);
      let s = 0;
      for (const p of parts) { const v = p.spec[h]; if (v > 0) s += p.n * (p.I1 * v / 100) ** a; }
      Ih[h] = s > 0 ? s ** (1 / a) : 0;
    } else {
      for (const p of parts) { const v = p.spec[h]; if (v > 0) Ih[h] += p.n * p.I1 * v / 100; }
    }
  }
  return { I1: Math.hypot(re, im), Ih, parts, names, errors };
}

// ---------------- Şebeke empedansı ----------------
/**
 * Bara kısa devre reaktansı (temel frekans, Ω/faz). Harmonik çalışması: c ve KT düzeltmeleri uygulanmaz (IEC 60909 kısa devre
 * akımı hesabından farklı olarak); Sk reaktif kabul edilir: X1 = Un²/Sk, R1 = (R/X)·X1.
 */
export function sourceImpedance(st) {
  const Un = num(st?.Un);
  if (!(Un > 0)) return { error: tl(N_('Bara gerilimi Un > 0 [V] girilmeli')) };
  let X1, parts;
  if (st.src === 'sk') {
    const Sk = num(st.Sk);
    if (!(Sk > 0)) return { error: tl(N_('Bara kısa devre gücü Sk > 0 [MVA] girilmeli')) };
    X1 = (Un * Un) / (Sk * 1e6);
    parts = { mode: 'sk' };
  } else {
    const Sn = num(st.Sn), uk = num(st.uk), SkQ = num(st.SkQ);
    if (!(Sn > 0) || !(uk > 0)) return { error: tl(N_('Trafo Sn [kVA] ve uk [%] > 0 girilmeli')) };
    const XT = ((uk / 100) * Un * Un) / (Sn * 1e3);
    const XQ = SkQ > 0 ? (Un * Un) / (SkQ * 1e6) : 0;
    X1 = XT + XQ;
    parts = { mode: 'trafo', XT, XQ, Sn, uk, SkQ: SkQ > 0 ? SkQ : null, IR: (Sn * 1e3) / (SQ3 * Un) };
  }
  const rx = num(st.RX);
  const RX = rx >= 0 ? rx : 0;
  const Sk = (Un * Un) / X1 / 1e6;
  return { Un, X1, R1: RX * X1, RX, Sk, Isc: (Sk * 1e6) / (SQ3 * Un), ...parts };
}

/**
 * Kondansatör bataryası (devredeki kademeler). Qc: Un'de temel frekansta verilen reaktif güç [kvar] (filtreli kademede
 * reaktörlü kolun verdiği güç). p: reaktör oranı XL/XC [%] (0: reaktörsüz).
 */
export function capacitorBank(st, Un) {
  const Qc = num(st?.Qc);
  if (!(Qc > 0)) return null;
  const pv = num(st.p), p = pv > 0 ? pv / 100 : 0;
  if (p >= 1) return { error: tl(N_('Reaktör oranı p < %100 olmalı')) };
  const X1c = (Un * Un) / (Qc * 1e3); // kolun temel frekanstaki net kapasitif reaktansı
  const Xc = X1c / (1 - p);
  return { Qc, p, Xc, XL: p * Xc, X1c, hs: p > 0 ? 1 / Math.sqrt(p) : null };
}

/** Bara empedansı h mertebesinde: {Z: |Z(h)|, Zs: |Zs(h)|} (Ω); tam rezonansta (R = 0) Z = ∞ */
export function netZ(h, net) {
  const Zs = C(net.R1 || 0, h * net.X1);
  const zs = cabs(Zs);
  if (!net.cap) return { Z: zs, Zs: zs };
  const Zb = C(0, h * net.cap.XL - net.cap.Xc / h);
  const den = cadd(Zs, Zb);
  if (cabs(den) <= 1e-9 * (zs + cabs(Zb))) return { Z: Infinity, Zs: zs };
  return { Z: cabs(cdiv(cmul(Zs, Zb), den)), Zs: zs };
}

/** Paralel rezonans mertebesi h_r = √(Xc / (X1 + XL)) (R ihmal); kondansatör yoksa null */
export function resonanceOrder(net) {
  return net?.cap ? Math.sqrt(net.cap.Xc / (net.X1 + net.cap.XL)) : null;
}

// ---------------- Trafo ----------------
/** FHL = Σ(Ih/I1)²h² / Σ(Ih/I1)² (h = 1…50); rel: {h: Ih/I1} (h = 1 dahil edilmezse 1 alınır) */
export function harmonicLossFactor(rel) {
  let s = 0, sh = 0;
  const r1 = rel[1] ?? 1;
  s += r1 * r1; sh += r1 * r1;
  for (const [hs, v] of Object.entries(rel)) {
    const h = +hs;
    if (h < 2 || !(v > 0)) continue;
    s += v * v; sh += v * v * h * h;
  }
  return { FHL: sh / s, sumSq: s, sumH2: sh };
}
/** IEEE C57.110: Imax(pu) = √(PLL-R(pu) / (1 + FHL·PEC-R(pu))) */
export function maxCurrentPu(FHL, PECR, PLLR) {
  if (!(FHL > 0) || !(PECR >= 0) || !(PLLR > 0)) return NaN;
  return Math.sqrt(PLLR / (1 + FHL * PECR));
}

// ---------------- Nötr ve kablo (IEC 60364-5-52 Ek E) ----------------
/** Dengeli 3F4T: 3'ün katı harmoniklerde IN,h = 3·Ih, diğerleri nötrde sıfırlanır */
export function neutralCurrent(Ih) {
  let s = 0, s3 = 0;
  for (let h = 3; h <= H_MAX; h += 3) { const v = Ih[h] || 0; s += (3 * v) ** 2; s3 += v * v; }
  return { IN: Math.sqrt(s), I3n: Math.sqrt(s3) };
}

/** IEC 60364-5-52:2009/AMD1:2024 Tablo E.52.1: [THDi3n %, k (nötr = faz kesiti), k (nötr = faz kesitinin yarısı; null: NA)] */
export const ANNEX_E_2024 = [
  [5, 0.99, 0.99], [10, 0.98, 0.97], [15, 0.96, 0.93], [20, 0.93, null], [25, 0.89, null],
  [30, 0.86, null], [35, 0.82, null], [40, 0.78, null], [45, 0.74, null], [50, 0.71, null],
];
/**
 * Güncel Ek E: IL ≤ Iz = k·IzB (E.52.1), IL: şebeke frekanslı yük akımı (I1), THDi3n = √ΣI3n² / I1.
 * Tablo ara değerlerinde bir üst satır kullanılır (güvenli taraf kabulü); THDi3n > %50 tablo dışı.
 */
export function annexE2024(I1, I3n) {
  const x = I1 > 0 ? (I3n / I1) * 100 : NaN;
  if (!(x >= 0)) return null;
  if (x <= 1e-9) return { x: 0, row: 0, kEq: 1, kHalf: 1, IzEq: I1, IzHalf: I1 };
  const row = ANNEX_E_2024.find(([t]) => x <= t + 1e-9);
  if (!row) return { x, row: null, kEq: null, kHalf: null, IzEq: null, IzHalf: null, outOfTable: true };
  const [t, kEq, kHalf] = row;
  return { x, row: t, kEq, kHalf, IzEq: I1 / kEq, IzHalf: kHalf ? I1 / kHalf : null };
}
/**
 * AMD1:2024 öncesi Ek E (IEC 60364-5-52:2009; 2001 baskısında Ek D) — faz akımındaki 3. harmonik içeriği h3 = I3n / Ifaz:
 * 0–15 % faz akımı, k = 1 · 15–33 % faz akımı, k = 0,86 · 33–45 % nötr akımı, k = 0,86 · > 45 % nötr akımı, k = 1. IN = 3·I3n.
 */
export function annexE2009(Iphase, I3n) {
  if (!(Iphase > 0)) return null;
  const h3 = (I3n / Iphase) * 100, IN = 3 * I3n;
  const [basis, k] = h3 <= 15 + 1e-9 ? ['phase', 1] : h3 <= 33 + 1e-9 ? ['phase', 0.86] : h3 <= 45 + 1e-9 ? ['neutral', 0.86] : ['neutral', 1];
  const base = basis === 'phase' ? Iphase : IN;
  return { h3, IN, basis, k, Isize: base / k };
}

// ---------------- Ana hesap ----------------
export const DEFAULTS = {
  Un: 400, f: 50, src: 'trafo', Sk: '', Sn: 1000, uk: 6, SkQ: '', RX: '',
  Qc: '', p: '', IL: '', sum: 'arith', PECR: '', PLLR: '', cableOf: 'total', report: false,
  loads: [{ name: tl(N_('Yük {n}'), { n: 1 }), n: 1, mode: 'I', I1: 500, P: '', cos: 1, spec: '6p', pct: {} }],
};

/** Pencerenin açılışta koyduğu örnek yük değişmemiş ve rapora eklenmemiş: kullanıcı girdisi değildir (src/rules/calc.js ile aynı ölçüt) */
export const isSampleState = (st) => !!st && !st.report && JSON.stringify(st.loads) === JSON.stringify(DEFAULTS.loads);

/** Varsayılanları tamamlar (aynı nesne korunur) */
export function normalizeState(st) {
  for (const [k, v] of Object.entries(DEFAULTS)) if (!(k in st)) st[k] = structuredClone(v);
  st.loads = Array.isArray(st.loads) ? (st.loads.every((L) => L && typeof L === 'object') ? st.loads : st.loads.filter((L) => L && typeof L === 'object')) : [];
  for (const L of st.loads) { L.pct = L.pct && typeof L.pct === 'object' ? L.pct : {}; if (!L.spec) L.spec = 'table'; if (!L.mode) L.mode = 'I'; }
  return st;
}

const MISS = { IL: N_('IL (en büyük talep akımı) girilmedi'), SkQ: N_('şebeke kısa devre gücü S"kQ girilmedi') };
/** IEEE 519 yargısının neden verilemediği (T: arayüzde t, belgede tOut) */
export const ieeeMissing = (ie, T = t) => (ie?.missing || []).map((k) => T(MISS[k])).join('; ');

/** Tam analiz */
export function analyze(st) {
  const errors = [], warnings = [];
  const net = sourceImpedance(st || {});
  if (net.error) errors.push(net.error);
  const Un = num(st?.Un);
  const fv = num(st?.f), f = fv > 0 ? fv : 50;
  const cap = net.error ? null : capacitorBank(st, Un);
  if (cap?.error) errors.push(cap.error);
  errors.push(...fieldErrors(st));
  const loads = st?.loads || [];
  if (!loads.length) errors.push(tl(N_('En az bir yük girilmeli')));
  const law = st?.sum === 'iec' ? 'iec' : 'arith';
  const agg = aggregate(loads, Un > 0 ? Un : 400, law);
  errors.push(...agg.errors);
  if (errors.length) return { ok: false, errors, warnings };
  net.cap = cap;
  const I1 = agg.I1;
  const ILin = num(st.IL);
  const ILassumed = !(ILin > 0);
  const IL = ILassumed ? I1 : ILin;
  if (ILassumed) warnings.push(tl(N_('IL (en büyük talep akımı) girilmedi: IL = I1 = {i1} A alındı (proje kabulü) — TDD ve Isc/IL sınıfı buna göre'), { i1: nfl(I1, 1) }));
  // şebeke gücü yoksa Isc üst sınırdır: Isc/IL sınıfı gevşer, gerilim bozulması küçük görünür
  const gridOpen = net.mode === 'trafo' && !net.SkQ;
  if (gridOpen) warnings.push(tl(N_('Şebeke kısa devre gücü S"kQ girilmedi: şebeke sonsuz güçlü alındı. Gerçek Isc/IL sınırı daha düşük, gerilim bozulması daha büyük olabilir')));
  // eksik girdi olumlu yargı vermez; IL yokken akım sınırının aşıldığı da kesin değildir (IL, I1'den büyük olabilir)
  const judgeI = (ok) => (ILassumed || (ok && gridOpen) ? null : ok), judgeV = (ok) => (ok && gridOpen ? null : ok);
  const ratio = net.Isc / IL;
  const inRange = Un >= 120 && Un <= 69000;
  const cls = inRange ? ieee519Class(ratio) : null;
  const vlim = ieee519Voltage(Un);
  if (!inRange) warnings.push(tl(N_('IEEE 519 Tablo 2 akım sınırları 120 V – 69 kV için verilmiştir; bu gerilimde akım sınırı kontrolü yapılmadı')));
  if (!vlim) warnings.push(tl(N_('Un > 69 kV: IEEE 519 gerilim sınırları bu araçta kodlanmamıştır')));
  const Uph = Un / SQ3;
  const rows = [];
  let sI = 0, sV = 0, anyInf = false;
  for (let h = 2; h <= H_MAX; h++) {
    const I = agg.Ih[h];
    const z = netZ(h, net);
    const V = I > 0 ? I * z.Z : 0;
    if (!Number.isFinite(V)) anyInf = true;
    const pctV = (V / Uph) * 100;
    const lim = cls ? ieee519CurrentLimit(cls, h) : null;
    const pctIL = (I / IL) * 100;
    rows.push({ h, I, pctI1: (I / I1) * 100, pctIL, lim, okI: lim == null || pctIL <= lim + 1e-9 ? true : ILassumed ? null : false, Z: z.Z, Zs: z.Zs, amp: z.Z / z.Zs, V, pctV,
      vlim: vlim?.ind ?? null, okV: !vlim || pctV <= vlim.ind + 1e-9 });
    sI += I * I; sV += pctV * pctV;
  }
  const Ihrms = Math.sqrt(sI);
  const Irms = Math.sqrt(I1 * I1 + sI);
  const THDi = (Ihrms / I1) * 100, TDD = (Ihrms / IL) * 100, THDv = Math.sqrt(sV);
  if (anyInf) warnings.push(tl(N_('R/X = 0 ve rezonans tam bir harmonik mertebesinde: |Z| sonsuz — gerçekçi sönüm için R/X girin')));
  // rezonans
  const hr = resonanceOrder(net);
  const res = hr ? {
    hr, fr: hr * f, hrSimple: cap.p ? null : Math.sqrt((net.Sk * 1000) / cap.Qc), hs: cap.hs, fs: cap.hs ? cap.hs * f : null,
    near: rows.filter((r) => r.I > 0 && Math.abs(hr - r.h) <= 0.1 * r.h).map((r) => r.h),
    Zpeak: netZ(hr, net).Z,
  } : null;
  if (res?.near.length) warnings.push(tl(N_('Paralel rezonans h_r = {hr}: akım bulunan {list}. harmoniğe ±%10 yakın (kabul) — rezonans riski'), { hr: nfl(hr, 2), list: res.near.join(', ') }));
  if (cap?.p && res && Number.isFinite(res.hs)) {
    const below = rows.filter((r) => r.I > 0 && r.h < res.hs).map((r) => r.h);
    if (below.length) warnings.push(tl(N_('Filtreli kademe seri rezonansı h_s = {hs}: altında kalan {list}. harmonik(ler)de kol endüktif değildir — filtre seçimini üreticiyle doğrulayın'), { hs: nfl(res.hs, 2), list: below.join(', ') }));
  }
  // trafo
  const rel = { 1: 1 };
  for (const r of rows) if (r.I > 0) rel[r.h] = r.I / I1;
  const hl = harmonicLossFactor(rel);
  const tr = { FHL: hl.FHL, K: hl.FHL, sumSq: hl.sumSq, sumH2: hl.sumH2 };
  if (net.mode === 'trafo') {
    tr.IR = net.IR; tr.loadPu = Irms / net.IR;
    let k = (I1 / net.IR) ** 2;
    for (const r of rows) if (r.I > 0) k += (r.I / net.IR) ** 2 * r.h * r.h;
    tr.KIR = k;
  }
  const PECR = num(st.PECR);
  if (PECR >= 0) {
    const pl = num(st.PLLR);
    tr.PECR = PECR; tr.PLLRassumed = !(pl > 0); tr.PLLR = pl > 0 ? pl : 1 + PECR;
    tr.Imax = maxCurrentPu(hl.FHL, PECR, tr.PLLR);
    if (net.mode === 'trafo') { tr.Smax = tr.Imax * net.Sn; tr.ok = tr.loadPu <= tr.Imax + 1e-9; }
  }
  // nötr
  const nt = neutralCurrent(agg.Ih);
  const neutral = { ...nt, ratio: nt.IN / Irms };
  // kablo devresi
  let cab = null;
  const sel = st.cableOf === 'total' || st.cableOf == null ? 'total' : +st.cableOf;
  const cAgg = sel === 'total' ? agg : Number.isInteger(sel) && loads[sel] ? aggregate([loads[sel]], Un, law) : null;
  if (cAgg && !cAgg.errors.length) {
    const cn = neutralCurrent(cAgg.Ih);
    let s = 0;
    for (let h = 2; h <= H_MAX; h++) s += cAgg.Ih[h] ** 2;
    const cI1 = cAgg.I1, cIrms = Math.sqrt(cI1 * cI1 + s);
    cab = { of: sel, name: sel === 'total' ? tl(N_('Toplam (bara)')) : String(loads[sel].name || tl(N_('Yük {n}'), { n: sel + 1 })), I1: cI1, Irms: cIrms, IN: cn.IN, I3n: cn.I3n,
      e2024: annexE2024(cI1, cn.I3n), e2009: annexE2009(cIrms, cn.I3n) };
  }
  return {
    ok: true, errors, warnings, net, cap, law, f, Un, Uph, I1, IL, ILassumed, Irms, Ihrms, rows, THDi, TDD, THDv, parts: agg.parts,
    ieee: { ratio, cls, vlim, inRange, missing: [ILassumed && 'IL', gridOpen && 'SkQ'].filter(Boolean),
      tddOk: cls ? judgeI(TDD <= cls.tdd + 1e-9) : null, thdvOk: vlim ? judgeV(THDv <= vlim.thd + 1e-9) : null,
      indIok: judgeI(rows.every((r) => r.okI)), indVok: judgeV(rows.every((r) => r.okV)),
      badI: rows.filter((r) => r.okI === false).map((r) => r.h), badV: rows.filter((r) => !r.okV).map((r) => r.h) },
    res, tr, neutral, cab,
  };
}

// ---------------- Dış arayüz: THDi ve türetilen katsayılar (sonraki modüller için) ----------------
// Kablo boyutlandırma (N kesiti), kayıp hesabı ve VFD yük tipi bu fonksiyonları kullanır; ext-api getHarmonics() kaydı da
// aynı profil biçimini döndürür. Tüm yüzdeler % cinsindendir (THDi = 30 → %30).

/** Spektrumun (Ih/I1 %, h = 2…50) THDi'si [%]: √Σ(Ih/I1)² · 100 */
export function spectrumThdi(spec) {
  let s = 0;
  for (const [hs, v] of Object.entries(spec || {})) { const h = +hs, x = num(v); if (h >= 2 && h <= H_MAX && x > 0) s += (x / 100) ** 2; }
  return Math.sqrt(s) * 100;
}
/** 3'ün katı harmoniklerin I1'e oranı THDi3n [%] = √Σ(I3k/I1)² · 100 (IEC 60364-5-52 Ek E girdisi) */
export function spectrumThdi3n(spec) {
  let s = 0;
  for (const [hs, v] of Object.entries(spec || {})) { const h = +hs, x = num(v); if (h >= 3 && h <= H_MAX && h % 3 === 0 && x > 0) s += (x / 100) ** 2; }
  return Math.sqrt(s) * 100;
}
/** Irms / I1 = √(1 + THDi²) */
export const rmsFactor = (thdiPct) => Math.sqrt(1 + (Math.max(0, num(thdiPct) || 0) / 100) ** 2);
/**
 * Faz iletkeni I²R kayıp çarpanı (temel bileşen kaybına göre): ΣIh²·R / I1²·R = 1 + THDi² — R frekansla sabit kabul edilir
 * (deri ve yakınlık etkisi ihmal; büyük kesitlerde gerçek kayıp daha yüksektir).
 */
export const conductorLossFactor = (thdiPct) => rmsFactor(thdiPct) ** 2;
/** Dengeli 3F4T nötr akımının I1'e oranı: IN/I1 = 3 · THDi3n (yalnız 3'ün katları nötrde toplanır) */
export const neutralRatio = (thdi3nPct) => 3 * Math.max(0, num(thdi3nPct) || 0) / 100;

/**
 * Tek yük / devre profili. spec: {h: Ih/I1 %}; I1 [A] isteğe bağlı (verilirse akımlar da hesaplanır).
 * @returns {{THDi:number, THDi3n:number, rmsFactor:number, lossFactor:number, neutralRatio:number, K:number,
 *   I1?:number, Irms?:number, IN?:number, annexE?:object|null}}
 */
export function harmonicProfile(spec, I1 = NaN) {
  const THDi = spectrumThdi(spec), THDi3n = spectrumThdi3n(spec);
  const rel = { 1: 1 };
  for (const [hs, v] of Object.entries(spec || {})) { const h = +hs, x = num(v); if (h >= 2 && h <= H_MAX && x > 0) rel[h] = x / 100; }
  const out = { THDi, THDi3n, rmsFactor: rmsFactor(THDi), lossFactor: conductorLossFactor(THDi), neutralRatio: neutralRatio(THDi3n), K: harmonicLossFactor(rel).FHL };
  const i1 = num(I1);
  if (i1 > 0) {
    out.I1 = i1; out.Irms = i1 * out.rmsFactor; out.IN = i1 * out.neutralRatio;
    out.annexE = annexE2024(i1, (i1 * THDi3n) / 100);
  }
  return out;
}

/**
 * Proje harmonik durumundan (extData('harmonics')) profiller: bara toplamı ve her yük. Eksik bir satır ya da ağ verisi yalnız
 * bara toplamını düşürür: geçerli satırların profili yine verilir, eksik satır {key, label, THDi: null, incomplete: true} olur.
 * Biçim: [{key: 'bus' | 'load:<i>', label, I1, Irms, THDi, THDi3n, TDD?, IN, K, lossFactor, spectrum}]
 */
export function projectHarmonicProfiles(st) {
  if (!st || typeof st !== 'object') return [];
  const s = normalizeState(structuredClone(st));
  const r = analyze(s);
  if (!r.ok) {
    const Un = num(s.Un), agg = aggregate(s.loads, Un > 0 ? Un : NaN);
    return agg.names.map((label, i) => { const p = agg.parts.find((x) => x.i === i); return p ? loadProfile(p) : { key: `load:${i}`, label, THDi: null, THDi3n: null, incomplete: true }; });
  }
  const busSpec = {};
  for (const x of r.rows) if (x.I > 0) busSpec[x.h] = x.pctI1;
  const bus = harmonicProfile(busSpec, r.I1);
  const out = [{ key: 'bus', label: t('Bara (PCC) toplamı'), I1: r.I1, Irms: r.Irms, THDi: r.THDi, THDi3n: bus.THDi3n, TDD: r.TDD, IN: r.neutral.IN,
    K: r.tr.FHL, lossFactor: bus.lossFactor, spectrum: busSpec }];
  return [...out, ...r.parts.map(loadProfile)];
}
function loadProfile(p) {
  const pr = harmonicProfile(p.spec, p.n * p.I1);
  return { key: `load:${p.i}`, label: p.name, I1: pr.I1, Irms: pr.Irms, THDi: pr.THDi, THDi3n: pr.THDi3n, IN: pr.IN, K: pr.K, lossFactor: pr.lossFactor, spectrum: { ...p.spec } };
}

// ---------------- CSV ----------------
/**
 * Spektrum CSV'si: ilk sütun h (2…50), sonraki her sütun bir yükün Ih/I1 [%] değerleri. İsteğe bağlı başlık satırı
 * (yük adları) ve "I1" satırı (temel akım, A). h = 1 satırı (%100) yok sayılır. Ayırıcı ; , veya sekme; ; ve sekmede ondalık virgül.
 */
export function parseSpectrumCsv(text) {
  const lines = String(text || '').replace(/^﻿/, '').split(/\r\n|\r|\n/).map((s) => s.trim()).filter((s) => s && !s.startsWith('#'));
  if (!lines.length) throw new Error(t('CSV boş'));
  const sep = lines.some((l) => l.includes(';')) ? ';' : lines.some((l) => l.includes('\t')) ? '\t' : ',';
  const cell = (s) => { let v = String(s).trim().replace(/^"(.*)"$/, '$1').replace('%', '').trim(); if (sep !== ',') v = v.replace(',', '.'); return v; };
  const rows = lines.map((l) => l.split(sep).map(cell));
  const warnings = [];
  let names = null;
  const first = rows[0][0];
  if (!/^I1$/i.test(first) && !Number.isFinite(+first)) names = rows.shift().slice(1);
  const ncol = Math.max(0, ...rows.map((r) => r.length - 1), names ? names.length : 0);
  if (!ncol) throw new Error(t('CSV en az iki sütun içermeli (h ve Ih/I1 %)'));
  const loads = Array.from({ length: ncol }, (_, i) => ({ name: (names?.[i] || '').trim() || `CSV ${i + 1}`, I1: '', pct: {} })), zeros = loads.map(() => ({}));
  for (const r of rows) {
    const key = r[0];
    if (/^I1$/i.test(key)) { r.slice(1).forEach((v, i) => {
      const x = +v;
      if (v === '' || !loads[i]) return;
      if (x > 0 && Number.isFinite(x)) loads[i].I1 = x; else warnings.push(t('I1, sütun {col}: "{v}" okunamadı', { col: i + 2, v }));
    }); continue; }
    const h = +key;
    if (!Number.isInteger(h) || h < 1) { warnings.push(t('Satır atlandı: "{row}"', { row: r.join(sep) })); continue; }
    if (h === 1) continue;
    if (h > H_MAX) { warnings.push(t('h = {h} > {max} atlandı', { h, max: H_MAX })); continue; }
    r.slice(1).forEach((v, i) => {
      if (v === '' || !loads[i]) return;
      const x = +v;
      if (!Number.isFinite(x) || x < 0) { warnings.push(t('h = {h}, sütun {col}: "{v}" okunamadı', { h, col: i + 2, v })); return; }
      (x > 0 ? loads[i].pct : zeros[i])[h] = x;
    });
  }
  // yalnız sıfır yazılmış sütun: harmoniksiz (doğrusal) yüktür, akımı toplamda sayılır; hiç değeri olmayan sütun yük değildir
  loads.forEach((L, i) => { if (!Object.keys(L.pct).length) L.pct = zeros[i]; });
  const used = loads.filter((L) => Object.keys(L.pct).length || L.I1);
  if (!used.length) throw new Error(t('CSV içinde harmonik değeri bulunamadı'));
  loads.forEach((L, i) => { if (names?.[i] && !used.includes(L)) warnings.push(t('Sütun {col} ({name}) boş, alınmadı', { col: i + 2, name: names[i] })); });
  return { loads: used, warnings };
}

/** Sonuç tablosu CSV (; ayırıcı, ondalık virgül) */
export function resultsCsv(r) {
  const n = (v, d) => (v == null || !Number.isFinite(v) ? (v === Infinity ? '∞' : '') : v.toFixed(d).replace('.', csvDec()));
  const out = [csvRow(tOut('h;f [Hz];Ih [A];Ih/I1 [%];Ih/IL [%];IEEE 519 sınırı [% IL];|Z(h)| [Ω];Büyütme |Z|/|Zs|;Vh [V];Vh/U1 [%];IEEE 519 sınırı [%]').split(';'))];
  for (const x of r.rows) out.push(csvRow([x.h, n(x.h * r.f, 0), n(x.I, 3), n(x.pctI1, 3), n(x.pctIL, 3), n(x.lim, 2), n(x.Z, 6), n(x.amp, 3), n(x.V, 3), n(x.pctV, 3), n(x.vlim, 1)]));
  out.push(csvRow(['THDi [%]', n(r.THDi, 3)]), csvRow(['TDD [%]', n(r.TDD, 3)]), csvRow(['THDv [%]', n(r.THDv, 3)]));
  return out.join('\r\n') + '\r\n';
}

// ---------------- Biçimleme ----------------
/** Çıktı biçimi (SVG / çizim / PDF raporu): belge çıktı dilinin sayı yereli */
export const fmtTR = (v, d = 2) => (v === Infinity ? '∞' : v == null || !Number.isFinite(+v) ? '—' : (+v).toLocaleString(numLocale(getOutLang()), { minimumFractionDigits: 0, maximumFractionDigits: d }));
/** Arayüz biçimi (diyalog, geri al etiketi, analyze() arayüz iletileri): arayüz dilinin sayı yereli */
export const fmtUI = (v, d = 2) => (v === Infinity ? '∞' : v == null || !Number.isFinite(+v) ? '—' : (+v).toLocaleString(numLocale(), { minimumFractionDigits: 0, maximumFractionDigits: d }));
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const r2 = (v) => Math.round(v * 100) / 100;
/** Eksen etiketi verilecek mertebeler: 25'e kadar tekler, sonra 5'in katları */
const xLabel = (h) => (h % 2 === 1 && h <= 25) || (h > 25 && h % 5 === 0);
/** 1-2-5 dizisinde yuvarlak üst değer */
export function niceCeil(v) {
  if (!(v > 0)) return 1;
  const e = 10 ** Math.floor(Math.log10(v)), m = v / e;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10) * e;
}

// Grafik renkleri (dataviz başvuru paleti: seri-1 mavi, kritik kırmızı; metin rengi temadan)
const THEME = {
  dark: { text: '#e6e9ef', muted: '#8b94a5', grid: '#2e3542', series: '#338ced', ref: '#8b94a5', crit: '#eb6263', bg: 'none' },
  light: { text: '#191919', muted: '#666666', grid: '#d9d9d9', series: '#257de0', ref: '#666666', crit: '#ec4647', bg: '#ffffff' },
};

/** Spektrum çubuk grafiği (Ih/I1 %) ve IEEE 519 bireysel sınırları (I1 bazına çevrilmiş) — SVG metni */
export function spectrumSvg(r, { theme = 'dark', width = 640, height = 260 } = {}) {
  const T = THEME[theme] || THEME.dark;
  const m = { l: 46, r: 12, t: 40, b: 34 };
  const W = width - m.l - m.r, Hh = height - m.t - m.b;
  const bars = r.rows.filter((x) => x.I > 0);
  const lims = bars.filter((x) => x.lim != null).map((x) => ({ h: x.h, v: (x.lim * r.IL) / r.I1 }));
  const ymax = niceCeil(Math.max(1e-6, ...bars.map((x) => x.pctI1), ...lims.map((x) => x.v)) * 1.08);
  const band = W / (H_MAX - 1);
  const bw = Math.min(24, band * 0.72);
  const X = (h) => m.l + (h - 2 + 0.5) * band, Y = (v) => m.t + Hh - (v / ymax) * Hh;
  const o = [];
  o.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="${esc(tOut('Harmonik akım spektrumu'))}" font-family="Segoe UI, system-ui, sans-serif">`);
  if (T.bg !== 'none') o.push(`<rect width="${width}" height="${height}" fill="${T.bg}"/>`);
  o.push(`<text x="${m.l}" y="16" font-size="12" font-weight="600" fill="${T.text}">${esc(r.law === 'iec' ? tOut('Harmonik akım spektrumu Ih/I1 [%] — IEC 61000-3-6 toplama') : tOut('Harmonik akım spektrumu Ih/I1 [%] — aritmetik toplam'))}</text>`);
  for (let i = 0; i <= 5; i++) {
    const v = (ymax * i) / 5, y = r2(Y(v));
    o.push(`<line x1="${m.l}" x2="${m.l + W}" y1="${y}" y2="${y}" stroke="${T.grid}" stroke-width="1"/>`);
    o.push(`<text x="${m.l - 5}" y="${r2(y + 3.5)}" font-size="10" text-anchor="end" fill="${T.muted}">${fmtTR(v, 2)}</text>`);
  }
  for (const x of bars) {
    const x0 = r2(X(x.h) - bw / 2), y0 = r2(Y(0)), yt = r2(Y(x.pctI1)), hgt = y0 - yt, rr = Math.min(2, bw / 2, hgt);
    const tip = `h = ${x.h} (${fmtTR(x.h * r.f, 0)} Hz): Ih = ${fmtTR(x.I, 2)} A, ${pctOut(fmtTR(x.pctI1, 2))} I1, ${pctOut(fmtTR(x.pctIL, 2))} IL${x.lim != null ? (x.okI !== false ? tOut(', IEEE 519 sınırı %{lim} IL', { lim: fmtTR(x.lim, 2) }) : tOut(', IEEE 519 sınırı %{lim} IL — AŞILDI', { lim: fmtTR(x.lim, 2) })) : ''}`;
    o.push(`<path d="M${x0},${y0}V${r2(yt + rr)}Q${x0},${yt} ${r2(x0 + rr)},${yt}H${r2(x0 + bw - rr)}Q${r2(x0 + bw)},${yt} ${r2(x0 + bw)},${r2(yt + rr)}V${y0}Z" fill="${T.series}"><title>${esc(tip)}</title></path>`);
  }
  for (const l of lims) {
    if (l.v > ymax) continue;
    const y = r2(Y(l.v)), x = X(l.h);
    o.push(`<line x1="${r2(x - band / 2 + 0.5)}" x2="${r2(x + band / 2 - 0.5)}" y1="${y}" y2="${y}" stroke="${T.crit}" stroke-width="2"><title>${esc(tOut('h = {h}: IEEE 519 sınırı %{v} I1', { h: l.h, v: fmtTR(l.v, 2) }))}</title></line>`);
  }
  o.push(`<line x1="${m.l}" x2="${m.l + W}" y1="${r2(Y(0))}" y2="${r2(Y(0))}" stroke="${T.muted}" stroke-width="1"/>`);
  for (let h = 2; h <= H_MAX; h++) {
    if (!xLabel(h)) continue;
    o.push(`<text x="${r2(X(h))}" y="${r2(m.t + Hh + 13)}" font-size="9.5" text-anchor="middle" fill="${T.muted}">${h}</text>`);
  }
  o.push(`<text x="${r2(m.l + W / 2)}" y="${height - 4}" font-size="10" text-anchor="middle" fill="${T.muted}">${esc(tOut('harmonik mertebesi h'))}</text>`);
  if (lims.length) {
    const lx = m.l;
    o.push(`<line x1="${lx}" x2="${lx + 16}" y1="27" y2="27" stroke="${T.crit}" stroke-width="2"/><text x="${lx + 20}" y="30.5" font-size="10" fill="${T.text}">${esc(tOut('IEEE 519 bireysel sınır (I1 bazında)'))}</text>`);
  }
  if (!bars.length) o.push(`<text x="${r2(m.l + W / 2)}" y="${r2(m.t + Hh / 2)}" font-size="12" text-anchor="middle" fill="${T.muted}">${esc(tOut('Harmonik akım yok'))}</text>`);
  o.push('</svg>');
  return o.join('');
}

/** |Z(h)| örnekleri (logaritmik çizim için): h = 1…50 */
export function impedanceCurve(net, step = 0.02) {
  const pts = [];
  for (let h = 1; h <= H_MAX + 1e-9; h += step) { const z = netZ(h, net); pts.push([h, z.Z, z.Zs]); }
  return pts;
}

/** Bara empedansı |Z(h)| (log ölçek) ve yalnız şebeke |Zs(h)| — SVG metni */
export function impedanceSvg(r, { theme = 'dark', width = 640, height = 260 } = {}) {
  const T = THEME[theme] || THEME.dark;
  const m = { l: 54, r: 96, t: 30, b: 34 };
  const W = width - m.l - m.r, Hh = height - m.t - m.b;
  const pts = impedanceCurve(r.net, 0.04);
  const zsMax = r.net.X1 * H_MAX * Math.sqrt(1 + (r.net.RX / H_MAX) ** 2);
  let lo = Infinity;
  for (const [, z, zs] of pts) { if (z > 0 && Number.isFinite(z)) lo = Math.min(lo, z); lo = Math.min(lo, zs); }
  const top = 10 ** Math.ceil(Math.log10(zsMax * 20));
  const bot = 10 ** Math.floor(Math.log10(Math.max(lo, top / 1e5)));
  const L0 = Math.log10(bot), L1 = Math.log10(top);
  const X = (h) => m.l + ((h - 1) / (H_MAX - 1)) * W;
  const Y = (z) => { const l = Math.min(L1, Math.max(L0, Math.log10(z > 0 ? z : bot))); return m.t + Hh - ((l - L0) / (L1 - L0)) * Hh; };
  const path = (k) => pts.map(([h, ...v], i) => `${i ? 'L' : 'M'}${r2(X(h))},${r2(Y(Number.isFinite(v[k]) ? v[k] : top))}`).join('');
  const o = [];
  o.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="${esc(tOut('Bara empedansı Z(h)'))}" font-family="Segoe UI, system-ui, sans-serif">`);
  if (T.bg !== 'none') o.push(`<rect width="${width}" height="${height}" fill="${T.bg}"/>`);
  o.push(`<text x="${m.l}" y="16" font-size="12" font-weight="600" fill="${T.text}">${esc(tOut('Bara empedansı |Z(h)| [Ω] — logaritmik ölçek'))}</text>`);
  for (let e = Math.round(L0); e <= Math.round(L1); e++) {
    const y = r2(Y(10 ** e));
    o.push(`<line x1="${m.l}" x2="${m.l + W}" y1="${y}" y2="${y}" stroke="${T.grid}" stroke-width="1"/>`);
    o.push(`<text x="${m.l - 5}" y="${r2(y + 3.5)}" font-size="10" text-anchor="end" fill="${T.muted}">${fmtTR(10 ** e, Math.max(0, -e))}</text>`);
  }
  for (let h = 5; h <= H_MAX; h += 5) {
    const x = r2(X(h));
    o.push(`<line x1="${x}" x2="${x}" y1="${m.t}" y2="${m.t + Hh}" stroke="${T.grid}" stroke-width="1"/>`);
    o.push(`<text x="${x}" y="${r2(m.t + Hh + 13)}" font-size="9.5" text-anchor="middle" fill="${T.muted}">${h}</text>`);
  }
  o.push(`<text x="${r2(m.l)}" y="${r2(m.t + Hh + 13)}" font-size="9.5" text-anchor="middle" fill="${T.muted}">1</text>`);
  o.push(`<text x="${r2(m.l + W / 2)}" y="${height - 4}" font-size="10" text-anchor="middle" fill="${T.muted}">${esc(tOut('harmonik mertebesi h (f = h·{f} Hz)', { f: fmtTR(r.f, 0) }))}</text>`);
  o.push(`<path d="${path(1)}" fill="none" stroke="${T.ref}" stroke-width="1.5" stroke-dasharray="5 4"/>`);
  if (r.cap) o.push(`<path d="${path(0)}" fill="none" stroke="${T.series}" stroke-width="2" stroke-linejoin="round"/>`);
  for (const x of r.rows) {
    if (!(x.I > 0)) continue;
    o.push(`<circle cx="${r2(X(x.h))}" cy="${r2(Y(Number.isFinite(x.Z) ? x.Z : top))}" r="4" fill="${T.series}" stroke="${theme === 'light' ? '#ffffff' : '#1b1f26'}" stroke-width="2"><title>${esc(`h = ${x.h}: |Z| = ${fmtTR(x.Z, 5)} Ω, |Zs| = ${fmtTR(x.Zs, 5)} Ω, Vh = ${pctOut(fmtTR(x.pctV, 2))}`)}</title></circle>`);
  }
  if (r.res && r.res.hr <= H_MAX) {
    const x = r2(X(r.res.hr));
    o.push(`<line x1="${x}" x2="${x}" y1="${m.t}" y2="${m.t + Hh}" stroke="${T.crit}" stroke-width="1.5" stroke-dasharray="2 3"/>`);
    o.push(`<text x="${r2(x + 4)}" y="${m.t + 11}" font-size="10" fill="${T.text}">h_r = ${fmtTR(r.res.hr, 2)} (${fmtTR(r.res.fr, 0)} Hz)</text>`);
  }
  const end = pts[pts.length - 1];
  o.push(`<text x="${r2(m.l + W + 4)}" y="${r2(Y(end[2]) + 3.5)}" font-size="10" fill="${T.muted}">${esc(tOut('yalnız şebeke'))}</text>`);
  if (r.cap) o.push(`<text x="${r2(m.l + W + 4)}" y="${r2(Math.min(m.t + Hh, Math.max(m.t + 8, Y(end[1]) + 3.5 + (Math.abs(Y(end[1]) - Y(end[2])) < 11 ? 11 : 0))))}" font-size="10" fill="${T.text}">${esc(tOut('bara (kond. ile)'))}</text>`);
  o.push('</svg>');
  return o.join('');
}

// ---------------- Çizim varlıkları ----------------
export const LAYER = 'E-HARMONIK';

/**
 * Çizime yerleştirilecek sonuç: özet MTEXT, spektrum çubuk grafiği, Z(h) eğrisi ve harmonik tablosu (LINE / LWPOLYLINE / TEXT).
 * at: sol üst köşe [x, y]; th: yazı yüksekliği (çizim birimi). Tüm boyutlar th cinsindendir.
 */
export function harmonicEntities(r, { at = [0, 0], th = 2.5, layer = LAYER, title = tOut('HARMONİK ANALİZİ') } = {}) {
  const ents = [];
  const [x0, y0] = at;
  const P = (x, y) => ({ x, y, z: 0 });
  const line = (a, b, colorIndex = 256) => ents.push({ type: 'LINE', layer, colorIndex, startPoint: P(...a), endPoint: P(...b) });
  const poly = (pts, closed = false, colorIndex = 256) => ents.push({ type: 'LWPOLYLINE', layer, colorIndex, flag: closed ? 1 : 0, constantWidth: 0, vertices: pts.map(([x, y]) => ({ x, y, bulge: 0 })) });
  const text = (s, x, y, hgt = th, halign = 0) => ents.push({ type: 'TEXT', layer, colorIndex: 256, text: String(s), startPoint: P(x, y), endPoint: P(x, y), textHeight: hgt, rotation: 0, xScale: 1, halign, valign: 0 });
  const f = fmtTR;
  // özet
  const lines = summaryLines(r);
  ents.push({ type: 'MTEXT', layer, colorIndex: 256, insertionPoint: P(x0, y0), textHeight: th, rectWidth: 0, attachmentPoint: 1, rotation: 0, lineSpacing: 1,
    text: [title, ...lines].map((s) => s.replace(/[\\{}]/g, '')).join('\\P') });
  let y = y0 - (lines.length + 1) * th * 1.7 - th * 2;
  // spektrum grafiği
  const W = 96 * th, Hc = 30 * th, band = W / (H_MAX - 1), bw = band * 0.6;
  const bars = r.rows.filter((x) => x.I > 0);
  const lims = bars.filter((x) => x.lim != null).map((x) => ({ h: x.h, v: (x.lim * r.IL) / r.I1 }));
  const ymax = niceCeil(Math.max(1e-6, ...bars.map((x) => x.pctI1), ...lims.map((x) => x.v)) * 1.08);
  text(tOut('Harmonik akım spektrumu Ih/I1 [%] (kırmızı: IEEE 519 bireysel sınırı, I1 bazında)'), x0, y, th);
  y -= th * 1.5;
  const gy0 = y - Hc, gx0 = x0 + 6 * th;
  poly([[gx0, gy0], [gx0 + W, gy0], [gx0 + W, gy0 + Hc], [gx0, gy0 + Hc]], true);
  for (let i = 1; i < 5; i++) { const yy = gy0 + (Hc * i) / 5; line([gx0, yy], [gx0 + W, yy], 8); }
  for (let i = 0; i <= 5; i++) text(f((ymax * i) / 5, 2), gx0 - th * 0.6, gy0 + (Hc * i) / 5 - th * 0.4, th * 0.8, 2);
  const BX = (h) => gx0 + (h - 2 + 0.5) * band;
  for (const b of bars) {
    const hb = Math.min(Hc, (b.pctI1 / ymax) * Hc);
    if (hb > 0) poly([[BX(b.h) - bw / 2, gy0], [BX(b.h) + bw / 2, gy0], [BX(b.h) + bw / 2, gy0 + hb], [BX(b.h) - bw / 2, gy0 + hb]], true, 5);
  }
  for (const l of lims) if (l.v <= ymax) { const yy = gy0 + (l.v / ymax) * Hc; line([BX(l.h) - band / 2, yy], [BX(l.h) + band / 2, yy], 1); }
  for (let h = 2; h <= H_MAX; h++) if (xLabel(h)) text(String(h), BX(h), gy0 - th * 1.3, th * 0.75, 1);
  text('h', gx0 + W + th * 0.8, gy0 - th * 0.4, th * 0.8);
  y = gy0 - th * 4;
  // Z(h) eğrisi (log)
  const pts = impedanceCurve(r.net, 0.2);
  const zsMax = r.net.X1 * H_MAX * Math.sqrt(1 + (r.net.RX / H_MAX) ** 2);
  let lo = Infinity;
  for (const [, z, zs] of pts) { if (z > 0 && Number.isFinite(z)) lo = Math.min(lo, z); lo = Math.min(lo, zs); }
  const top = 10 ** Math.ceil(Math.log10(zsMax * 20)), bot = 10 ** Math.floor(Math.log10(Math.max(lo, top / 1e5)));
  const L0 = Math.log10(bot), L1 = Math.log10(top);
  text(tOut('Bara empedansı |Z(h)| [Ω], logaritmik (kesikli: yalnız şebeke)') + (r.res ? ` — h_r = ${f(r.res.hr, 2)}` : ''), x0, y, th);
  y -= th * 1.5;
  const zy0 = y - Hc;
  poly([[gx0, zy0], [gx0 + W, zy0], [gx0 + W, zy0 + Hc], [gx0, zy0 + Hc]], true);
  const ZX = (h) => gx0 + ((h - 1) / (H_MAX - 1)) * W;
  const ZY = (z) => zy0 + ((Math.min(L1, Math.max(L0, Math.log10(z > 0 && Number.isFinite(z) ? z : top))) - L0) / (L1 - L0)) * Hc;
  for (let e = Math.round(L0); e <= Math.round(L1); e++) {
    const yy = ZY(10 ** e);
    if (e > Math.round(L0) && e < Math.round(L1)) line([gx0, yy], [gx0 + W, yy], 8);
    text(f(10 ** e, Math.max(0, -e)), gx0 - th * 0.6, yy - th * 0.4, th * 0.8, 2);
  }
  for (let h = 5; h <= H_MAX; h += 5) text(String(h), ZX(h), zy0 - th * 1.3, th * 0.75, 1);
  // yalnız şebeke: kesikli görünüm için kısa parçalar
  for (let i = 0; i + 1 < pts.length; i += 2) line([ZX(pts[i][0]), ZY(pts[i][2])], [ZX(pts[i + 1][0]), ZY(pts[i + 1][2])], 8);
  if (r.cap) poly(pts.map(([h, z]) => [ZX(h), ZY(z)]), false, 5);
  if (r.res && r.res.hr <= H_MAX) line([ZX(r.res.hr), zy0], [ZX(r.res.hr), zy0 + Hc], 1);
  // tablo (sağda)
  const tx = gx0 + W + th * 8;
  const cols = [['h', 4], ['Ih [A]', 9], ['% I1', 7], ['% IL', 7], [tOut('Sınır % IL'), 9], ['|Z| [Ω]', 10], ['Vh %', 7], [tOut('Sınır %'), 7]];
  const tw = cols.reduce((s, c) => s + c[1], 0) * th;
  let ty = y0 - (lines.length + 1) * th * 1.7 - th * 2;
  text(tOut('Harmonik tablosu (akım bulunan mertebeler)'), tx, ty, th);
  ty -= th * 0.8;
  const rowH = th * 1.6;
  const tRows = [cols.map((c) => c[0]), ...bars.map((b) => [b.h, f(b.I, 2), f(b.pctI1, 2), f(b.pctIL, 2), b.lim != null ? f(b.lim, 2) + (b.okI !== false ? '' : ' !') : '—',
    f(b.Z, 5), f(b.pctV, 2) + (b.okV ? '' : ' !'), b.vlim != null ? f(b.vlim, 1) : '—'])];
  tRows.push(['', `THDi ${pctOut(f(r.THDi, 2))}`, '', `TDD ${pctOut(f(r.TDD, 2))}`, '', `THDv ${pctOut(f(r.THDv, 2))}`, '', '']);
  const tTop = ty;
  for (const row of tRows) {
    let cx = tx;
    row.forEach((s, i) => { if (s !== '') text(s, cx + th * 0.4, ty - rowH + th * 0.4, th * 0.85); cx += cols[i][1] * th; });
    ty -= rowH;
  }
  poly([[tx, ty], [tx + tw, ty], [tx + tw, tTop], [tx, tTop]], true);
  line([tx, tTop - rowH], [tx + tw, tTop - rowH]);
  line([tx, ty + rowH], [tx + tw, ty + rowH]);
  let cx = tx;
  for (let i = 0; i < cols.length - 1; i++) { cx += cols[i][1] * th; line([cx, tTop], [cx, ty + rowH]); }
  return ents;
}

/** Kısa özet satırları (çizim notu, rapor, arayüz) */
export function summaryLines(r) {
  const f = fmtTR;
  const n = r.net;
  const out = [];
  out.push(`Un = ${f(r.Un, 0)} V, Sk = ${f(n.Sk, 2)} MVA (X1 = ${f(n.X1 * 1000, 3)} mΩ, R/X = ${f(n.RX, 3)}), Isc = ${f(n.Isc / 1000, 2)} kA`
    + (r.cap ? `, Qc = ${f(r.cap.Qc, 1)} kvar${r.cap.p ? `, p = ${pctOut(f(r.cap.p * 100, 2))}` : ''}` : ''));
  out.push(`I1 = ${f(r.I1, 1)} A, IL = ${f(r.IL, 1)} A${r.ILassumed ? tOut(' (kabul: IL = I1)') : ''}, Irms = ${f(r.Irms, 1)} A — ${tOut('toplama: {law}', { law: r.law === 'iec' ? 'IEC 61000-3-6 (α)' : tOut('aritmetik') })}`);
  out.push(`THDi = ${pctOut(f(r.THDi, 2))}, TDD = ${pctOut(f(r.TDD, 2))}${r.ieee.cls ? tOut(' (sınır %{lim}, Isc/IL = {ratio} → {cls})', { lim: f(r.ieee.cls.tdd, 1), ratio: f(r.ieee.ratio, 1), cls: r.ieee.cls.label }) : ''}, THDv = ${pctOut(f(r.THDv, 2))}${r.ieee.vlim ? tOut(' (sınır %{lim})', { lim: f(r.ieee.vlim.thd, 1) }) : ''}`);
  const ie = r.ieee, v = [...(ie.cls ? [ie.tddOk, ie.indIok] : []), ...(ie.vlim ? [ie.thdvOk, ie.indVok] : [])];
  if (v.includes(null) && !v.includes(false)) out.push(`IEEE 519: ${tOut('KONTROL EDİLEMEDİ')} — ${ieeeMissing(r.ieee, tOut)}`);
  if (r.res) out.push(tOut('Paralel rezonans h_r = {hr} (fr = {fr} Hz)', { hr: f(r.res.hr, 2), fr: f(r.res.fr, 0) }) + (r.res.hs ? tOut(', filtre seri rezonansı h_s = {hs}', { hs: f(r.res.hs, 2) }) : ''));
  out.push(`K = FHL = ${f(r.tr.FHL, 3)}${r.tr.Imax != null && Number.isFinite(r.tr.Imax) ? `, Imax = ${f(r.tr.Imax, 3)} pu (PEC-R = ${f(r.tr.PECR, 3)})` : ''}; ${tOut('nötr IN = {IN} A (IN/Ifaz = {ratio})', { IN: f(r.neutral.IN, 1), ratio: f(r.neutral.ratio, 2) })}`);
  return out;
}

// ---------------- Kabuller ----------------
export const ASSUMPTIONS = [
  N_('Dengeli üç fazlı sistem, faz-nötr tek faz eşdeğeri; harmonik faz açıları bilinmez.'),
  N_('Şebeke: Sk reaktif kabul edilir (X1 = Un²/Sk); trafo XT = uk·Un²/Sn, şebeke XQ = Un²/S"kQ (AG\'ye indirgenmiş). IEC 60909 c ve KT düzeltmeleri uygulanmaz. R = (R/X)·X1 frekansla sabit (deri etkisi ihmal); R/X kullanıcı girdisidir, boş: R = 0 (sönümsüz, en kötü durum).'),
  N_('Yükler ideal harmonik akım kaynağıdır; yüklerin sönümleme etkisi, kablo empedansları ve şebekedeki mevcut (arka plan) gerilim bozulması dahil değildir.'),
  N_('Aritmetik toplama faz açılarını aynı kabul eder (en kötü durum). IEC 61000-3-6 toplama yasası gösterge üslerle (α = 1 / 1,4 / 2) olasılıksal toplamadır; birden çok özdeş birimde n^(1/α) katsayısı verir.'),
  N_('IEEE 519 sınırları PCC\'de istatistiksel ölçüm değerlendirmesi içindir; bu hesap kararlı durum tahminidir. Isc/IL sınıf sınırlarında 20, 50, 100 üst sınıfa dahil, 1000 "100 – 1000" sınıfına dahil alınmıştır (kabul). IL kullanıcı girdisidir; boşsa IL = I1 alınır (proje kabulü).'),
  N_('Rezonans yakınlık uyarısı: h_r, akım bulunan bir harmoniğin ±%10 bandında (kabul — kompanzasyon hesabıyla aynı).'),
  N_('Kondansatör kolunun direnci ihmal edilir; Qc devredeki kademelerin Un\'de verdiği toplam güçtür (filtreli kademede reaktörlü kolun verdiği güç).'),
  N_('K = FHL: UL 1561 K-faktörü (Ih trafo anma akımına oranlı) toplam rms akım trafo anma akımına eşitken FHL\'ye sayıca eşittir. PEC-R ve PLL-R üretici verisidir; PLL-R girilmezse 1 + PEC-R alınır (sargının en yüksek girdap kaybı bölgesinde diğer kaçak kayıp yok kabulü).'),
  N_('Nötr: dengeli yükte yalnız 3\'ün katı harmonikler nötrde toplanır (IN,h = 3·Ih). IEC 60364-5-52 Ek E yalnız dengeli 3F devrelerde, nötrü faz iletkeniyle aynı malzemeden 4/5 damarlı kablo ya da 4 tek damarlı iletken için geçerlidir; tablo ara değerlerinde bir üst satır kullanılır (güvenli taraf).'),
];

// ---------------- Rapor bölümü (PdfDoc) ----------------
const RC = { ok: '0.05 0.5 0.2', bad: '0.78 0.1 0.1', warn: '0.55 0.4 0.05', note: '0.3 0.3 0.35', bar: '0.15 0.49 0.88', lim: '0.93 0.27 0.28', grid: '0.8 0.8 0.82', muted: '0.4 0.4 0.45' };
const KIND_LABEL = { table: N_('tablo (üretici/ölçüm)'), '6p': N_('ideal 6 darbe (teori)'), '12p': N_('ideal 12 darbe (teori)') };

/** Spektrum çubuk grafiği — PdfDoc düşük seviye çizim (mm) */
function pdfSpectrum(D, r) {
  const Hc = 38, top = 6, bottom = 9;
  D.ensure(Hc + top + bottom + 2);
  const x0 = D.ml + 12, W = D.cw - 14;
  const y0 = D.y - top - Hc;
  D.text(D.ml, D.y - 3.5, tOut('Harmonik akım spektrumu Ih/I1 [%] — kırmızı çizgi: IEEE 519 bireysel sınırı (I1 bazında)'), 8, { bold: true });
  const bars = r.rows.filter((x) => x.I > 0);
  const lims = bars.filter((x) => x.lim != null).map((x) => ({ h: x.h, v: (x.lim * r.IL) / r.I1 }));
  const ymax = niceCeil(Math.max(1e-6, ...bars.map((x) => x.pctI1), ...lims.map((x) => x.v)) * 1.08);
  const band = W / (H_MAX - 1), bw = band * 0.62;
  for (let i = 0; i <= 5; i++) {
    const y = y0 + (Hc * i) / 5;
    D.rect(x0, y - 0.05, W, 0.1, i ? RC.grid : '0.2 0.2 0.2');
    D.text(x0 - 1.2, y - 1, fmtTR((ymax * i) / 5, 2), 6, { align: 'right', color: RC.muted });
  }
  const BX = (h) => x0 + (h - 2 + 0.5) * band;
  for (const b of bars) { const hb = Math.min(Hc, (b.pctI1 / ymax) * Hc); if (hb > 0) D.rect(BX(b.h) - bw / 2, y0, bw, hb, RC.bar); }
  for (const l of lims) if (l.v <= ymax) D.rect(BX(l.h) - band / 2, y0 + (l.v / ymax) * Hc - 0.3, band, 0.6, RC.lim);
  for (let h = 2; h <= H_MAX; h++) if (xLabel(h)) D.text(BX(h), y0 - 3.2, String(h), 6, { align: 'center', color: RC.muted });
  D.text(x0 + W, y0 - 6.5, tOut('harmonik mertebesi h'), 6, { align: 'right', color: RC.muted });
  D.y = y0 - bottom;
}

/**
 * Elektrik hesap raporu "Ek hesaplar" bölümü.
 * @param {object} D PdfDoc (ya da vekili)
 * @param {object} st harmonik proje verisi (extData('harmonics'))
 * @param {{f?: Function, issues?: string[], findings?: object[]}} ctx uygunsuzluklar ctx.issues'a (metin) ve ctx.findings'e
 *   (bulgu şeması; src/rules/calcfind.js harmFindings) eklenir
 */
export function harmonicsReport(D, st, ctx = {}) {
  const f = ctx.f || fmtTR;
  // hesap iletileri (errors / warnings) ve yük / kablo devresi adları belge çıktı dilinde
  const r = inOutLang(() => analyze(st));
  D.heading(tOut('Harmonik analizi (IEEE 519-2022, IEC 61000-3-6, IEEE C57.110)'), 2);
  if (!r.ok) {
    D.para(tOut('Hesap yapılamadı: {errors}', { errors: r.errors.join('; ') }), 9, { color: RC.bad });
    for (const x of harmFindings(r, { f, report: true })) reportFinding(ctx, x);
    return r;
  }
  const n = r.net;
  D.kv([
    [tOut('Bara (PCC)'), `Un = ${f(r.Un, 0)} V, f = ${f(r.f, 0)} Hz`],
    [tOut('Kısa devre gücü'), n.mode === 'sk' ? tOut('Sk = {sk} MVA (girdi)', { sk: f(n.Sk, 3) })
      : tOut('Trafo Sn = {sn} kVA, uk = %{uk}', { sn: f(n.Sn, 0), uk: f(n.uk, 2) }) + (n.SkQ ? tOut(', şebeke S"kQ = {skq} MVA', { skq: f(n.SkQ, 1) }) : tOut(', şebeke sonsuz güçlü')) + ` → Sk = ${f(n.Sk, 3)} MVA`],
    [tOut('Empedans'), `X1 = Un²/Sk = ${f(n.X1 * 1000, 4)} mΩ, R/X = ${f(n.RX, 3)}${n.RX ? '' : tOut(' (R ihmal)')}, Isc = ${f(n.Isc / 1000, 2)} kA`],
    [tOut('Kondansatör'), r.cap ? `Qc = ${f(r.cap.Qc, 1)} kvar${r.cap.p ? tOut(', reaktör p = %{p} (Xc = {xc} mΩ, XL = {xl} mΩ)', { p: f(r.cap.p * 100, 2), xc: f(r.cap.Xc * 1000, 2), xl: f(r.cap.XL * 1000, 3) }) : tOut(' (Xc = {xc} mΩ, reaktörsüz)', { xc: f(r.cap.Xc * 1000, 2) })}` : tOut('yok')],
    [tOut('Toplama'), r.law === 'iec' ? tOut('IEC 61000-3-6 toplama yasası Ih = (Σ Ih,i^α)^(1/α), α: h<5 → 1; 5≤h≤10 → 1,4; h>10 → 2') : tOut('aritmetik (faz açıları aynı — en kötü durum)')],
    [tOut('Talep akımı'), `IL = ${f(r.IL, 1)} A${r.ILassumed ? tOut(' (girilmedi: IL = I1, proje kabulü)') : tOut(' (girdi)')}`],
  ], 8.5, 34);
  D.table([{ t: tOut('Yük'), w: 26 }, { t: tOut('Adet'), w: 7, align: 'right' }, { t: tOut('I1 A (birim)'), w: 12, align: 'right' }, { t: 'cosφ1', w: 8, align: 'right' }, { t: tOut('Spektrum kaynağı'), w: 22 }, { t: 'THDi %', w: 9, align: 'right' }],
    r.parts.map((p) => {
      let s = 0;
      for (const v of Object.values(p.spec)) s += (v / 100) ** 2;
      return [p.name, String(p.n), f(p.I1, 1), f(p.cos, 2), (KIND_LABEL[p.kind] ? tOut(KIND_LABEL[p.kind]) : p.kind), f(Math.sqrt(s) * 100, 2)];
    }), { pt: 7.5 });
  if (r.parts.some((p) => p.kind !== 'table')) D.para(tOut('İdeal konvertör spektrumu (h = k·p ± 1, Ih/I1 = 1/h) teoriktir — gerçek spektrum üretici verisi veya ölçümle doğrulanmalıdır.'), 8, { color: RC.warn });
  pdfSpectrum(D, r);
  const rows = r.rows.filter((x) => x.I > 0);
  const red = (ok) => (ok ? null : RC.bad);
  D.table([{ t: 'h', w: 5, align: 'right' }, { t: 'Ih A', w: 10, align: 'right' }, { t: 'Ih/I1 %', w: 9, align: 'right' }, { t: 'Ih/IL %', w: 9, align: 'right' }, { t: tOut('Sınır % IL'), w: 9, align: 'right' },
    { t: '|Z(h)| mΩ', w: 11, align: 'right' }, { t: '|Z|/|Zs|', w: 9, align: 'right' }, { t: 'Vh V', w: 9, align: 'right' }, { t: 'Vh %', w: 8, align: 'right' }, { t: tOut('Sınır %'), w: 8, align: 'right' }],
  rows.map((x) => ({ cells: [String(x.h), f(x.I, 2), f(x.pctI1, 2), f(x.pctIL, 2), x.lim != null ? f(x.lim, 2) : '—', f(x.Z * 1000, 3), f(x.amp, 2), f(x.V, 2), f(x.pctV, 2), x.vlim != null ? f(x.vlim, 1) : '—'],
    colors: [null, null, null, red(x.okI !== false), null, null, null, null, red(x.okV), null] })), { pt: 7 });
  const ie = r.ieee;
  const line = (s, ok) => D.para(s, 8.8, { bold: true, color: ok == null ? null : ok ? RC.ok : RC.bad, gap: 0.6 });
  const say = (ok) => (ok == null ? `${tOut('KONTROL EDİLEMEDİ')} (${ieeeMissing(ie, tOut)})` : ok ? tOut('UYGUN') : tOut('UYGUN DEĞİL'));
  line(`THDi = √ΣIh²/I1 = ${f(r.THDi, 2)} %   (Irms = √(I1² + ΣIh²) = ${f(r.Irms, 1)} A)`, null);
  if (ie.cls) {
    line(`TDD = √ΣIh²/IL = ${f(r.TDD, 2)} % ${r.TDD <= ie.cls.tdd + 1e-9 ? '≤' : '>'} ${f(ie.cls.tdd, 1)} % (${tOut('IEEE 519 Tablo 2')}, Isc/IL = ${f(ie.ratio, 1)} → "${ie.cls.label}") — ${say(ie.tddOk)}`, ie.tddOk);
    if (ie.indIok == null) line(`${tOut('Bireysel akım harmonikleri')}: ${say(null)}`, null);
    else line(ie.indIok ? tOut('Bireysel akım harmonikleri: tümü sınır içinde — UYGUN') : tOut('Bireysel akım harmonikleri: {list}. harmonik(ler) sınırı aşıyor — UYGUN DEĞİL', { list: ie.badI.join(', ') }), ie.indIok);
  } else D.para(tOut('IEEE 519 akım sınırları uygulanmadı (gerilim 120 V – 69 kV aralığı dışında).'), 8.5, { color: RC.warn });
  if (ie.vlim) {
    line(`THDv = √ΣVh²/U1 = ${f(r.THDv, 2)} % ${r.THDv <= ie.vlim.thd + 1e-9 ? '≤' : '>'} ${f(ie.vlim.thd, 1)} % (${tOut('IEEE 519 Tablo 1')}, ${voltLabel(ie.vlim, getOutLang())}) — ${say(ie.thdvOk)}`, ie.thdvOk);
    if (ie.indVok == null) line(`${tOut('Bireysel gerilim harmonikleri')}: ${say(null)}`, null);
    else line(ie.indVok ? tOut('Bireysel gerilim harmonikleri (≤ %{lim}): UYGUN', { lim: f(ie.vlim.ind, 1) }) : tOut('Bireysel gerilim harmonikleri (≤ %{lim}): {list}. harmonik(ler) — UYGUN DEĞİL', { lim: f(ie.vlim.ind, 1), list: ie.badV.join(', ') }), ie.indVok);
  }
  if (r.Un <= 1000) D.para(tOut('Bilgi: EN 50160 AG şebeke gerilim karakteristiği THDv ≤ %8 (bir haftanın 10 dakikalık ortalamalarının %95\'i) — ölçümle değerlendirilir; hesaplanan THDv = %{thdv}.', { thdv: f(r.THDv, 2) }), 8, { color: RC.note });
  D.para('Vh = Ih·|Z(h)|, Z(h) = Zs·Zb/(Zs + Zb), Zs = R1 + j·h·X1, Zb = j·(h·XL − Xc/h); Vh % = Vh / (Un/√3).', 8, { color: RC.note });
  if (r.res) {
    const rs = r.res;
    D.para(tOut('Paralel rezonans: h_r = √(Xc/(X1 + XL)) = {hr} (fr = {fr} Hz)', { hr: f(rs.hr, 3), fr: f(rs.fr, 1) }) + (rs.hrSimple != null ? tOut('; reaktörsüz kontrol √(Sk/Qc) = {v}', { v: f(rs.hrSimple, 3) }) : '') + (rs.hs ? tOut('; filtre seri rezonansı h_s = 1/√p = {hs} ({fs} Hz)', { hs: f(rs.hs, 3), fs: f(rs.fs, 1) }) : '') + `; |Z(h_r)| = ${f(rs.Zpeak * 1000, 2)} mΩ.`, 8.8, { gap: 0.6 });
    if (rs.near.length) D.para(tOut('Uyarı: h_r, akım bulunan {list}. harmoniğe ±%10 yakın — rezonans riski.', { list: rs.near.join(', ') }), 8.8, { bold: true, color: RC.bad });
  }
  const t = r.tr;
  D.para(tOut('Trafo: FHL = Σ(Ih/I1)²h² / Σ(Ih/I1)² = {a} / {b} = {fhl}; K = {k} (UL 1561, toplam rms akım = anma akımı kabulüyle)', { a: f(t.sumH2, 4), b: f(t.sumSq, 4), fhl: f(t.FHL, 3), k: f(t.K, 3) }) + (t.KIR != null ? tOut('; mevcut yükte K = Σ(Ih/IR)²h² = {k} (IR = {ir} A, Irms/IR = {pu})', { k: f(t.KIR, 3), ir: f(t.IR, 1), pu: f(t.loadPu, 3) }) : '') + '.', 8.8, { gap: 0.6 });
  if (t.Imax != null && Number.isFinite(t.Imax)) {
    D.para(`IEEE C57.110: Imax(pu) = √(PLL-R/(1 + FHL·PEC-R)) = √(${f(t.PLLR, 3)}/(1 + ${f(t.FHL, 3)}·${f(t.PECR, 3)})) = ${f(t.Imax, 3)} pu${t.PLLRassumed ? tOut(' (PLL-R = 1 + PEC-R kabulü)') : ''}${t.Smax != null ? tOut(' → izin verilen yük {s} kVA; mevcut Irms/IR = {pu} {op} Imax — {res}', { s: f(t.Smax, 0), pu: f(t.loadPu, 3), op: t.ok ? '≤' : '>', res: t.ok ? tOut('UYGUN') : tOut('UYGUN DEĞİL') }) : ''}.`, 8.8, { bold: t.ok === false, color: t.ok == null ? null : t.ok ? RC.ok : RC.bad, gap: 0.6 });
  }
  D.para(tOut('Nötr (dengeli 3F4T): IN = √Σ(3·I3k)² = {IN} A, IN/Ifaz,rms = {ratio}.', { IN: f(r.neutral.IN, 1), ratio: f(r.neutral.ratio, 3) }), 8.8, { gap: 0.6 });
  const c = r.cab;
  if (c) {
    const a = c.e2024, b = c.e2009;
    const aTxt = a ? (a.outOfTable ? tOut('THDi3n = %{x} > %50: Tablo E.52.1 dışı — 523.6.3\'e göre ayrıca değerlendirin', { x: f(a.x, 1) })
      : `THDi3n = √ΣI3n²/I1 = ${pctOut(f(a.x, 1))}${a.row ? tOut(' → satır %{row}', { row: a.row }) : ''}: ${tOut('k = {k} (nötr = faz kesiti) → IzB ≥ I1/k = {iz} A; nötr yarı kesit: {half}', { k: f(a.kEq, 2), iz: f(a.IzEq, 1), half: a.kHalf ? `k = ${f(a.kHalf, 2)} → IzB ≥ ${f(a.IzHalf, 1)} A` : tOut('uygulanamaz (NA)') })}`) : '—';
    D.para(tOut('Kablo — {name} (I1 = {i1} A, Irms = {irms} A, IN = {IN} A):', { name: c.name, i1: f(c.I1, 1), irms: f(c.Irms, 1), IN: f(c.IN, 1) }), 8.8, { bold: true, gap: 0.3 });
    D.para(tOut('IEC 60364-5-52:2009/AMD1:2024 Ek E (E.52.1: I1 ≤ k·IzB, I1: kablonun temel akımı): {txt}.', { txt: aTxt }), 8.5, { indent: 3, gap: 0.3 });
    if (b) D.para(b.basis === 'phase' ? tOut('AMD1 öncesi Ek E tablosu (bilgi): h3 = I3n/Ifaz = %{h3} → faz akımına göre, k = {k} → boyutlandırma akımı {i} A.', { h3: f(b.h3, 1), k: f(b.k, 2), i: f(b.Isize, 1) }) : tOut('AMD1 öncesi Ek E tablosu (bilgi): h3 = I3n/Ifaz = %{h3} → nötr akımına göre, k = {k} → boyutlandırma akımı {i} A.', { h3: f(b.h3, 1), k: f(b.k, 2), i: f(b.Isize, 1) }), 8.5, { indent: 3, gap: 0.8 });
  }
  for (const w of r.warnings) D.para(tOut('Uyarı: {msg}', { msg: w }), 8, { color: RC.warn, gap: 0.4 });
  D.para(tOut('Kabuller: {text}', { text: ASSUMPTIONS.map((a) => tOut(a)).join(' ') }), 7.6, { color: RC.note });
  // uygunsuzluklar (rezonans, trafo, TDD, bireysel akım, THDv, bireysel gerilim — eski sıra ve metin): bulgu şemasıyla
  for (const x of harmFindings(r, { f, report: true })) reportFinding(ctx, x);
  return r;
}
