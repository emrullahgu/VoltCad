// Dil seçimi (DIL / LANGUAGE / LANG): arayüz dili (kullanıcı tercihi, yeniden yüklemede uygulanır) ve
// belgenin ÇIKTI DİLİ (çizime / PDF'e / CSV'ye yazılan metinler; .vcad'de docExt.i18n olarak saklanır).
// Kurallar ve mimari: docs/features/i18n.md
import { registerCommand, registerAction, registerMenuItem, registerNativeHook, registerInit, registerLoadHook, getHost } from '../ext-api.js';
import { t, getLang, setLang, availableLanguages, ensureLanguage, getOutLang, setOutLangResolver, SOURCE_LANG } from '../i18n.js';

// Komut adları çevrilmez; Türkçe ve İngilizce adların ikisi de kayıtlıdır
registerCommand(['DIL', 'DİL', 'LANGUAGE', 'LANG'], 'language');
registerCommand(['CIKTIDILI', 'ÇIKTIDİLİ', 'OUTPUTLANG', 'OUTLANG'], 'language');
registerAction('language', () => openLanguageDialog());
registerMenuItem({ label: 'Dil / Language', run: () => openLanguageDialog() });

/** Belgenin açıkça seçilmiş çıktı dili (yoksa null → 'tr'). Eski ve yeni çizimler varsayılan olarak Türkçe çıktı üretir;
 *  arayüz dili değişince çıktı dili kendiliğinden DEĞİŞMEZ (DIL diyaloğunda belge başına seçilir). */
export function docOutLang(doc) { return doc?.i18nOut || null; }

registerNativeHook({
  key: 'i18n',
  // 'tr' (varsayılan) yazılmaz: mevcut .vcad çıktısı birebir aynı kalır
  save: (doc) => { const out = doc?.i18nOut; return out && out !== SOURCE_LANG ? { out } : undefined; },
  load: (doc, data) => {
    doc.i18nOut = (data && typeof data.out === 'string' && data.out) || SOURCE_LANG;
    if (doc.i18nOut !== SOURCE_LANG) ensureLanguage(doc.i18nOut);
  },
});

// DWG/DXF açma ve yeni çizim aynı belge nesnesini yeniden kullanır: önceki .vcad'in ayarı taşınmasın
registerLoadHook((db, doc) => { if (doc) delete doc.i18nOut; });

registerInit((host) => {
  // Model belgesinin ayarı geçerlidir (pafta belgeleri de modelin çıktı dilini kullanır)
  setOutLangResolver(() => docOutLang(host.modelDoc) || docOutLang(host.doc));
});

/** Seçenekleri hazırla (saf; sınanabilir) */
export function languageChoices() {
  return availableLanguages().map((l) => ({ ...l, label: l.english && l.english !== l.name ? `${l.name} (${l.english})` : l.name }));
}

export async function openLanguageDialog() {
  const H = getHost();
  if (!H?.openDlg || !H.h) return;
  const h = H.h;
  const langs = languageChoices();
  const cur = getLang();
  const doc = H.modelDoc || H.doc;
  const curOut = getOutLang();
  const res = await H.openDlg((f, resolve, close) => {
    const radios = langs.map((l) => {
      const r = h('input', { type: 'radio', name: 'vc-ui-lang', value: l.code });
      r.checked = l.code === cur;
      return h('label', { style: 'display:flex;gap:8px;align-items:center;padding:3px 0', dir: l.dir }, r, h('span', {}, l.label));
    });
    const outSel = h('select', {}, ...langs.map((l) => h('option', { value: l.code }, l.label)));
    outSel.value = curOut;
    const ok = () => {
      const pick = f.querySelector('input[name="vc-ui-lang"]:checked');
      resolve({ ui: pick ? pick.value : cur, out: outSel.value });
      close();
    };
    f.append(
      h('h2', {}, 'Dil / Language'),
      h('p', { class: 'muted' }, t('Arayüz dili')),
      h('div', { role: 'radiogroup' }, ...radios),
      h('p', { class: 'muted', style: 'margin-top:12px' }, t('Çıktı dili (bu çizim): çizime, PDF ve CSV raporlarına yazılan metinler')),
      outSel,
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('Vazgeç')),
        h('button', { class: 'btn primary', type: 'button', autofocus: true, onclick: ok }, t('Tamam'))));
  });
  if (!res) return;
  if (doc && res.out && res.out !== curOut) {
    await ensureLanguage(res.out);
    doc.i18nOut = res.out;
    doc.dirty = true;
    H.toast(t('Çıktı dili: {lang}', { lang: langs.find((l) => l.code === res.out)?.name || res.out }));
  }
  if (res.ui && res.ui !== cur) {
    await ensureLanguage(res.ui); // onay/bildirim yeni dilde görünsün
    setLang(res.ui);
    const dirty = !!(H.modelDoc || H.doc)?.dirty;
    if (dirty) { H.toast(t('Dil değişikliği uygulama yeniden başlatıldığında uygulanır. Önce çiziminizi kaydedin.')); return; }
    // önceki diyaloğun 'close' olayı (görev olarak kuyrukta) yeni diyaloğun onclose'unu tetiklemesin
    await new Promise((r) => setTimeout(r, 30));
    const yes = H.confirm ? await H.confirm(t('Dil değiştirildi'), t('Yeni dil uygulamanın yeniden yüklenmesiyle uygulanır. Şimdi yeniden yüklensin mi?'), t('Yeniden yükle')) : false;
    if (yes) { try { location.reload(); } catch { /* yok say */ } } else H.toast(t('Dil değişikliği uygulama yeniden başlatıldığında uygulanır.'));
  }
}
