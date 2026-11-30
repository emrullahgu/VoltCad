// Hesap bulgularının kural motoruna bağlanması (Dalga 2c-14b): harmonik (harm), OG/AG koruma (prot) ve yıldırımdan korunma
// (lps) paketlerini yerleşik paket olarak kaydeder → KURALDENETIM / MESAJLAR paleti bu bulguları da madde başvurusu, öneri,
// yok sayma ve çizimde yakınlaş / seç (E-HARMONIK, E-KORUMA-TCC, YK-… çıktı katmanları) ile gösterir.
// NETDENETIM (src/ext/impact.js) ve elektrik hesap raporunun "4. Sonuç" listesi de aynı bulgu şemasını kullanır.
// Saf mantık: src/rules/calc.js, src/rules/calcfind.js, src/rules/report.js, src/rules/views.js · Belge: docs/features/findings.md
import { registerCalcPacks, CALC_PACKS } from '../rules/calc.js';

/** Kayıtlı paket kimlikleri (harm, prot, lps) */
export const CALC_PACK_IDS = registerCalcPacks();
export { CALC_PACKS };
