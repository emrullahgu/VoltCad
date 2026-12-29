// Sabit akü boyutlandırma — görev çevrimi (duty cycle) yöntemi — saf mantık, DOM yok.
// Kurşun-asit: IEEE Std 485 · Nikel-kadmiyum: IEEE Std 1115 (aynı bölüm yöntemi, farklı tipik katsayılar).
// Arayüz: src/ext/dcsys.js (AKUBOYUT) · Belge: docs/features/dcsys.md
//
// Yöntem (yeniden türetilmiş; standart metni ve tabloları kopyalanmamıştır):
//   Görev çevrimi ardışık periyotlardan oluşur: periyot p'de akım Ap [A], süre Mp [dk].
//   Bölüm s (ilk s periyot) için gereken anma kapasitesi:
//       Fs = Σ_{p=1..s} (Ap − Ap−1) · Kt(Tp,s),   A0 = 0,   Tp,s = Σ_{q=p..s} Mq   (periyot p başından bölüm s sonuna süre)
//   Kt(t) = C / I(t): kapasite oranı çarpanı [h] — referans hücrenin anma kapasitesi C [Ah] bölü bitiş gerilimine t sürede
//   boşalabildiği sabit akım I(t) [A]. Aynı ailedeki hücrelerde Kt aynıdır; akımlar kapasiteyle orantılıdır.
//   Rastgele (kısa süreli, çevrimin herhangi bir anında olabilecek) yük: FR = AR · Kt(MR); en büyük bölüme eklenir.
//   F = max(Fs) + FR  (düzeltilmemiş boyut)
//   Gereken anma kapasitesi  C = F · Tt · DM · AF
//       Tt: sıcaklık düzeltme çarpanı (en düşük elektrolit sıcaklığında; 25 °C üstünde 1 — kazanç alınmaz)
//       DM: tasarım payı (ör. 1,10–1,15; proje kabulü)
//       AF: yaşlanma çarpanı (ör. 1,25 — ömür sonunda %80 kapasite ölçütü; proje kabulü)
//   Kt tablosu üretici verisidir ve KULLANICI TARAFINDAN GİRİLİR. Girilmezse aşağıdaki kurgusal Peukert eğrisi kullanılır
//   ve sonuç "kurgusal tipik eğri" etiketi taşır (ön boyutlandırma).
//
//   Hücre sayısı: n = ⌊Umax / Ucell,max⌋ (şarj/eşitleme gerilimi sistemin üst sınırını aşmamalı);
//   bitiş gerilimi Uend = Umin / n (hücre başına; kimyaya göre alt sınırla karşılaştırılır).
import { t, numIn } from '../i18n.js';

/** Kimya profilleri — TİPİK değerler (üretici verisi değildir; proje/üretici verisiyle değiştirilmelidir) */
export const CHEMS = {
  'PbA-V': { label: t('Kurşun-asit, açık tip (vented)'), std: 'IEEE Std 485', Vnom: 2.0, Vfloat: 2.23, Vmax: 2.33, VendMin: 1.75, Vend: 1.81, peukert: 1.25, Href: 8, AF: 1.25, DM: 1.10, kT: 0.011, IgasFloat: 5, IgasBoost: 20 },
  'PbA-VRLA': { label: t('Kurşun-asit, valf ayarlı (VRLA)'), std: 'IEEE Std 485', Vnom: 2.0, Vfloat: 2.27, Vmax: 2.35, VendMin: 1.75, Vend: 1.80, peukert: 1.2, Href: 10, AF: 1.25, DM: 1.10, kT: 0.011, IgasFloat: 1, IgasBoost: 8 },
  NiCd: { label: 'Nikel-kadmiyum (Ni-Cd)', std: 'IEEE Std 1115', Vnom: 1.2, Vfloat: 1.42, Vmax: 1.55, VendMin: 1.0, Vend: 1.10, peukert: 1.08, Href: 5, AF: 1.25, DM: 1.10, kT: 0.006, IgasFloat: 5, IgasBoost: 50 },
};
export const CHEM_KEYS = Object.keys(CHEMS);
export const BATTERY_REF = {
  'PbA-V': t('IEEE Std 485 (kurşun-asit) görev çevrimi yöntemi'),
  'PbA-VRLA': t('IEEE Std 485 (kurşun-asit) görev çevrimi yöntemi'),
  NiCd: t('IEEE Std 1115 (Ni-Cd) görev çevrimi yöntemi'),
  note: t('Kt tablosu, sıcaklık çarpanı, tasarım payı ve yaşlanma çarpanı üretici verisi / proje kabulüdür.'),
};

const numOr = (v, d = null) => (v === '' || v == null || !Number.isFinite(+v) ? d : +v);
/** Dolu ama okunamayan alanların hata iletileri: sessizce varsayılana dönerse (ör. Tt → 1) akü küçük seçilir. fields: [alan, görünen ad][] */
export const unreadable = (p, fields) => fields.filter(([k]) => p?.[k] != null && p[k] !== '' && !Number.isFinite(+p[k])).map(([k, field]) => t('{field}: okunamayan değer ("{v}")', { field, v: String(p[k]) }));

/**
 * Kurgusal tipik boşalma eğrisi (Peukert): I(t) = C/H · (H/t)^(1/k), t dakika → h. Ön boyutlandırma içindir;
 * kısa sürelerde (< 15 dk) gerçek hücrelerden sapabilir. Tablo biçiminde döner: [[t_dk, I_A]].
 */
export function peukertTable(chem = 'PbA-VRLA', C = 100, H = null) {
  const ch = CHEMS[chem] || CHEMS['PbA-VRLA'];
  const Hh = numOr(H, ch.Href), k = ch.peukert;
  return [1, 5, 15, 30, 60, 120, 180, 300, 480, 600, 1200].map((t) => [t, +((C / Hh) * Math.pow(Hh / (t / 60), 1 / k)).toFixed(3)]);
}

/**
 * Boşalma tablosundan Kt(t) işlevi. Tablo: [[t_dk, I_A]] (bitiş gerilimine kadar sabit akım); C: tablonun ait olduğu
 * hücrenin anma kapasitesi [Ah]. log–log doğrusal ara değer; tablo dışı: uçtan log–log uzatma ve uyarı.
 * @returns {{kt: (t_dk) => number, warn: Set<string>, rows}}
 */
export function ktFunction(table, C) {
  const rows = (table || []).map(([t, I]) => [numOr(t), numOr(I)]).filter(([t, I]) => t > 0 && I > 0).sort((a, b) => a[0] - b[0]);
  const warn = new Set();
  if (rows.length < 2 || !(C > 0)) throw new Error(t('Kt için en az iki noktalı boşalma tablosu ve anma kapasitesi gerekli'));
  const dup = rows.find((r, j) => j && r[0] === rows[j - 1][0]); // ara değer sıfıra bölünür, gereken kapasite −∞ çıkardı
  if (dup) throw new Error(t('Boşalma tablosunda {t} dk birden çok kez yazılmış: her süre bir kez girilmeli', { t: dup[0] }));
  for (let j = 1; j < rows.length; j++) if (rows[j][1] > rows[j - 1][1] + 1e-12) warn.add(t('Boşalma tablosunda akım süreyle artıyor (tablo denetlenmeli)'));
  const lt = rows.map((r) => Math.log(r[0])), li = rows.map((r) => Math.log(r[1]));
  const I = (tm) => {
    const x = Math.log(tm);
    let j = 0;
    if (x <= lt[0]) { j = 0; if (x < lt[0] - 1e-12) warn.add(t('{t} dk tablonun en kısa süresinden ({rows} dk) küçük: uzatıldı', { t: tm, rows: rows[0][0] })); }
    else if (x >= lt[lt.length - 1]) { j = lt.length - 2; if (x > lt[lt.length - 1] + 1e-12) warn.add(t('{t} dk tablonun en uzun süresinden ({rows} dk) büyük: uzatıldı', { t: tm, rows: rows[rows.length - 1][0] })); }
    else while (j < lt.length - 2 && x > lt[j + 1]) j++;
    const s = (li[j + 1] - li[j]) / (lt[j + 1] - lt[j]);
    return Math.exp(li[j] + s * (x - lt[j]));
  };
  return { kt: (t) => C / I(t), I, warn, rows };
}

/**
 * Üretici tablosundan Kt sınırları: tablo aralığının dışına uzatma yapılmaz. Kt süreyle artar; bu yüzden
 *   t < ilk süre: 0 < Kt ≤ Kt(ilk)   ·   t > son süre: Kt ≥ Kt(son), üst sınır bilinmez.
 * dutyCycleSections'a verilen kt(t, dA) işlevleri ΔA'nın işaretine göre seçer: ust → F'nin üst sınırı, alt → alt sınırı.
 * Son süreden uzunda uçtaki değer (kırpma) yalnız alt sınırdır: F = Σ Ap · (Kt(Tp) − Kt(Tp+1)) ve her fark kırpmayla küçülür.
 */
export function ktBounds(K) {
  const ilk = K.rows[0][0], son = K.rows[K.rows.length - 1][0];
  const kt = (tm) => K.kt(Math.min(Math.max(tm, ilk), son));
  return {
    kt, ilk, son, kisa: (tm) => tm < ilk * (1 - 1e-12), uzun: (tm) => tm > son * (1 + 1e-12),
    ust: (tm, dA) => (tm < ilk * (1 - 1e-12) && dA < 0 ? 0 : kt(tm)),
    alt: (tm, dA) => (tm < ilk * (1 - 1e-12) && !(dA < 0) ? 0 : kt(tm)),
  };
}

/**
 * Hücre sayısı ve hücre başına bitiş gerilimi.
 * @param {{chem, Umax_V, Umin_V, Vcell_max?, n?}} p  n verilirse yalnız denetlenir
 */
export function cellCount(p = {}) {
  const ch = CHEMS[p.chem] || CHEMS['PbA-VRLA'];
  const Umax = numOr(p.Umax_V), Umin = numOr(p.Umin_V), Vmax = numOr(p.Vcell_max, ch.Vmax);
  const errors = [], warnings = [];
  if (!(Umax > 0) || !(Umin > 0) || Umin >= Umax) { errors.push(t('Sistem gerilim aralığı (Umin < Umax) girilmeli')); return { ok: false, errors, warnings }; }
  let n = Math.round(numOr(p.n, 0));
  const auto = !(n > 0);
  if (auto) n = Math.floor(Umax / Vmax + 1e-9);
  if (!(n > 0)) { errors.push(t('Hücre sayısı sıfır çıktı')); return { ok: false, errors, warnings }; }
  const Vend = Umin / n;
  if (Vend < ch.VendMin - 1e-9) warnings.push(t('Hücre başına bitiş gerilimi {Vend} V < {VendMin} V ({label} tipik alt sınırı): hücre sayısını azaltın ya da Umin\'i yükseltin', { Vend: numIn(t, Vend, 3), VendMin: numIn(t, ch.VendMin), label: ch.label }));
  if (n * Vmax > Umax + 1e-9) warnings.push(t('Şarj/eşitleme gerilimi n·Ucell,max = {n} V > Umax = {Umax} V', { n: numIn(t, (n * Vmax), 1), Umax: numIn(t, Umax) }));
  return { ok: true, n, Vend, Vfloat_sys: n * ch.Vfloat, Vmax_sys: n * Vmax, Vnom_sys: n * ch.Vnom, auto, errors, warnings };
}

/**
 * Sıcaklık düzeltme çarpanı Tt (≥ 1). Elle verilirse o; yoksa tipik doğrusal kapasite katsayısıyla
 * Tt = 1 / (1 − kT · (25 − T)) (T < 25 °C), T ≥ 25 °C → 1. Kurşun-asitte kT = %1,1/K: 0…20 °C'de yaygın yayımlanan çarpanlara
 * (10 °C'de ≈ 1,19; 0 °C'de ≈ 1,38) %1 içinde uyar. (Kabul; üretici / standart tablo değeri tercih edilmeli.)
 */
export function tempFactor({ chem = 'PbA-VRLA', T_C = 25, Tt = null, kT = null } = {}) {
  const user = numOr(Tt);
  if (user > 0) return { Tt: user, src: 'girdi' };
  const ch = CHEMS[chem] || CHEMS['PbA-VRLA'];
  const T = numOr(T_C, 25), k = numOr(kT, ch.kT);
  if (T >= 25) return { Tt: 1, src: t('T ≥ 25 °C (kazanç alınmaz)') };
  const d = 1 - k * (25 - T);
  return { Tt: d > 0.2 ? 1 / d : 5, src: t('tipik katsayı {k} %/K (kabul)', { k: numIn(t, k * 100, 1) }) };
}

/**
 * Görev çevrimi bölüm hesabı.
 * @param {{A: number, M: number}[]} periods  akım [A], süre [dk]
 * @param {(t_dk, dA?) => number} kt
 * @param {{A, M}|null} random
 * @returns {{sections: {s, rows, F}[], Fmax, sMax, FR, F}}
 */
export function dutyCycleSections(periods, kt, random = null) {
  const P = periods.map((x) => ({ A: +x.A, M: +x.M }));
  const sections = [];
  for (let s = 1; s <= P.length; s++) {
    const rows = [];
    let F = 0;
    for (let p = 1; p <= s; p++) {
      const dA = P[p - 1].A - (p > 1 ? P[p - 2].A : 0);
      let T = 0;
      for (let q = p; q <= s; q++) T += P[q - 1].M;
      const K = kt(T, dA);
      const v = dA * K;
      F += v;
      rows.push({ p, dA, T, Kt: K, v });
    }
    // bölümün son periyodundan sonra akım artıyorsa bu bölüm belirleyici olamaz (IEEE 485 notu) — yine de hesaplanır
    const skip = s < P.length && P[s].A > P[s - 1].A;
    sections.push({ s, rows, F, skip });
  }
  let Fmax = -Infinity, sMax = 0;
  for (const x of sections) if (x.F > Fmax) { Fmax = x.F; sMax = x.s; }
  let FR = 0;
  if (random && +random.A > 0 && +random.M > 0) FR = +random.A * kt(+random.M, +random.A);
  return { sections, Fmax, sMax, FR, F: Fmax + FR };
}

/**
 * Akü boyutlandırma (IEEE 485 / IEEE 1115 görev çevrimi).
 * @param {{chem, periods: {A, M, label?}[], random?: {A, M}, table?: [t, I][], Cref_Ah?, Href_h?, T_C?, Tt?, DM?, AF?,
 *          sizes?: number[], Umax_V?, Umin_V?, n?, tableVend_V?}} p
 *   table + Cref_Ah: referans hücrenin boşalma tablosu (üretici verisi); yoksa kurgusal Peukert eğrisi.
 *   sizes: seçilebilecek anma kapasiteleri [Ah] (katalogdan); gereken değerin üstündeki en küçüğü önerilir.
 *   tableVend_V: tablonun geçerli olduğu bitiş gerilimi [V/hücre] (null: bilinmiyor; undefined: denetlenmez).
 * Dönüş: C; sinir '≥' (en az) | '≤' (en çok) | '≈' (yönü bilinmiyor) | null; Cmin / Cmax: kapasitenin bilinen sınırları (null: yok).
 */
export function sizeBattery(p = {}) {
  const errors = [], warnings = [];
  const chem = CHEMS[p.chem] ? p.chem : 'PbA-VRLA';
  const ch = CHEMS[chem];
  const periods = (p.periods || []).filter((x) => x && numOr(x.M) > 0 && numOr(x.A) != null);
  if (!periods.length) errors.push(t('Görev çevriminde en az bir periyot (akım, süre > 0) olmalı'));
  // akımı girilmiş ama süresi geçersiz periyot sessizce atlanırsa akü küçük seçilir
  const bad = (p.periods || []).findIndex((x) => x && ((numOr(x.A) > 0 && !(numOr(x.M) > 0)) || (numOr(x.M) > 0 && numOr(x.A) == null) || (x.A != null && x.A !== '' && numOr(x.A) == null)));
  if (bad >= 0) errors.push(t('{n}. periyot: akım ve süre birlikte girilmeli (süre > 0)', { n: bad + 1 }));
  if (p.random && numOr(p.random.A) > 0 && !(numOr(p.random.M) > 0)) errors.push(t('Rastgele yükün süresi pozitif olmalı'));
  if (p.random && numOr(p.random.A) < 0) errors.push(t('Rastgele yükün akımı negatif olamaz'));
  if (numOr(p.DM, 1) <= 0 || numOr(p.AF, 1) <= 0 || numOr(p.Tt, 1) <= 0) errors.push(t('Tasarım payı, yaşlanma ve sıcaklık çarpanları pozitif olmalı'));
  errors.push(...unreadable(p, [['DM', 'DM'], ['AF', 'AF'], ['Tt', 'Tt'], ['T_C', 'T [°C]'], ['Cref_Ah', 'C [Ah]'], ['Href_h', 'H [h]']]), ...unreadable(p.random, [['A', t('Rastgele yük [A]')]]));
  if (periods.some((x) => +x.A < 0)) errors.push(t('Periyot akımları negatif olamaz'));
  let K;
  const userTable = Array.isArray(p.table) && p.table.length >= 2;
  const Cref = numOr(p.Cref_Ah, 100);
  try { K = ktFunction(userTable ? p.table : peukertTable(chem, Cref, p.Href_h), Cref); } catch (e) { errors.push(e.message); }
  if (errors.length) return { ok: false, errors, warnings, chem };
  if (!userTable) warnings.push(t('Boşalma tablosu girilmedi: kurgusal tipik Peukert eğrisi kullanıldı (ön boyutlandırma; üretici tablosunu girin)'));
  const cells = p.Umax_V != null && p.Umin_V != null ? cellCount({ chem, Umax_V: p.Umax_V, Umin_V: p.Umin_V, n: p.n, Vcell_max: p.Vcell_max }) : null;
  // tablo yalnız kendi süre aralığında ve bitiş geriliminde geçerlidir; dışında kapasite sınırıyla (en az / en çok) verilir
  const sup = userTable ? ktBounds(K) : null;
  const dc = dutyCycleSections(periods, sup ? sup.ust : K.kt, p.random || null);
  const dcAlt = sup ? dutyCycleSections(periods, sup.alt, p.random || null) : dc;
  const unverified = [];
  let altVar = true, ustVar = true;
  if (sup) {
    const sureler = [...dc.sections.flatMap((s) => s.rows.map((r) => r.T)), ...(dc.FR > 0 ? [+p.random.M] : [])];
    const uzun = sureler.filter(sup.uzun), kisa = sureler.filter(sup.kisa);
    if (uzun.length) { ustVar = false; unverified.push(t('Boşalma tablosu {son} dk ile bitiyor, görev çevrimi {t} dk istiyor: tablo uzatılmadı, gereken kapasitenin üst sınırı bilinmiyor', { son: sup.son, t: Math.max(...uzun) })); }
    if (kisa.length) warnings.push(t('Boşalma tablosu {ilk} dk ile başlıyor, {t} dk için {ilk} dk değeri kullanıldı (güvenli yön; tablo uzatılmadı)', { ilk: sup.ilk, t: Math.min(...kisa) }));
    if (p.tableVend_V !== undefined) {
      const Vt = numOr(p.tableVend_V), Vg = cells?.ok ? cells.Vend : null;
      if (!(Vt > 0) || !(Vg > 0)) unverified.push(t('Boşalma tablosunun bitiş gerilimi bilinmiyor: tablonun gereken bitiş gerilimine uygunluğu KONTROL EDİLEMEDİ'));
      else if (Vg > Vt + 5e-4) { ustVar = false; unverified.push(t('Boşalma tablosu {Vt} V/hücre bitiş gerilimi içindir, sistem {Vg} V/hücre istiyor: gereken kapasite daha büyüktür — bu bitiş geriliminin tablosunu kullanın', { Vt: numIn(t, Vt), Vg: numIn(t, Vg, 3) })); warnings.push(t('{Vt} V/hücre tablosu {n} hücreyle en çok Umin = {U} V için geçerlidir: yükler buna izin veriyorsa Umin [V] alanına bu değeri girin', { Vt: numIn(t, Vt), n: cells.n, U: Math.floor(cells.n * Vt * 10 + 1e-6) / 10 })); }
      else if (Vg < Vt - 5e-4) { altVar = false; warnings.push(t('Boşalma tablosu {Vt} V/hücre bitiş gerilimi içindir, sistem {Vg} V/hücreye izin veriyor: gereken kapasite en çok hesaplanan kadardır', { Vt: numIn(t, Vt), Vg: numIn(t, Vg, 3) })); }
    }
  }
  const T = tempFactor({ chem, T_C: p.T_C, Tt: p.Tt });
  if (!(numOr(p.Tt) > 0) && numOr(p.T_C, 25) < -5) warnings.push(t('T = {T} °C: tipik doğrusal sıcaklık katsayısı −5 °C altında geçerli sayılmaz — üreticinin Tt çarpanını girin', { T: p.T_C }));
  const DM = numOr(p.DM, ch.DM), AF = numOr(p.AF, ch.AF);
  if (DM < 1) warnings.push(t('Tasarım payı 1\'den küçük'));
  if (AF < 1) warnings.push(t('Yaşlanma çarpanı 1\'den küçük'));
  const carpan = T.Tt * DM * AF;
  const Cmax = ustVar ? dc.F * carpan : null, Cmin = altVar && dcAlt.F > 0 ? dcAlt.F * carpan : null;
  const sinir = Cmax != null ? (Cmin != null && Cmax - Cmin <= 1e-9 * Cmax ? null : '≤') : Cmin != null ? '≥' : '≈';
  const esas = sinir === '≥' ? dcAlt : dc; // yazılan bölümler ve F, yazılan C'nin dayanağıdır
  const C = esas.F * carpan;
  for (const w of K.warn) warnings.push(w);
  const sizes = (p.sizes || []).map(Number).filter((x) => x > 0).sort((a, b) => a - b);
  const pick = Cmax == null ? null : sizes.find((x) => x >= C - 1e-9) ?? null; // yalnız alt sınır biliniyorsa boyut önerilmez
  if (sizes.length && pick == null && (Cmax != null || (Cmin ?? 0) > sizes[sizes.length - 1])) warnings.push(t('Listede {C} Ah karşılayan boyut yok: paralel dizi gerekir', { C: numIn(t, C, 0) }));
  if (cells?.warnings) warnings.push(...cells.warnings);
  const totalAh = periods.reduce((s, x) => s + (+x.A * +x.M) / 60, 0) + (p.random ? (+p.random.A || 0) * (+p.random.M || 0) / 60 : 0);
  return {
    ok: true, errors, warnings, chem, chemLabel: ch.label, std: ch.std, userTable, Cref,
    periods, sections: esas.sections, Fmax: esas.Fmax, sMax: esas.sMax, FR: esas.FR, F: esas.F,
    Tt: T.Tt, TtSrc: T.src, DM, AF, C, sinir, Cmin, Cmax, unverified, pick, sizes, cells, totalAh,
  };
}
