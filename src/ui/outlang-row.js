import { t, getLang, getOutLang } from '../i18n.js';
import { languageChoices, setDocOutLang } from '../ext/language.js';

/** Rapor penceresi satırı: belgenin çıktı dili arayüz dilinden farklıysa gösterilir ve orada değiştirilir; aynıysa boş dizi */
export function outLangRow(h, doc) {
  const out = getOutLang();
  if (!doc || out === getLang()) return [];
  const sel = h('select', { title: t('Çıktı dili (bu çizim): çizime, PDF ve CSV raporlarına yazılan metinler'), 'aria-label': t('Rapor dili (bu çizim)'), onchange: (e) => setDocOutLang(doc, e.target.value) },
    ...languageChoices().map((l) => h('option', { value: l.code, selected: l.code === out }, l.label)));
  return [h('label', {}, t('Rapor dili (bu çizim)')), sel];
}
