// Binlik ayraçlı sayı (482.000,92 ya da 482,000.92): nokta dosyasında okunmaz, aynı dosyadaki "1.000" bin mi bir mi, bilinemez.
// Koordinat içe aktarma (src/pdfimport.js) ve ARAZIOKU (src/pv/terrainio.js) aynı kuralı ve aynı metni kullanır.
import { t } from '../i18n.js';

export const grouped = (s) => /^[-+]?\d{1,3}(?:(?:\.\d{3})+,\d+|(?:,\d{3})+\.\d+|(?:\.\d{3}){2,}|(?:,\d{3}){2,})$/.test(s ?? '');
export const groupedWhy = () => t('sayılarda binlik ayracı var: Excel\'de sütunların sayı biçiminden binlik ayracını kaldırıp dosyayı yeniden kaydedin (482000,92 gibi)');
