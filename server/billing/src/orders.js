// Sipariş: ödeme sayfası açılmadan önce sunucunun hazırladığı, kullanıcının onayladığı metinlere (ön bilgilendirme, mesafeli
// satış) yerleştirilen alanlar. Alanları SUNUCU üretir; istemci yalnız gösterir ve onaylanan metnin özetini geri gönderir
// (server/src/legal.js filledHash'i bu kayıttan yeniden hesaplar). Saf mantık: ağ ve depo yok.
import { randomBytes } from 'node:crypto';
import { BillingError, minorToDecimal } from './util.js';
import { splitVat } from './prices.js';

/** Onaylanmamış siparişin geçerlilik süresi */
export const ORDER_TTL_MS = 60 * 60_000;
const PLAN_NAMES = { standard: 'Standard', pro: 'Pro', team: 'Team' };
const PROVIDER_NAMES = { iyzico: 'Kredi / banka kartı (iyzico)', paddle: 'Kredi / banka kartı (Paddle)' };

/** 4899900 → "48.999,00" */
export function formatMinorTr(minor) {
  const [i, d] = minorToDecimal(minor).split('.');
  return `${i.replace(/\B(?=(\d{3})+$)/g, '.')},${d}`;
}
export const newOrderNo = (now) => `VC-${new Date(now).toISOString().slice(0, 10).replaceAll('-', '')}-${randomBytes(6).toString('hex').toUpperCase()}`;

const line = (v, max) => String(v ?? '').replace(/[\p{Cc}\s]+/gu, ' ').trim().slice(0, max);
/** Alıcının sözleşmede görünen bilgileri. Kimlik no ve telefon ALINMAZ: yalnız ödeme kuruluşuna iletilir, saklanmaz. */
export function buyerFields(buyer, fallbackEmail = '') {
  const b = buyer && typeof buyer === 'object' ? buyer : {};
  const a = b.billingAddress && typeof b.billingAddress === 'object' ? b.billingAddress : {};
  const out = {
    ad: line([b.name, b.surname].filter(Boolean).join(' '), 160),
    eposta: line(b.email || fallbackEmail, 254),
    adres: line([a.address, a.zipCode, a.city, a.country].filter(Boolean).join(', '), 400),
  };
  const missing = [['ad', 'name'], ['eposta', 'email'], ['adres', 'billingAddress.address']].filter(([k]) => !out[k]).map(([, n]) => n);
  if (!line(a.address, 400) && !missing.includes('billingAddress.address')) missing.push('billingAddress.address');
  if (missing.length) throw new BillingError('E_BUYER', `alıcı bilgisi eksik: ${missing.join(', ')}`, { detail: { fields: missing } });
  return out;
}

/** Metinlere girecek alanlar (docs/legal şablonlarındaki siparis.*). TRY fiyatı KDV dahildir; USD'de vergiyi Paddle ekler. */
export function orderFieldsFor({ no, now, plan, interval, provider, quote, table, buyer }) {
  const vat = table.vat?.[quote.currency];
  const parts = vat?.inclusive ? splitVat(quote.amount, vat.rate) : null;
  return {
    no, tarih: new Date(now).toLocaleDateString('tr-TR', { timeZone: 'Europe/Istanbul', day: '2-digit', month: '2-digit', year: 'numeric' }),
    urun: `VoltCAD ${PLAN_NAMES[plan]}${table.plans[plan].perSeat ? ` (${quote.seats} koltuk)` : ''}${quote.founder ? ' — kurucu fiyatı' : ''}`,
    kademe: PLAN_NAMES[plan], donem: interval === 'yearly' ? 'Yıllık' : 'Aylık',
    tutar: formatMinorTr(parts ? parts.net : quote.amount),
    kdv: parts ? formatMinorTr(parts.vat) : 'vergi ödeme sayfasında hesaplanıp eklenir:',
    toplam: parts ? formatMinorTr(parts.gross) : `${formatMinorTr(quote.amount)} (vergi hariç)`,
    para: quote.currency === 'TRY' ? 'TL' : quote.currency, odeme: PROVIDER_NAMES[provider], alici: buyer,
  };
}
