// Formül motoru test verisi: işlev vektörlerinin başvurduğu sayfa (A1:E8) ve değerlendirme yardımcıları.
// Vektörler (tests/formula-vectors.js) bu sayfanın G sütununa, i. vektör i. satıra gelecek biçimde yerleştirilir;
// beklenen değerler aynı çalışma kitabının (writeXlsx ile yazılıp) Microsoft Excel 16'da (tr-TR) açılıp yeniden
// hesaplanmasıyla doğrulanmıştır (tools/formula-vectors.mjs, tools/formula-excel-check.ps1).
import { parse } from '../src/formula/parser.js';
import { evaluate } from '../src/formula/eval.js';
import { isErr } from '../src/formula/values.js';

/** A: sayılar + boş + metin + mantıksal; B: metin; C: ondalıklar; D: sıralı anahtar; E: harf */
export const SHEET = [
  [10, 'elma', 1.5, 1, 'a'],
  [20, 'armut', 2.5, 3, 'b'],
  [30, 'kiraz', -3, 5, 'c'],
  [40, 'elma', 0, 7, 'd'],
  [50, 'Üzüm', 100, 9, 'e'],
  [null, null, 0.1, 11, 'f'],
  ['metin', 'x', 0.2, 13, 'g'],
  [true, 'y', 0.3, 15, 'h'],
];
/** Vektör formüllerinin sütunu (G) */
export const FCOL = 6;

/** Sayfa üzerinde formül hesaplar (i: formülün satırı, 0 tabanlı) */
export function evalOnSheet(text, i = 0, { locale = 'tr', rows = 400, sheet = SHEET } = {}) {
  const ast = parse(text, { locale });
  return evaluate(ast, {
    locale, pos: { sheet: 0, r: i, c: FCOL },
    getCell: (s, r, c) => sheet[r]?.[c] ?? null,
    bounds: () => ({ rows, cols: FCOL + 1 }),
    sheetIndex: (n) => (n == null ? 0 : -1),
  });
}
/** Değer → karşılaştırılabilir düz biçim (hata: {error: kod}) */
export const plain = (v) => (isErr(v) ? { error: v.code } : v);
