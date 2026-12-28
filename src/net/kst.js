// Motorun kilitli rotor (kalkış) akımı oranı — PANO, KISADEVRE, MOTORKALKIS ve JENSEC aynı girdiden aynı değeri bulur. DOM yok.
const HP_KW = 0.746; // 1 hp (mekanik) ≈ 0,7457 kW
/** Kod harfi → kilitli rotor kVA/hp aralığı [alt, üst) (V: ≥ 22,4; üst sınır olarak 22,4 alınır) */
const LIM = [3.15, 3.55, 4, 4.5, 5, 5.6, 6.3, 7.1, 8, 9, 10, 11.2, 12.5, 14, 16, 18, 20, 22.4, 22.4];
export const CODE_LETTERS = Object.fromEntries([...'ABCDEFGHJKLMNPRSTUV'].map((c, i) => [c, [LIM[i - 1] || 0, LIM[i]]]));
/** Kod harfinden kilitli rotor gücü oranı sLR [kVA/kW] (aralığın üst sınırı — güvenli taraf) */
export function codeLetterSlr(letter) {
  const r = CODE_LETTERS[String(letter ?? '').trim().toUpperCase()];
  return r ? r[1] / HP_KW : null;
}
/** Satırda girilmiş kst = I_LR/In: Ist/In, yoksa sLR ya da kod harfi (kst = sLR·η·cos φ); hiçbiri yoksa null (çağıran kabul eder) */
export function rowKst(row, eta, cos) {
  if (+row.kst > 0) return +row.kst;
  const s = +row.slr > 0 ? +row.slr : codeLetterSlr(row.kstCode);
  return s ? s * eta * cos : null;
}
