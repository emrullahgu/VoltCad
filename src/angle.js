// Açı ön indirgemesi (Ü7 fuzz). Bağımlılıksız saf yardımcı.
// Kodun pek çok yerinde yay süpürmesi `while (sw <= 0) sw += TAU` ile bulunur. Açı dosyadan gelir: bozuk bir DWG'de
// −3,3e22 gibi bir değerde `sw += TAU` sayıyı değiştirmez (kayan nokta) → sonsuz döngü, uygulama donar. Çok büyük artı
// değerde de "tur başına 64 nokta" örneklemesi milyarlarca nokta üretir.

/**
 * Döngüden önce uygulanır: |a| ≤ 1000 ise DEĞİŞMEZ (geçerli çizimlerde sonuç bit bit aynı); daha büyükse tam turlar atılır;
 * ±sonsuz → 0. NaN olduğu gibi kalır (karşılaştırmalar yanlış olduğundan döngüye girilmez).
 */
export function tameAngle(a, turn = Math.PI * 2) {
  if (!(Math.abs(a) > 1000)) return a;
  return Number.isFinite(a) ? a % turn : 0;
}
