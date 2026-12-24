// Fiyat tablosu (config/prices.json, plan §2.3) — doğrulama, fiyat hesabı, KDV ayrımı.
import { readFileSync } from 'node:fs';
import { BillingError, addMonths } from './util.js';

export const INTERVALS = Object.freeze(['monthly', 'yearly']);
/** Hesap sunucusunun ekip üst sınırı (server/src/teams.js): fazlası ödenir ama hiçbir zaman etkinleşmezdi */
export const MAX_SEATS = 10000;
export const PAID_PLANS = Object.freeze(['standard', 'pro', 'team']);

const DEFAULT_PATH = new URL('../config/prices.json', import.meta.url);

export function loadPriceTable(path = DEFAULT_PATH) {
  return validatePriceTable(JSON.parse(readFileSync(path, 'utf8')));
}

/** Şema denetimi: tamsayı tutarlar, bilinen para birimleri, her ücretli planda TRY ve USD aylık/yıllık. */
export function validatePriceTable(t) {
  const fail = (m) => { throw new BillingError('E_PRICE_TABLE', m); };
  if (!t || t.schema !== 'voltcad.prices/1') fail('schema');
  if (!t.plans || typeof t.plans !== 'object') fail('plans');
  const currencies = Object.keys(t.currencies || {});
  if (!currencies.length) fail('currencies');
  for (const [cur, prov] of Object.entries(t.currencies)) if (!['iyzico', 'paddle'].includes(prov)) fail(`${cur} sağlayıcısı`);
  for (const plan of PAID_PLANS) {
    const p = t.plans[plan];
    if (!p) fail(`plan eksik: ${plan}`);
    if (!Number.isInteger(p.seatsMin) || p.seatsMin < 1) fail(`${plan}.seatsMin`);
    for (const cur of currencies) {
      for (const iv of INTERVALS) {
        const v = p.prices?.[cur]?.[iv];
        if (!Number.isInteger(v) || v <= 0) fail(`${plan}.${cur}.${iv}`);
      }
    }
  }
  const fd = t.founderDiscount;
  if (fd && (fd.percent < 0 || fd.percent >= 100 || !Number.isInteger(fd.months) || fd.months < 1 || !Number.isInteger(fd.offerMonths) || fd.offerMonths < 0)) fail('founderDiscount');
  if (fd?.enabled && !Number.isFinite(Date.parse(t.effectiveFrom))) fail('effectiveFrom');
  if (!t.trial || !Number.isInteger(t.trial.days) || !Number.isInteger(t.trial.extensionDays)) fail('trial');
  return Object.freeze(t);
}

export function providerForCurrency(table, currency) {
  const p = table.currencies[currency];
  if (!p) throw new BillingError('E_CURRENCY', `desteklenmeyen para birimi: ${currency}`);
  return p;
}

/**
 * Bir dönemin tutarı (en küçük birimde).
 * @returns {{ amount:number, unit:number, seats:number, currency:string, founder:boolean, listAmount:number }}
 */
export function quote(table, { plan, interval, currency, seats = 1, founder = false }) {
  if (!PAID_PLANS.includes(plan)) throw new BillingError('E_PLAN', `ücretli plan değil: ${plan}`);
  if (!INTERVALS.includes(interval)) throw new BillingError('E_INTERVAL', `geçersiz dönem: ${interval}`);
  const p = table.plans[plan];
  const n = p.perSeat ? Math.max(1, Math.trunc(Number(seats) || 0)) : 1;
  if (p.perSeat && n < p.seatsMin) throw new BillingError('E_SEATS', `${plan} için en az ${p.seatsMin} koltuk`);
  if (n > MAX_SEATS) throw new BillingError('E_SEATS', `${plan} için en çok ${MAX_SEATS} koltuk`);
  const unitList = p.prices?.[currency]?.[interval];
  if (!Number.isInteger(unitList)) throw new BillingError('E_CURRENCY', `${plan} ${currency} fiyatı yok`);
  const useFounder = !!(founder && table.founderDiscount?.enabled);
  const unit = useFounder ? founderPrice(unitList, table.founderDiscount.percent) : unitList;
  return { amount: unit * n, unit, seats: n, currency, founder: useFounder, listAmount: unitList * n };
}

/**
 * Kurucu indiriminin satışta olduğu pencere: [effectiveFrom, effectiveFrom + offerMonths). `months` ise indirimin bir
 * müşteride ne kadar süreceğidir. Hak sunucuda belirlenir; istemcinin bayrağı tek başına indirim vermez.
 */
export function founderOffer(table, now) {
  const fd = table.founderDiscount;
  if (!fd?.enabled) return { open: false, from: null, until: null };
  const from = Date.parse(table.effectiveFrom);
  const until = addMonths(from, fd.offerMonths);
  return { open: now >= from && now < until, from, until };
}

/**
 * Plan bu sağlayıcıda satılabilir mi. iyzico aboneliğinde adet alanı yoktur: koltuk başına plan orada tek koltuk
 * fiyatından çekilirdi, bu yüzden koltuklu planlar yalnız Paddle'da satılır.
 */
export function planSupportedByProvider(table, plan, providerName) {
  return !(table.plans[plan]?.perSeat && providerName === 'iyzico');
}

/** Kurucu indirimi: yüzde düşülür, tam para birimine aşağı yuvarlanır (48.999 → 29.399 TL; $1.049 → $629). */
export function founderPrice(minor, percent) {
  const discounted = Math.floor((minor * (100 - percent)) / 100);
  return Math.floor(discounted / 100) * 100;
}

/** KDV dahil tutarı net + KDV'ye ayırır (kuruş). net + vat === gross her zaman. */
export function splitVat(gross, rate) {
  if (!Number.isInteger(gross)) throw new BillingError('E_AMOUNT', 'tutar tamsayı olmalı');
  const net = Math.round(gross / (1 + rate));
  return { net, vat: gross - net, gross, rate };
}

/** İstemciye/sitenin fiyat sayfasına gönderilecek kamuya açık görünüm (sağlayıcı kimlikleri yok). */
export function publicPriceList(table) {
  const plans = {};
  for (const [id, p] of Object.entries(table.plans)) {
    plans[id] = { seatsMin: p.seatsMin, perSeat: !!p.perSeat, free: !!p.free, prices: p.prices, checkoutCurrencies: Object.keys(p.prices || {}).filter((c) => planSupportedByProvider(table, id, table.currencies[c])), ...(p.durationMonths ? { durationMonths: p.durationMonths } : {}) };
  }
  return {
    schema: table.schema, version: table.version, effectiveFrom: table.effectiveFrom,
    vat: table.vat, trial: table.trial, founderDiscount: table.founderDiscount, plans,
  };
}
