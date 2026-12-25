// Metindeki ilk sayı ("h=2,5 m" → 2.5, "1.250,5 m" → 1250.5) — saf mantık. Sayının tamamı okunur: binlik ayırıcı ve ondalık
// i18n.js parseNum kuralıyla (tek ayırıcı ondalıktır). Anlaşılmayan yazım ("1.2.3") NaN'dır, ilk parçası alınmaz.
import { parseNum } from './i18n.js';

const NUM = /[-+]?(?:\d{1,3}(?:\s\d{3})+(?:[.,]\d+)?(?![\d.,]*\d)|\d(?:[\d.,]*\d)?|[.,]\d+)(?:e[-+]?\d+)?/i;
/** start: yalnız sayıyla başlayan metin ("16 A" olur, "yok 5" olmaz) */
export function leadNum(s, { start = false } = {}) {
  if (typeof s === 'number') return s;
  const v = String(s ?? '').trim(), m = NUM.exec(v);
  return m && !(start && m.index > 0) ? parseNum(m[0], { lang: 'tr' }) : NaN;
}
