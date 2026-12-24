// Ortak yardımcılar: hata türü, HMAC, sabit zamanlı karşılaştırma, gizli değer sarmalayıcı, tarih.
import { createHmac, timingSafeEqual, randomBytes, createHash } from 'node:crypto';
import { inspect } from 'node:util';

/** Makine tarafından okunur kodlu hata. HTTP katmanı `status` ile yanıt verir; ileti kullanıcıya gösterilmez. */
export class BillingError extends Error {
  constructor(code, message = code, { status = 400, cause, detail } = {}) {
    super(message, cause ? { cause } : undefined);
    this.name = 'BillingError';
    this.code = code;
    this.status = status;
    if (detail !== undefined) this.detail = detail;
  }
}

/** HMAC-SHA256, küçük harf onaltılık. `data` Buffer ya da dizgi olabilir (dizgi UTF-8). */
export function hmacHex(key, data) {
  return createHmac('sha256', key).update(data).digest('hex');
}

/** İki onaltılık özeti sabit zamanda karşılaştırır. Uzunluk farkı ya da geçersiz onaltılıkta false. */
export function safeEqualHex(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const x = a.trim().toLowerCase();
  const y = b.trim().toLowerCase();
  if (x.length !== y.length || x.length === 0 || x.length % 2 || !/^[0-9a-f]+$/.test(x) || !/^[0-9a-f]+$/.test(y)) return false;
  return timingSafeEqual(Buffer.from(x, 'hex'), Buffer.from(y, 'hex'));
}

export function sha256Hex(data) {
  return createHash('sha256').update(data).digest('hex');
}

export function randomId(prefix = '') {
  return prefix + randomBytes(12).toString('hex');
}

/**
 * Gizli değer (API anahtarı, webhook sırrı). JSON'a, günlüğe ve util.inspect çıktısına düz metin olarak düşmez;
 * değere yalnız `reveal()` ile erişilir.
 */
export class Secret {
  #value;
  constructor(value) { this.#value = value == null ? '' : String(value); }
  reveal() { return this.#value; }
  get present() { return this.#value.length > 0; }
  toJSON() { return this.present ? '[gizli]' : '[yok]'; }
  toString() { return this.toJSON(); }
  [inspect.custom]() { return `Secret(${this.toJSON()})`; }
}

export const DAY_MS = 86_400_000;

/** ISO dizgisi ya da ms → ms (geçersizse null) */
export function toMs(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const n = Date.parse(v);
  return Number.isFinite(n) ? n : null;
}

export const iso = (ms) => (ms == null ? null : new Date(ms).toISOString());

/** Takvim ayı ekler (ay sonu taşmasında ayın son gününe kırpar). */
export function addMonths(ms, months) {
  const d = new Date(ms);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d.getTime();
}

/** Kuruş/sent → "1649.00" (iyzico fiyat alanı biçimi) */
export function minorToDecimal(minor) {
  if (!Number.isInteger(minor)) throw new BillingError('E_AMOUNT', 'tutar tamsayı olmalı');
  const neg = minor < 0;
  const abs = Math.abs(minor);
  return `${neg ? '-' : ''}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

/** "1649.0" / 1649 / "1649,00" → 164900 */
export function decimalToMinor(v) {
  const s = String(v).trim().replace(',', '.');
  if (!/^-?\d+(\.\d+)?$/.test(s)) throw new BillingError('E_AMOUNT', `geçersiz tutar: ${s}`);
  return Math.round(Number(s) * 100);
}
