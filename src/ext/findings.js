// Hesap bulgularının kural motoruna bağlanması (Dalga 2c-14b): harmonik (harm), OG/AG koruma (prot) ve yıldırımdan korunma
// (lps) paketlerini yerleşik paket olarak kaydeder → KURALDENETIM / MESAJLAR paleti bu bulguları da madde başvurusu, öneri,
// yok sayma ve çizimde yakınlaş / seç (E-HARMONIK, E-KORUMA-TCC, YK-… çıktı katmanları) ile gösterir.
// NETDENETIM (src/ext/impact.js) ve elektrik hesap raporunun "4. Sonuç" listesi de aynı bulgu şemasını kullanır.
// Saf mantık: src/rules/calc.js, src/rules/calcfind.js, src/rules/report.js, src/rules/views.js · Belge: docs/features/findings.md
import { registerCalcPacks, CALC_PACKS } from '../rules/calc.js';

/** Kayıtlı paket kimlikleri (harm, prot, lps) */
export const CALC_PACK_IDS = registerCalcPacks();
export { CALC_PACKS };

/**
 * HARMONIK / KORUMA / YK pencerelerinde girdi değişti: canlı kural denetimi (RULELIVE = 1, denetim en az bir kez çalışmış)
 * açıksa gecikmeli yeniden denetim planlar — böylece MESAJLAR'daki HARM./PROT./LPS. bulguları bir sonraki çizim
 * değişikliğini beklemeden güncellenir (bu girdiler proje verisidir, belge işlemi/commit üretmez).
 * src/ext/rules.js tembel yüklenir (statik içe aktarma eklenti yükleme ve menü sırasını değiştirirdi).
 * @returns {Promise<boolean>} yeniden denetim planlandıysa true
 */
export function calcInputChanged() {
  return import('./rules.js').then((m) => m.schedule()).catch(() => false);
}
