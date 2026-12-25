// Pafta (layout) adları ve liste işlemleri — saf mantık, DOM yok. Belge: docs/features/pafta.md
import { t } from '../i18n.js';

const up = (s) => String(s ?? '').toLocaleUpperCase('en-US');
/** AutoCAD'in ad kuralı: 1–255 karakter, < > / \ " : ; ? * | , = ` yasak; "Model" ayrılmıştır */
export function layoutNameError(name, layouts = [], self = null) {
  const s = String(name ?? '').trim();
  if (!s) return t('Pafta adı boş olamaz');
  if (s.length > 255) return t('Pafta adı en çok 255 karakter olabilir');
  if (/[<>/\\":;?*|,=`\u0000-\u001f]/.test(s)) return t('Pafta adında < > / \\ " : ; ? * | , = ` kullanılamaz');
  if (up(s) === 'MODEL') return t('"Model" adı model alanına ayrılmıştır');
  if (layouts.some((l) => l !== self && up(l.name) === up(s))) return t('"{name}" adlı pafta zaten var', { name: s });
  return null;
}
export const findLayout = (layouts, name) => (layouts || []).findIndex((l) => up(l.name) === up(String(name ?? '').trim()));
/** Kopya adı: "A1 (2)", "A1 (3)"… */
export function copyName(layouts, name) {
  const base = String(name).replace(/ \(\d+\)$/, '');
  for (let i = 2; ; i++) {
    const suffix = ` (${i})`;
    const n = base.slice(0, 255 - suffix.length).replace(/[\uD800-\uDBFF]$/, '') + suffix;
    if (findLayout(layouts, n) < 0) return n;
  }
}
export function nextLayoutName(layouts, prefix = 'PAFTA-') {
  for (let i = (layouts || []).length + 1; ; i++) { const n = prefix + String(i).padStart(2, '0'); if (findLayout(layouts, n) < 0) return n; }
}
/** Dosyada içi boş pafta: AutoCAD'in kendiliğinden açtığı "Layout1/Layout2" (dil sürümleri) gösterilmez, kullanıcının adlandırdığı kalır */
export const keepEmptyLayout = (name) => !!name && !/^(layout|yerleşim|düzen|presentaci[oó]n|présentation|layout de página|лист)\s*\d*$/i.test(String(name).trim());
/** Sekme sıraları listedeki sıraya göre yeniden verilir */
export function renumber(layouts) { layouts.forEach((l, i) => { l.tab = i + 1; }); return layouts; }
