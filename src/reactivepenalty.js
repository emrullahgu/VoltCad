// Reaktif enerji ceza hesaplayıcısı (Ü8A): fatura verisinden endüktif / kapasitif oran, sınır aşımı, reaktif bedel tahmini ve
// kompanzasyon önerisi (src/compensation.js ile aynı bağıntılar). Saf mantık (DOM yok); arayüz src/ext/reactivepenalty.js,
// PDF yönetici raporu buildReactivePdf. Belge: docs/features/reactivepenalty.md
//
// ÖNEMLİ: Sınırlar, bedellendirme kuralı ve birim fiyatlar DEĞİŞTİRİLEBİLİR TABLODUR ve "doğrulanmalı" işaretlidir. Varsayılanlar
// EPDK tüketici mevzuatında yaygın olarak uygulanan değerlerdir (50 kVA ve üstü endüktif %20 / kapasitif %15, 50 kVA altı %33 / %20; sınır aşılınca dönemin TÜM reaktif
// enerjisi bedellenir); yürürlükteki yönetmelik, EPDK tarife tabloları ve dağıtım şirketinin uygulamasıyla doğrulanmalıdır.
// Birim fiyat (TL/kvarh) varsayılan tabloda BOŞTUR: fiyat faturadan ya da yürürlükteki tarife tablosundan girilir; uydurma
// fiyat verilmez. Fiyat yoksa tutar hesaplanmaz, yalnız bedellenecek kvarh gösterilir.

import { tanOf, requiredQc, stepPlan, cosForRatio, REACTIVE_LIMITS, STEP_MAX } from './compensation.js';
import { PdfDoc } from './pdfdoc.js';
import { tOut, tnOut, N_, fmtNumOut, numLocale, getOutLang, tcOut, brokenDigits } from './i18n.js';
import { pctOut, dateOut, todayIso } from './i18nout.js';
import { alanDenetimi, kararMetni } from './karar.js';
import { csvRow, csvDec } from './csvout.js';
import { parseCsv } from './prices.js';

export const TABLE_SCHEMA = 'voltcad.reaktifceza/1';
export const BILLING = ['all', 'excess'];
export const BILLING_LABEL = { all: N_('Sınır aşılırsa dönemin tüm reaktif enerjisi'), excess: N_('Yalnız sınırı aşan kısım') };

/** Varsayılan tablo ("doğrulanmalı"): sınırlar, bedellendirme kuralı, abone grupları (fiyatlar boş) */
export const DEFAULT_TABLE = Object.freeze({
  schema: TABLE_SCHEMA,
  name: N_('EPDK reaktif enerji sınırları (varsayılan)'),
  verified: false,
  source: N_('Elektrik Piyasası Tüketici Hizmetleri Yönetmeliği reaktif enerji hükümleri ve EPDK tarife tabloları — yürürlükteki metinle doğrulanmalı'),
  limits: Object.freeze({ ind: REACTIVE_LIMITS.ind, cap: REACTIVE_LIMITS.cap }),
  billing: 'all',
  groups: Object.freeze([
    // limits: null → tablonun genel sınırı; kurulu gücü 50 kVA altındaki kullanıcıya yaygın olarak ayrı (gevşek) sınır uygulanır
    Object.freeze({ key: 'ag', label: N_('AG abone, kurulu güç 50 kVA ve üstü'), limits: null, priceInd: null, priceCap: null }),
    Object.freeze({ key: 'ag50', label: N_('AG abone, kurulu güç 50 kVA altı'), limits: Object.freeze({ ind: 33, cap: 20 }), priceInd: null, priceCap: null }),
    Object.freeze({ key: 'og', label: N_('OG (orta gerilim) abone'), limits: null, priceInd: null, priceCap: null }),
  ]),
});

const fin = (v) => typeof v === 'number' ? Number.isFinite(v) : v !== '' && v != null && Number.isFinite(+v);
const numOr = (v, d = null) => (fin(v) ? +v : d);
const pos = (v, d = null) => (fin(v) && +v >= 0 ? +v : d);
const str = (v, max = 200) => String(v ?? '').slice(0, max);

const pct = (v, d) => { const x = pos(v); return x != null && x <= 100 ? x : d; };
/** Gruba uygulanan sınırlar (grubun kendi sınırı yoksa tablonun genel sınırı) */
export const limitsOf = (tb, g) => g?.limits || tb.limits;

/** Tablo doğrulama / normalleştirme (bilinmeyen alanlar atılır; geçersiz değer varsayılana döner) */
export function normalizeTable(o) {
  const src = o && typeof o === 'object' ? o : {};
  const D = DEFAULT_TABLE;
  const lim = src.limits && typeof src.limits === 'object' ? src.limits : {};
  // onay, kullanıcının gördüğü değerler içindir: geçersiz olduğu için varsayılana dönen değer doğrulanmış sayılmaz
  const bozuk = (o, f, ...ks) => !!o && ks.some((k) => o[k] !== undefined && !((o[k] === null || o[k] === '') && f === pos) && f(o[k]) == null);
  const degisti = bozuk(lim, pct, 'ind', 'cap') || (src.billing != null && !BILLING.includes(src.billing)) || (Array.isArray(src.groups) && src.groups.some((g) => bozuk(g?.limits, pct, 'ind', 'cap') || bozuk(g, pos, 'priceInd', 'priceCap')));
  const baseLim = { ind: pct(lim.ind, D.limits.ind), cap: pct(lim.cap, D.limits.cap) };
  const groups = (Array.isArray(src.groups) && src.groups.length ? src.groups : D.groups).slice(0, 20).map((g, i) => ({
    key: str(g?.key || `g${i + 1}`, 30).replace(/[^\w-]/g, '_') || `g${i + 1}`,
    label: str(g?.label || g?.key || `#${i + 1}`, 80),
    limits: g?.limits && typeof g.limits === 'object' ? { ind: pct(g.limits.ind, baseLim.ind), cap: pct(g.limits.cap, baseLim.cap) } : null,
    priceInd: pos(g?.priceInd),
    priceCap: pos(g?.priceCap),
  }));
  return {
    schema: TABLE_SCHEMA,
    name: str(src.name || D.name, 120),
    verified: (src.verified === true || src.dogrulandi === true) && !degisti,
    source: str(src.source ?? D.source, 400),
    limits: baseLim,
    billing: BILLING.includes(src.billing) ? src.billing : D.billing,
    groups,
  };
}
/** JSON metninden tablo (hata: Error) */
export function parseTable(text) {
  let o;
  try { o = JSON.parse(String(text)); } catch (err) { throw new Error(`JSON: ${err.message}`); }
  if (!o || typeof o !== 'object' || Array.isArray(o)) throw new Error('JSON');
  return normalizeTable(o);
}
export const tableText = (tb) => JSON.stringify(normalizeTable(tb), null, 2) + '\n';

/** Fatura dönemi satırı: {period, Wa kWh, Wri kvarh, Wrc kvarh, priceInd?, priceCap? TL/kvarh, hours?, peakKw?} */
export function normalizeInvoice(r, i = 0) {
  const o = r && typeof r === 'object' ? r : {};
  return {
    period: str(o.period || `#${i + 1}`, 40),
    Wa: pos(o.Wa), Wri: pos(o.Wri), Wrc: pos(o.Wrc), // null: okuma girilmedi (0 değildir)
    priceInd: pos(o.priceInd), priceCap: pos(o.priceCap),
    hours: pos(o.hours), peakKw: pos(o.peakKw),
  };
}

/**
 * Ondalık virgül / nokta ve binlik ayırıcı toleranslı sayı (tr-TR öncelikli).
 * Tek virgül her zaman ondalıktır ("845,250" = 845,25); virgül ancak birden çok grupta ya da ardından ondalık nokta gelirse binliktir.
 * Tek noktalı üç hane ("1.234") varsayılan olarak binliktir; loneDot: 'decimal' (fiyat sütunları) ondalık okur. Baştaki "0" grubu
 * hiçbir zaman binlik sayılmaz ("0.850" = 0,85).
 */
export function parseLooseNum(s, { loneDot = 'thousands' } = {}) {
  let x = String(s ?? '').trim().replace(/\s|\u00a0/g, '');
  if (!x || brokenDigits(String(s))) return null; // "1 2" 12 değildir
  if (/^-?[1-9]\d{0,2}\.\d{3}$/.test(x)) { if (loneDot !== 'decimal') x = x.replace('.', ''); }
  else if (/^-?[1-9]\d{0,2}(\.\d{3})+(,\d+)?$/.test(x)) x = x.replace(/\./g, '').replace(',', '.');
  else if (/^-?[1-9]\d{0,2}(,\d{3}){2,}$/.test(x) || /^-?[1-9]\d{0,2}(,\d{3})+\.\d+$/.test(x)) x = x.replace(/,/g, '');
  else x = x.replace(',', '.');
  return Number.isFinite(+x) ? +x : null;
}

/**
 * Fatura tablosu metni (CSV / TSV / yapıştırılan Excel aralığı). Sütunlar: dönem; aktif kWh; endüktif kvarh; kapasitif kvarh;
 * [endüktif birim fiyat; kapasitif birim fiyat; çalışma saati; demant kW]. Başlık satırı (sayı olmayan) atlanır.
 * Baştaki boş hücre (dönem adı yok) sütun olarak korunur. ambiguous: ayırıcısı iki türlü okunabilen (tek ayırıcı + üç hane;
 * "1.234" binlik, "845,250" ondalık okundu) enerji / saat / demant değeri sayısı — arayüz kontrol etmesini ister.
 * Tırnaklı hücre ("1,50") tek sütundur. bad: sütunları kaymış (virgül ayraçlı metinde başlıktan, her durumda 8'den çok sütun) ya da isteğe bağlı değeri okunamayan
 * satır numaraları; bu satırlar alınmaz. skipped bunları da sayar.
 * @returns {{rows: object[], skipped: number, ambiguous: number, bad: number[]}}
 */
export function parseInvoiceText(text) {
  const lines = String(text ?? '').replace(/^\ufeff/, '').split(/\r?\n/);
  const rows = [], bad = [];
  let skipped = 0, ambiguous = 0, enCok = 8;
  for (const [li, ln] of lines.entries()) {
    if (!ln.trim() || /^sep=.\s*$/i.test(ln)) continue;
    const tl = ln.replace(/"(?:[^"]|"")*"/g, '').trim(); // tırnak içindeki ayraç sayılmaz; // ayraç kırpılmış metinden seçilir, sütunlar kırpılmamış satırdan bölünür (boş dönem hücresi kaymasın)
    const sep = tl.includes('\t') ? '\t' : tl.includes(';') ? ';' : ln.startsWith('\t') ? '\t' : ',';
    const c = (parseCsv(ln, sep)[0] || []).map((x) => x.trim());
    while (c.length && !c.at(-1)) c.pop(); // sondaki boş hücreler
    const isPrice = (i) => i === 3 || i === 4;
    const n = c.slice(1).map((x, i) => parseLooseNum(x, { loneDot: isPrice(i) ? 'decimal' : 'thousands' }));
    if (c.length < 3 || n[0] == null || n[1] == null) { skipped++; if (!rows.length && c.length > 2 && n.every((x) => x == null)) enCok = Math.min(8, c.length); continue; }
    // fazla sütun (ondalık virgül ayraç sanılmış) ya da okunamayan fiyat / saat / demant: kaymış değerle hesap yapılmaz
    if (c.length > (sep === ',' ? enCok : 8) || c.slice(3, 8).some((x, i) => x && !/^[-–—]$/.test(x) && (n[i + 2] == null || n[i + 2] < 0))) { skipped++; bad.push(li + 1); continue; }
    ambiguous += c.slice(1, 8).filter((x, i) => !isPrice(i) && /^[1-9]\d{0,2}[.,]\d{3}$/.test(x)).length;
    rows.push(normalizeInvoice({ period: c[0], Wa: n[0], Wri: n[1], Wrc: n[2], priceInd: n[3], priceCap: n[4], hours: n[5], peakKw: n[6] }, rows.length));
  }
  return { rows, skipped, ambiguous, bad };
}

const groupOf = (tb, key) => tb.groups.find((g) => g.key === key) || tb.groups[0] || { key: '', label: '', priceInd: null, priceCap: null };

/** Bir dönemin oran, aşım ve bedel hesabı */
export function periodResult(row, table = DEFAULT_TABLE, groupKey = null) {
  const tb = normalizeTable(table), g = groupOf(tb, groupKey), L = limitsOf(tb, g);
  const r = normalizeInvoice(row);
  if (!(r.Wa > 0)) return { ...r, valid: false, ri: null, rc: null, exInd: false, exCap: false, billInd: 0, billCap: 0, costInd: null, costCap: null, cost: null, missingPrice: false, missingReading: r.Wri > 0 || r.Wrc > 0 };
  const ri = r.Wri == null ? null : (100 * r.Wri) / r.Wa, rc = r.Wrc == null ? null : (100 * r.Wrc) / r.Wa;
  const exInd = ri > L.ind + 1e-9, exCap = rc > L.cap + 1e-9;
  const bill = (W, ex, lim) => (!ex ? 0 : tb.billing === 'excess' ? Math.max(0, W - (lim / 100) * r.Wa) : W);
  const billInd = bill(r.Wri, exInd, L.ind), billCap = bill(r.Wrc, exCap, L.cap);
  const pI = r.priceInd ?? g.priceInd, pC = r.priceCap ?? g.priceCap;
  const costInd = billInd > 0 ? (pI != null ? billInd * pI : null) : 0;
  const costCap = billCap > 0 ? (pC != null ? billCap * pC : null) : 0;
  const missingPrice = costInd == null || costCap == null;
  return { ...r, valid: true, ri, rc, exInd, exCap, billInd, billCap, priceIndUsed: pI, priceCapUsed: pC, costInd, costCap, cost: missingPrice ? null : costInd + costCap, missingPrice, missingReading: ri == null || rc == null, cosAvg: ri == null ? null : cosForRatio(ri) };
}

/** Önerinin varsayılan parametreleri */
export const SIZING_DEFAULTS = Object.freeze({
  targetCos: 0.99, // hedef cos φ (endüktif oran = 100·tanφ; 0,99 → %14,2: %20 sınırına kademe ve yük değişimi payı)
  hoursPerPeriod: 720, // dönem başına çalışma saati (fatura satırında yoksa); ortalama güç P = Wa / saat
  margin: 1.25, // ortalama güçten kurulu kompanzasyon gücüne pay (yük değişkenliği; demant girilmişse kullanılmaz)
  steps: 6, pattern: '1:2:2', round: 2.5,
  costPerKvar: null, // yatırım birim maliyeti (TL/kvar), geri ödeme için; boşsa hesaplanmaz
});

/** Hedef cos φ alt sınırı: endüktif oran sınırının %90'ını sağlayan cos φ (yukarı yuvarlanır); altındaki hedefle ceza sürer ya da pay kalmaz */
export const minTargetCos = (limInd) => Math.min(1, Math.ceil(cosForRatio(0.9 * limInd) * 1000 - 1e-9) / 1000);

/**
 * Faturaların analizi ve kompanzasyon önerisi.
 * @param {{rows: object[], table?: object, group?: string, sizing?: object}} o
 */
export function analyzeReactive({ rows = [], table = DEFAULT_TABLE, group = null, sizing = {} } = {}) {
  const tb = normalizeTable(table), g = groupOf(tb, group), L = limitsOf(tb, g);
  const S = { ...SIZING_DEFAULTS, ...Object.fromEntries(Object.entries(sizing || {}).filter(([, v]) => v !== '' && v != null)) };
  const askedCos = Math.min(0.9999, Math.max(0.8, numOr(S.targetCos, SIZING_DEFAULTS.targetCos)));
  // hedef uygulanan sınırdan gevşekse boyutlandırma sınırı sağlayan hedefle yapılır (yoksa önerilen panoyla ceza sürer)
  const targetCos = Math.max(askedCos, minTargetCos(L.ind));
  const hoursDef = +S.hoursPerPeriod > 0 ? +S.hoursPerPeriod : SIZING_DEFAULTS.hoursPerPeriod;
  const marginK = +S.margin > 0 ? +S.margin : SIZING_DEFAULTS.margin;
  // boş okuma 0 kWh, eksi sınır %20 sayılmaz, alan adıyla bildirilir (girdi: çevirmen → iletiler). Olanaksız değerli dönem değerlendirilmez;
  // yalnız bir yönün okuması boşsa o yön bilinmez, öbür yöndeki aşım yine aşımdır
  const rawG = (table?.groups || []).find((x) => x?.key === g.key), rawL = rawG?.limits || table?.limits || {};
  const limErr = (T) => alanDenetimi([[rawL.ind, T('Sınır endüktif / kapasitif [%]'), 0, 100, { acik: true }], [rawL.cap, T('Sınır endüktif / kapasitif [%]'), 0, 100, { acik: true }]], T);
  const rowErr = (r, i, T, blank = false) => { const ad = normalizeInvoice(r, i).period, bos = { acik: true, bos: true }; return alanDenetimi([[r?.Wa, `${ad}, ${T('Aktif kWh')}`, 0, 1e12, { acik: true }], [r?.Wri, `${ad}, ${T('Endüktif kvarh')}`, 0, 1e12, { bos: blank }], [r?.Wrc, `${ad}, ${T('Kapasitif kvarh')}`, 0, 1e12, { bos: blank }],
    [r?.hours, `${ad}, ${T('Saat')}`, 0, 8784, bos], [r?.peakKw, `${ad}, ${T('Demant kW')}`, 0, 1e6, bos], [r?.priceInd, `${ad}, ${T('End. fiyat')}`, 0, 1e6, bos], [r?.priceCap, `${ad}, ${T('Kap. fiyat')}`, 0, 1e6, bos]], T); };
  const girdi = (T) => [...limErr(T), ...(rows || []).flatMap((r, i) => rowErr(r, i, T)),
    ...alanDenetimi([[rawG?.priceInd, T('End. fiyat'), 0, 1e6, { bos: true }], [rawG?.priceCap, T('Kap. fiyat'), 0, 1e6, { bos: true }], [sizing?.targetCos, T('Hedef cos φ'), 0.8, 1], [sizing?.hoursPerPeriod, T('Dönem çalışma saati'), 0, 8784, { acik: true }], [sizing?.margin, T('Ortalama güç payı (×)'), 0, 10, { acik: true }],
      [sizing?.steps, T('Kademe sayısı'), 1, STEP_MAX, { tam: true }], [sizing?.round, T('Birim adım yuvarlama [kvar]'), 0, 1000], [sizing?.costPerKvar, T(N_('Yatırım birim maliyeti')), 0, 1e6, { bos: true }]], T)];
  const limBad = limErr(tOut).length > 0;
  const periods = (rows || []).map((r, i) => { const p = periodResult(normalizeInvoice(r, i), tb, g.key); return limBad || rowErr(r, i, tOut, true).length ? { ...p, valid: false, ri: null, rc: null, exInd: false, exCap: false, billInd: 0, billCap: 0, cost: null, missingPrice: false } : p; });
  const valid = periods.filter((p) => p.valid);
  const sum = (k) => valid.reduce((a, p) => a + (+p[k] || 0), 0);
  const Wa = sum('Wa'), Wri = sum('Wri'), Wrc = sum('Wrc');
  const known = valid.filter((p) => p.cost != null);
  const penalty = known.reduce((a, p) => a + p.cost, 0);
  const missing = valid.filter((p) => p.missingPrice && (p.billInd > 0 || p.billCap > 0)).length;
  const exInd = valid.filter((p) => p.exInd).length, exCap = valid.filter((p) => p.exCap).length;
  const missingReadings = periods.filter((p) => p.missingReading).length, all = (k) => valid.every((p) => p[k] != null); // eksik okumalı ortalama olduğundan iyi görünür
  const inputErrors = limErr(tOut).length + (rows || []).reduce((a, r, i) => a + rowErr(r, i, tOut).length, 0);
  const totals = {
    n: valid.length, inputErrors, Wa, Wri, Wrc,
    ri: Wa > 0 && all('ri') ? (100 * Wri) / Wa : null, rc: Wa > 0 && all('rc') ? (100 * Wrc) / Wa : null, missingReadings,
    billInd: sum('billInd'), billCap: sum('billCap'),
    penalty, penaltyComplete: missing === 0 && missingReadings === 0 && inputErrors === 0, missingPricePeriods: missing,
    exInd, exCap, exAny: valid.filter((p) => p.exInd || p.exCap).length,
    annual: valid.length ? (penalty * 12) / valid.length : 0,
  };
  // ---- kompanzasyon önerisi (endüktif) ----
  const tan2 = tanOf(targetCos);
  const indNeeds = valid.map((p) => {
    const hours = p.hours || hoursDef;
    const Pavg = p.Wa / hours;
    const c1 = cosForRatio(p.ri);
    const P = p.peakKw > 0 ? p.peakKw : Pavg * marginK;
    const Qc = c1 < targetCos ? requiredQc(P, c1, targetCos) : 0;
    return { period: p.period, hours, Pavg, P, c1, Qc, fromPeak: p.peakKw > 0 };
  });
  const worst = indNeeds.reduce((m, x) => (x.Qc > (m?.Qc ?? -1) ? x : m), null);
  let ind = null;
  if (worst && worst.Qc > 1e-6) {
    const plan = stepPlan(worst.Qc, S.pattern, Math.min(STEP_MAX, Math.max(1, Math.round(+S.steps || SIZING_DEFAULTS.steps))), +S.round || 0);
    const invest = fin(S.costPerKvar) && +S.costPerKvar > 0 ? plan.total * +S.costPerKvar : null;
    const paybackMonths = invest != null && totals.penaltyComplete && totals.annual > 0 /* eksik bedelden süre çıkarılmaz */ ? (invest / totals.annual) * 12 : null;
    ind = {
      Qc: worst.Qc, period: worst.period, P: worst.P, Pavg: worst.Pavg, c1: worst.c1, c2: targetCos, ratioTarget: 100 * tan2, fromPeak: worst.fromPeak,
      plan, invest, paybackMonths,
      // kompanzasyon hesabını (Hesap sekmesi) açmak için girdi
      link: { P: +worst.P.toFixed(2), c1: +worst.c1.toFixed(3), c2: targetCos, n: plan.steps.length, pat: S.pattern, round: +S.round || 0, ind: L.ind, cap: L.cap, Wa: Wa || '', Wri: totals.ri == null ? '' : Wri, Wrc: totals.rc == null ? '' : Wrc },
    };
  }
  // ---- kapasitif aşım: aşırı kompanzasyon ----
  let cap = null;
  const capP = valid.filter((p) => p.exCap);
  if (capP.length) {
    const QL = Math.max(...capP.map((p) => (p.Wrc - (L.cap / 100) * p.Wa) / (p.hours || hoursDef)));
    cap = { periods: capP.map((p) => p.period), QLavg: Math.max(0, QL) };
  }
  const advice = [];
  if (!valid.length) advice.push('noData');
  if (exInd) advice.push('addComp');
  else if (ind) advice.push('marginComp');
  if (ind && targetCos > askedCos) advice.push('targetTooLow');
  if (cap) advice.push('reduceCap');
  if (exInd && exCap) advice.push('controller');
  if (missingReadings) advice.push('enterReading');
  if (missing) advice.push('enterPrice');
  if (!tb.verified) advice.push('verifyTable');
  return { table: tb, group: g, limits: L, sizing: S, periods, totals, ind, cap, advice, girdi };
}

export const ADVICE_TEXT = {
  noData: N_('Fatura verisi yok: en az bir dönem için aktif ve reaktif enerji girin.'),
  addComp: N_('Endüktif sınır aşılıyor: kompanzasyon panosu eklenmeli ya da mevcut pano büyütülmeli (önerilen güç ve kademe planı aşağıda).'),
  marginComp: N_('Endüktif oran sınırın altında, ancak hedef cos φ değerine göre pay az: kademe arızası ya da yük artışında sınır aşılabilir.'),
  targetTooLow: N_('Girilen hedef cos φ uygulanan endüktif sınır için düşük (pay bırakmıyor ya da ceza sürer): boyutlandırma, sınırın %90 değerini sağlayan daha yüksek hedefle yapıldı.'),
  reduceCap: N_('Kapasitif sınır aşılıyor (aşırı kompanzasyon): düşük yükte devrede kalan sabit kondansatörleri azaltın, rölenin kademe çıkış ayarını kontrol edin; gerekirse şönt reaktör ekleyin.'),
  controller: N_('Hem endüktif hem kapasitif aşım var: reaktif güç rölesi ayarları (hedef cos φ, C/k, gecikme) ve kademe kontaktörleri kontrol edilmeli.'),
  enterReading: N_('Bazı dönemlerde sayaç okuması girilmemiş: o dönemlerin oranı ve bedeli kontrol edilemedi; faturadaki değeri (0 ise 0) girin.'),
  enterPrice: N_('Bazı dönemlerde reaktif birim fiyat yok: tutar eksik hesaplandı; faturadaki birim fiyatı girin.'),
  verifyTable: N_('Sınırlar ve bedellendirme kuralı "doğrulanmalı" işaretli tablodan alındı: yürürlükteki EPDK düzenlemesi ve dağıtım şirketi uygulamasıyla doğrulayın.'),
};

/** Özet yargı: 'over' sınır aşıldı · 'unknown' eksik ya da geçersiz okuma / sınır var, "aşılmadı" denemez · 'ok' */
export const reactiveVerdict = (A) => (A.totals.exInd || A.totals.exCap ? 'over' : A.totals.missingReadings || A.totals.inputErrors || !A.totals.n ? 'unknown' : 'ok');

/** Bedeli bilinmeyen dönem varken yazılan toplamın açıklaması (pencere ve PDF) */
export const PARTIAL_COST = N_('Toplam ve yıllık bedel eksiktir: yalnız bedeli hesaplanabilen dönemleri kapsar.');

/** CSV (; ayraçlı, BOM'lu). Bedeli bilinmeyen dönem varsa toplam "?" yazılır */
export function reactiveCsv(A) {
  const f = (v, d = 2) => (v == null ? '' : String(+(+v).toFixed(d)).replace('.', csvDec()));
  const head = [tOut('Dönem'), tOut('Aktif (kWh)'), tOut('Endüktif (kvarh)'), tOut('Kapasitif (kvarh)'), tOut('Endüktif oran (%)'), tOut('Kapasitif oran (%)'), tOut('Bedellenen endüktif (kvarh)'), tOut('Bedellenen kapasitif (kvarh)'), tOut('Reaktif bedel')];
  const rows = A.periods.map((p) => [p.period, f(p.Wa, 0), f(p.Wri, 0), f(p.Wrc, 0), f(p.ri), f(p.rc), f(p.valid && p.ri == null ? null : p.billInd, 0), f(p.valid && p.rc == null ? null : p.billCap, 0), p.cost == null ? (p.valid ? '?' : '') : p.missingReading && !p.cost ? '?' : f(p.cost)]);
  rows.push([tOut('Toplam'), f(A.totals.Wa, 0), f(A.totals.ri == null ? null : A.totals.Wri, 0), f(A.totals.rc == null ? null : A.totals.Wrc, 0), f(A.totals.ri), f(A.totals.rc), f(A.totals.ri == null ? null : A.totals.billInd, 0), f(A.totals.rc == null ? null : A.totals.billCap, 0), A.totals.penaltyComplete ? f(A.totals.penalty) : '?']);
  return '\ufeff' + [head, ...rows].map((r) => csvRow(r)).join('\r\n') + '\r\n';
}

/**
 * Yönetici raporu (PDF). meta: {project, site, owner, author, date, currency}
 * @returns {Promise<Uint8Array>}
 */
export async function buildReactivePdf(A, meta = {}) {
  const cur = meta.currency || 'TL';
  const nf = (v, d = 1) => (v == null || v === '' || !Number.isFinite(+v) ? '—' : fmtNumOut(+v, d, { group: true }));
  const money = (v) => (v == null ? '—' : `${(+v).toLocaleString(numLocale(getOutLang()), { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${cur}`);
  const D = new PdfDoc({ title: tOut('Reaktif enerji ceza analizi'), header: (tOut('VoltCAD — Reaktif enerji ceza analizi') + (meta.project ? ' — ' + meta.project : '')).slice(0, 120), footer: tOut('Tahmini hesaptır; fatura ve yürürlükteki tarife esas alınır.') });
  const T = A.totals;
  D.bookmark(tOut('Özet'), 0);
  D.heading(tOut('Reaktif enerji ceza analizi — yönetici özeti'), 1);
  D.kv([
    [tOut('Proje / tesis'), meta.project || '—'], [tOut('Yer'), meta.site || '—'], [tOut('Abone grubu'), tOut(A.group.label || '—')],
    [tOut('Hazırlayan'), meta.author || '—'], [tOut('Tarih'), dateOut(meta.date || todayIso())],
    [tOut('Analiz edilen dönem'), tnOut('{n} dönem', '{n} dönem', T.n, { n: T.n })],
  ]);
  const verdict = reactiveVerdict(A);
  const head = verdict === 'over'
    ? tOut('{n} dönemde sınır aşıldı. Tahmini reaktif bedel: {sum} (yıllık karşılığı ≈ {annual}).', { n: T.exAny, sum: money(T.penalty), annual: money(T.annual) })
    : verdict === 'ok' ? tOut('İncelenen dönemlerde reaktif sınır aşılmadı.') : T.missingReadings ? tOut('Reaktif sınır kontrol edilemedi: {n} dönemde sayaç okuması eksik.', { n: T.missingReadings }) : kararMetni(null, { out: true });
  D.para(head, 11, { bold: true });
  if (verdict === 'over' && !T.penaltyComplete) D.para(tOut(PARTIAL_COST), 9, { color: '0.75 0.1 0.1' });
  if (T.missingPricePeriods) D.para(tOut('Uyarı: {n} dönemde birim fiyat girilmediği için tutar eksiktir.', { n: T.missingPricePeriods }), 9, { color: '0.75 0.1 0.1' });
  D.kv([
    [tOut('Toplam aktif enerji'), `${nf(T.Wa, 0)} kWh`],
    [tOut('Endüktif oran (ortalama)'), `${pctOut(nf(T.ri))}  (${tcOut('sınır değer', 'sınır')} ${pctOut(nf(A.limits.ind))})`],
    [tOut('Kapasitif oran (ortalama)'), `${pctOut(nf(T.rc))}  (${tcOut('sınır değer', 'sınır')} ${pctOut(nf(A.limits.cap))})`],
    [tOut('Sınırı aşan dönem (endüktif / kapasitif)'), `${T.exInd} / ${T.exCap}`],
    [tOut('Bedellenen reaktif enerji'), `${nf(T.billInd, 0)} / ${nf(T.billCap, 0)} kvarh`],
  ]);
  D.heading(tOut('Öneriler'), 2);
  for (const m of A.girdi?.(tOut) || []) D.para(`• ${kararMetni(null, { out: true })}: ${m}`, 9.5);
  for (const k of A.advice) D.para('• ' + tOut(ADVICE_TEXT[k] || k), 9.5);
  if (A.ind) {
    D.bookmark(tOut('Kompanzasyon önerisi'), 0);
    D.heading(tOut('Kompanzasyon önerisi'), 2);
    const I = A.ind;
    D.kv([
      [tOut('Belirleyici dönem'), I.period],
      [tOut('Hesap gücü P'), `${nf(I.P, 1)} kW ${I.fromPeak ? tOut('(faturadaki demant)') : tOut('(ortalama {p} kW × pay)', { p: nf(I.Pavg, 1) })}`],
      [tOut('Mevcut cos φ₁ → hedef cos φ₂'), `${nf(I.c1, 3)} → ${nf(I.c2, 3)}  (${tOut('hedef endüktif oran')} ${pctOut(nf(I.ratioTarget))})`],
      [tOut('Gerekli güç Qc = P·(tanφ₁ − tanφ₂)'), `${nf(I.Qc, 1)} kvar`],
      [tOut('Önerilen kademe planı'), `${I.plan.steps.map((q) => nf(q, 1)).join(' + ')} = ${nf(I.plan.total, 1)} kvar`],
      ...(I.invest != null ? [[tOut('Tahmini yatırım'), money(I.invest)], [tOut('Geri ödeme süresi'), I.paybackMonths != null ? tOut('≈ {m} ay', { m: nf(I.paybackMonths, 1) }) : '—']] : []),
    ]);
    D.para(tOut('Kademe planı, harmonik ve rezonans kontrolü için VoltCAD Hesap sekmesindeki kompanzasyon hesabını kullanın (bara kısa devre gücü, reaktörlü kademe). Harmonik ölçümü olan tesiste filtre seçimi ölçüme dayanmalıdır.'), 8.5, { color: '0.35 0.35 0.4' });
  }
  if (A.cap) {
    D.heading(tOut('Kapasitif aşım'), 2);
    D.para(tOut('Aşım dönemleri: {list}. Düşük yük saatlerinde ortalama ≈ {q} kvar fazla kapasitif güç devrede kalıyor (dönem saatine bölünmüş ortalama; gerçek değer yük profiline bağlıdır).', { list: A.cap.periods.join(', '), q: nf(A.cap.QLavg, 1) }), 9.5);
  }
  D.bookmark(tOut('Dönem tablosu'), 0);
  D.heading(tOut('Dönem tablosu'), 2);
  D.table([
    { t: tOut('Dönem'), w: 18 }, { t: 'kWh', w: 18, align: 'right' }, { t: tOut('End. kvarh'), w: 17, align: 'right' }, { t: tOut('Kap. kvarh'), w: 17, align: 'right' },
    { t: tOut('End. %'), w: 12, align: 'right' }, { t: tOut('Kap. %'), w: 12, align: 'right' }, { t: tOut('Bedel'), w: 22, align: 'right' },
  ], A.periods.map((p) => ({
    cells: [p.period, nf(p.Wa, 0), nf(p.Wri, 0), nf(p.Wrc, 0), p.valid ? nf(p.ri) : '—', p.valid ? nf(p.rc) : '—', p.valid ? (p.cost == null || (p.missingReading && !p.cost) ? '?' : money(p.cost)) : '—'],
    colors: [null, null, null, null, p.exInd ? '0.8 0.1 0.1' : null, p.exCap ? '0.8 0.1 0.1' : null, null],
  })), { pt: 7.5 });
  D.heading(tOut('Kabuller'), 2);
  D.kv([
    [tOut('Tablo'), `${tOut(A.table.name)}${A.table.verified ? '' : ' — ' + tOut('DOĞRULANMALI')}`],
    [tOut('Kaynak'), tOut(A.table.source || '—')],
    [tOut('Bedellendirme'), tOut(BILLING_LABEL[A.table.billing])],
    [tOut('Hedef cos φ'), nf(A.sizing.targetCos, 3)],
  ], 8.5);
  D.para(tOut('Bu rapor fatura verisine dayalı tahmindir; resmî fatura, yürürlükteki EPDK tarife tablosu ve dağıtım şirketi uygulaması esas alınır. Kompanzasyon panosu boyutlandırması yük ölçümüyle doğrulanmalıdır.'), 8, { color: '0.4 0.4 0.45' });
  return D.build();
}
