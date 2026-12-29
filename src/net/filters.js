// Harmonik filtre tasarımı (Dalga 2e-4): filtreli (detuned) kompanzasyon kademesi ve tek ayarlı (single-tuned) filtre —
// saf mantık, DOM yok. Kullanan: src/net/harmflow.js (şönt eleman), src/ext/harmflow.js (HARMONIKAG filtre sekmesi)
// Belge: docs/features/harmflow.md · Testler: tests/harmflow-filters.test.js
//
// İKİ (üç) GÜÇ BİLİNÇLİ OLARAK AYRI TUTULUR:
//   Qc    kondansatörün ŞEBEKE gerilimi U'daki reaktif gücü      Qc = U²/Xc          (Xc: yıldız eşdeğeri faz reaktansı)
//   Qeff  filtrenin (reaktör + kondansatör) şebekeye verdiği etkin temel bileşen gücü
//                                                          Qeff = U²/(Xc − XL) = Qc/(1 − p) = Qc·hn²/(hn² − 1)
//   Qr    kondansatörün ANMA (etiket) gücü, anma gerilimi Ur'de   Qr = Ur²/Xc = Qc·(Ur/U)²
// Bağıntılar (yeniden türetildi; standart metni kopyalanmadı):
//   p = XL/Xc = 1/hn²  (reaktör oranı),  hn = 1/√p,  fn = hn·f1      ayar (seri rezonans) mertebesi
//   XL = p·Xc,  L = XL/(2π·f1),  C(yıldız) = 1/(2π·f1·Xc),  C(üçgen) = C(yıldız)/3
//   Kondansatör uçlarındaki temel bileşen gerilimi: Uc1 = U·Xc/(Xc − XL) = U/(1 − p)  → anma gerilimi Ur ≥ U/(1 − p) (+ pay)
//   Kalite katsayısı q = hn·XL/R  → R = XL·hn/q (ayar frekansında reaktans / direnç)
//   Kol empedansı Z(h) = R + j·(h·XL − Xc/h)
//   Kaynak reaktansı Xs ile paralel rezonans: h_p = √(Xc/(Xs + XL))  (R ihmal; p = 0: √(Sk/Qc))
// Görev denetimi (IEEE 18-2012 sürekli sınırlar; uygulama IEEE 1531-2020): Vrms ≤ %110, Vtepe ≤ %120, Irms ≤ %135, kvar ≤ %135
//   Faz (yıldız eşdeğeri) büyüklükleri: Vc,h = Ic,h·Xc/h;  Vrms = √ΣVc,h²;  Vtepe = Σ Vc,h (aritmetik, en kötü açı);
//   Irms = √ΣIc,h²;  kvar = 3·Vrms·Irms;  anma: Ur/√3, Ir = Qr/(√3·Ur), Qr.
import { dutyLimits } from './harmlimits.js';
import { t, numIn } from '../i18n.js';

const SQ3 = Math.sqrt(3);
const num = (v) => (v === '' || v == null || !Number.isFinite(+v) ? null : +v);
const pos = (v) => { const x = num(v); return x != null && x > 0 ? x : null; };

export const FILTER_TYPES = { cap: t('Reaktörsüz kondansatör'), detuned: t('Filtreli (detuned) kademe'), tuned: t('Tek ayarlı filtre') };
/** Yaygın reaktör oranları [%] (seçenek listesi; standart değeri değildir) */
export const DETUNED_P = [5.67, 7, 14];
/** Tek ayarlı filtre için yaygın ayar mertebeleri (5., 7. ve 11. harmonik altına ayar) — ızgara araması varsayılanı */
export const TUNED_HN = [4.3, 4.7, 6.7];
/**
 * Filtre türü değişince eksik tasarım girdisini tamamlar (arayüz satırı; yerinde değiştirir). Reaktörlü kademeye geçişte p yoksa
 * %7, tek ayarlıya geçişte hn yoksa 4,7 ve q yoksa 40 atanır — seçim kutusunun gösterdiği değer gerçekten kullanılan değer olur.
 * (Varsayılanlar yaygın seçeneklerdir; standart değeri değildir.)
 */
export function setFilterType(x, type) {
  if (!x || typeof x !== 'object') return x;
  x.type = FILTER_TYPES[type] ? type : 'detuned';
  if (x.type === 'detuned' && !(pos(x.p) > 0)) x.p = 7;
  if (x.type === 'tuned') { if (!(pos(x.hn) > 0)) x.hn = 4.7; if (!(pos(x.q) > 0)) x.q = 40; }
  return x;
}
/** Genel kondansatör anma gerilimi seçenekleri [V] (ticari yaygın değerler; kullanıcı listesi verilebilir) */
export const UR_LIST = [400, 415, 440, 480, 525, 550, 600, 690, 800, 1000];

/** Anma gerilimi seçimi: listeden Umin'den büyük ya da eşit ilk değer (yoksa Umin yukarı 10 V'a yuvarlanır) */
export function pickRatedVoltage(Umin, list = UR_LIST) {
  const u = pos(Umin);
  if (!u) return null;
  const s = [...(list || [])].map(Number).filter((x) => x > 0).sort((a, b) => a - b);
  return s.find((x) => x >= u - 1e-9) ?? Math.ceil(u / 10) * 10;
}

/**
 * Filtre / kademe tasarımı.
 * @param {{type?: 'cap'|'detuned'|'tuned', U: number (V hat), f1?: number, Qeff?: number (kvar), Qc?: number (kvar, U'de),
 *          p?: number (%), hn?: number, q?: number, Ur?: number (V), margin?: number (%; Ur seçim payı), urList?: number[]}} o
 *   Güç: Qeff (istenen etkin güç) ya da Qc (U'deki kondansatör gücü) — ikisi birden verilirse Qeff esastır.
 *   Ayar: p (%) ya da hn; 'cap' türünde p = 0.
 * @returns {object} {ok, errors[], type, U, f1, p, hn, fn, Qc, Qeff, Qr, Ur, UrMin, Uc1, Xc, XL, R, L, Cy, Cd, I1, QL, q}
 */
export function designFilter(o = {}) {
  const errors = [];
  const type = FILTER_TYPES[o.type] ? o.type : 'detuned';
  const U = pos(o.U) ?? 400, f1 = pos(o.f1) ?? 50;
  let p = 0, hn = null;
  if (type !== 'cap') {
    if (pos(o.hn) && !(type === 'detuned' && pos(o.p))) { hn = +o.hn; p = 1 / (hn * hn); }
    else if (pos(o.p)) { p = +o.p / 100; hn = 1 / Math.sqrt(p); }
    else errors.push(type === 'tuned' ? t('Ayar mertebesi hn > 1 girilmeli') : t('Reaktör oranı p > 0 [%] girilmeli'));
    if (hn != null && !(hn > 1)) errors.push(t('hn > 1 olmalı (p < %100)'));
  }
  let Qc = null, Qeff = null;
  if (pos(o.Qeff)) { Qeff = +o.Qeff; Qc = Qeff * (1 - p); }
  else if (pos(o.Qc)) { Qc = +o.Qc; Qeff = Qc / (1 - p); }
  else errors.push(t('Qeff (etkin güç) ya da Qc (şebeke gerilimindeki kondansatör gücü) > 0 [kvar] girilmeli'));
  if (errors.length || !(p < 1)) return { ok: false, errors: errors.length ? errors : [t('p < %100 olmalı')], type };
  const Xc = (U * U) / (Qc * 1e3);
  const XL = p * Xc;
  const q = pos(o.q) ?? (type === 'tuned' ? 40 : 50);
  const R = hn ? (XL * hn) / q : 0;
  const Uc1 = U / (1 - p);
  const margin = num(o.margin) ?? 0;
  const UrMin = Uc1 * (1 + margin / 100);
  const Ur = pos(o.Ur) ?? pickRatedVoltage(UrMin, o.urList);
  const Qr = Qc * (Ur / U) ** 2;
  const I1 = (Qeff * 1e3) / (SQ3 * U);
  const w = 2 * Math.PI * f1;
  const out = {
    ok: true, errors: [], warnings: [], type, U, f1, p: p * 100, hn, fn: hn ? hn * f1 : null, Qc, Qeff, Qr, Ur, UrMin, Uc1, margin,
    Xc, XL, R, q: hn ? q : null, L: XL / w, Cy: 1 / (w * Xc), Cd: 1 / (w * Xc) / 3, I1, Ir: (Qr * 1e3) / (SQ3 * Ur),
    QL: 3 * I1 * I1 * XL / 1e3, // reaktör reaktif gücü [kvar] = Qeff·p/(1 − p)
  };
  if (pos(o.Ur) && Ur < Uc1 - 1e-9) out.warnings.push(t('Kondansatör anma gerilimi {Ur} V < U/(1 − p) = {Uc1} V — kondansatör sürekli aşırı gerilimde', { Ur: numIn(t, +Ur), Uc1: numIn(t, Uc1, 1) }));
  return out;
}

/** Kol empedansı Z(h) [Ω, faz] = R + j(h·XL − Xc/h) */
export function filterZ(F, h) {
  return { re: F.R || 0, im: h * (F.XL || 0) - F.Xc / h };
}

/** Kaynak reaktansı Xs (temel, Ω) ile paralel rezonans mertebesi h_p = √(Xc/(Xs + XL)) */
export function parallelResonance(F, Xs) {
  const x = num(Xs);
  if (!F || !(F.Xc > 0) || !(x > 0)) return null;
  return Math.sqrt(F.Xc / (x + (F.XL || 0)));
}

/**
 * Kondansatör görev denetimi (IEEE 18-2012 sürekli sınırlar).
 * @param {object} F designFilter çıktısı
 * @param {{[h]: number}|number[]} Ih kondansatör kolundan geçen harmonik akımları [A, faz] (h ≥ 2); temel bileşen F.I1 kullanılır
 * @param {{limits?: object, I1?: number}} o  limits: harmlimits profil (capacitor-duty) · I1: temel bileşen akımı (varsayılan F.I1)
 * @returns {{Vrms, Vpeak, Irms, Q, pct: {Vrms, Vpeak, Irms, Q}, limits, ok, fails: string[]}}
 */
export function capacitorDuty(F, Ih = {}, { limits = null, I1 = null } = {}) {
  const lim = dutyLimits(limits || undefined);
  const i1 = pos(I1) ?? F.I1;
  let s2 = (i1 * F.Xc) ** 2, pk = i1 * F.Xc, si2 = i1 * i1;
  const ent = [];
  if (Array.isArray(Ih)) Ih.forEach((v, h) => ent.push([h, v])); else ent.push(...Object.entries(Ih || {}));
  for (const [hs, v] of ent) {
    const h = +hs, I = num(v);
    if (!(h >= 2) || !(I > 0)) continue;
    const Vh = I * F.Xc / h;
    s2 += Vh * Vh; pk += Vh; si2 += I * I;
  }
  const Vrms = Math.sqrt(s2), Irms = Math.sqrt(si2), Q = 3 * Vrms * Irms / 1e3;
  const Vr = F.Ur / SQ3;
  const pct = { Vrms: (Vrms / Vr) * 100, Vpeak: (pk / Vr) * 100, Irms: (Irms / F.Ir) * 100, Q: (Q / F.Qr) * 100 };
  const fails = Object.keys(pct).filter((k) => pct[k] > lim[k] + 1e-9);
  return { Vrms, Vpeak: pk * Math.SQRT2, Irms, Q, pct, limits: lim, ok: !fails.length, fails };
}

/**
 * Izgara araması: aday (hn × Qeff kademeleri) her biri için evaluate(F) çağrılır; uygun (ok) adaylar içinden en küçük
 * hedef değeri (ör. THDv) seçilir. evaluate: (F) → {ok: boolean, score: number, …}. Hesap işçide de çalışabilir (src/net/harmops.js).
 * @returns {{best, rows: object[]}}
 */
export function gridSearch(base, { hnList = TUNED_HN, Qlist = [], type = 'tuned' } = {}, evaluate) {
  const rows = [];
  for (const hn of hnList) for (const Qeff of Qlist) {
    const F = designFilter({ ...base, type, hn, p: null, Qeff });
    if (!F.ok) continue;
    let r;
    try { r = evaluate(F) || {}; } catch (err) { r = { ok: false, error: String(err?.message || err) }; }
    rows.push({ hn, Qeff, F, ...r });
  }
  const ok = rows.filter((r) => r.ok && Number.isFinite(r.score));
  ok.sort((a, b) => a.score - b.score || a.Qeff - b.Qeff);
  return { best: ok[0] || null, rows };
}

/** Düz şönt tanımı (harmflow şönt elemanı) — {Xc, XL, R} faz başına (yıldız eşdeğeri) */
export const filterShunt = (F) => ({ Xc: F.Xc, XL: F.XL || 0, R: F.R || 0 });
