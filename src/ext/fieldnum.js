// Pencere alanı okuma (r6): boş, sayı olmayan ya da aralık dışı değer sessizce 0'a / varsayılana dönmez; ileti verilir, pencere açık kalır.
import { t, parseNum } from '../i18n.js';

/** Alan → sayı | null (ileti verildi). o: {min, max, gt (bundan büyük), int} */
export function readField(input, label, say, { min = -Infinity, max = Infinity, gt = -Infinity, int = false } = {}) {
  const v = parseNum(String(input?.value ?? '').trim()), fail = (s) => { say(s, true); input?.focus?.(); return null; };
  if (!Number.isFinite(v)) return fail(t('{label}: sayı girin', { label }));
  if (v < min || v > max) return fail(max === Infinity ? t('{label}: en az {min} olmalı', { label, min }) : t('{label}: {min} ile {max} arasında olmalı', { label, min, max }));
  if (!(v > gt)) return fail(t('{label}: {gt} değerinden büyük olmalı', { label, gt }));
  return int ? Math.round(v) : v;
}
