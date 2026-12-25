// Dil seçimi (DIL / LANGUAGE / LANG): arayüz dili (kullanıcı tercihi, yeniden yüklemede uygulanır) ve
// belgenin ÇIKTI DİLİ (çizime / PDF'e / CSV'ye yazılan metinler; .vcad'de docExt.i18n olarak saklanır).
// Kurallar ve mimari: docs/features/i18n.md
import { registerCommand, registerAction, registerMenuItem, registerNativeHook, registerInit, registerLoadHook, getHost, registry } from '../ext-api.js';
import { t, getLang, setLang, availableLanguages, ensureLanguage, getOutLang, setOutLangResolver, SOURCE_LANG } from '../i18n.js';

// Komut adları çevrilmez; Türkçe ve İngilizce adların ikisi de kayıtlıdır
registerCommand(['DIL', 'DİL', 'LANGUAGE', 'LANG'], 'language');
registerCommand(['CIKTIDILI', 'ÇIKTIDİLİ', 'OUTPUTLANG', 'OUTLANG'], 'language');
registerAction('language', () => openLanguageDialog());
registerMenuItem({ label: 'Dil / Language', cmd: 'DIL', run: () => openLanguageDialog() });

/** Belgenin çıktı dili (yoksa null → 'tr'). Kayıtlı ayarı olmayan mevcut çizim Türkçe çıktı üretir; YENİ çizim arayüz dilini alır
 *  (followUiLang). Arayüz dili sonradan değişince çıktı dili kendiliğinden DEĞİŞMEZ (DIL ya da rapor penceresinde seçilir). */
export function docOutLang(doc) { return doc?.i18nOut || null; }

registerNativeHook({
  key: 'i18n',
  // 'tr' (varsayılan) yazılmaz: mevcut .vcad çıktısı birebir aynı kalır. Yabancı arayüzde açıkça seçilen 'tr' yazılır: çizim
  // şablon olarak kullanılınca seçim arayüz diline dönmesin
  save: (doc) => { const out = doc?.i18nOut; return out && (out !== SOURCE_LANG || doc.i18nOutPicked) ? { out } : undefined; },
  load: (doc, data) => {
    doc.i18nOut = (data && typeof data.out === 'string' && data.out) || SOURCE_LANG;
    doc.i18nOutPicked = data?.out === SOURCE_LANG;
    if (doc.i18nOut !== SOURCE_LANG) ensureLanguage(doc.i18nOut);
  },
});

/** Yeni çizim: şablonda (.vcad) kayıtlı seçim yoksa çıktı dili arayüz dilidir. Türkçe arayüzde hiçbir şey değişmez */
export function followUiLang(doc, native = null) {
  const ui = getLang();
  if (!doc || ui === SOURCE_LANG || native?.docExt?.i18n?.out) return;
  doc.i18nOut = ui;
  ensureLanguage(ui);
}
/** Kullanıcının seçtiği çıktı dilini belgeye yazar (DIL ve rapor penceresi) */
export async function setDocOutLang(doc, code) {
  doc.i18nOut = code;
  doc.i18nOutPicked = code === SOURCE_LANG && getLang() !== SOURCE_LANG;
  markDirty(doc);
  await ensureLanguage(code);
}

// DWG/DXF açma ve yeni çizim aynı belge nesnesini yeniden kullanır: önceki .vcad'in ayarı taşınmasın
registerLoadHook((db, doc) => { if (doc) { delete doc.i18nOut; delete doc.i18nOutPicked; } });

registerInit((host) => {
  // Model belgesinin ayarı geçerlidir (pafta belgeleri de modelin çıktı dilini kullanır)
  setOutLangResolver(() => docOutLang(host.modelDoc) || docOutLang(host.doc));
});

/**
 * Diyalog sonucunun etkisi (saf; sınanabilir). wasDirty: diyalog AÇILMADAN önceki kirlilik — çıktı dili seçimi belgeyi
 * kirletir ama bu, arayüz dili kararını "kullanıcının kaydedilmemiş işi var" diye yanlış yönlendirmemeli.
 *  reload: 'offer' (yeniden yükleme önerilir) | 'unsaved' (önceden kaydedilmemiş iş var) |
 *          'saveOut' (çizim temizdi ama yeni çıktı dili ayarı kaydedilmedi; yeniden yükleme onu kaybettirir) | null
 */
export function languageChangePlan({ res, cur, curOut, wasDirty, hasDoc = true }) {
  const outChanged = !!(hasDoc && res?.out && res.out !== curOut);
  const uiChanged = !!(res?.ui && res.ui !== cur);
  const reload = !uiChanged ? null : wasDirty ? 'unsaved' : outChanged ? 'saveOut' : 'offer';
  return { outChanged, uiChanged, reload };
}

/** Belgeyi kirlet ve başlık/Electron kapanış korumasını güncelle: main.js 'change' olayında updateTitle() →
 *  document.title '•' + desktop.setState({ dirty }) çağırır (yalnız doc.dirty = true bunları tetiklemez). */
function markDirty(doc) {
  if (!doc) return;
  doc.dirty = true;
  try { doc.emit?.('change'); } catch { /* yok say */ }
}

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
  const plan = languageChangePlan({ res, cur, curOut, wasDirty: !!doc?.dirty || !!registry.fileTabs?.anyDirty(), hasDoc: !!doc });
  if (plan.outChanged) {
    await setDocOutLang(doc, res.out);
    H.toast(t('Çıktı dili: {lang}', { lang: langs.find((l) => l.code === res.out)?.name || res.out }));
  }
  if (plan.uiChanged) {
    await ensureLanguage(res.ui); // onay/bildirim yeni dilde görünsün
    setLang(res.ui);
    if (plan.reload === 'unsaved') { H.toast(t('Dil değişikliği uygulama yeniden başlatıldığında uygulanır. Önce çiziminizi kaydedin.')); return; }
    // Çizim temizdi; kirlilik yalnız bu diyalogdaki çıktı dili seçiminden: yeniden yükleme o seçimi kaybettirirdi
    if (plan.reload === 'saveOut') { H.toast(t('Arayüz dili yeniden başlatıldığında uygulanır. Çıktı dili ayarını korumak için önce çizimi kaydedin.')); return; }
    // önceki diyaloğun 'close' olayı (görev olarak kuyrukta) yeni diyaloğun onclose'unu tetiklemesin
    await new Promise((r) => setTimeout(r, 30));
    const yes = H.confirm ? await H.confirm(t('Dil değiştirildi'), t('Yeni dil uygulamanın yeniden yüklenmesiyle uygulanır. Şimdi yeniden yüklensin mi?'), t('Yeniden yükle')) : false;
    if (yes) { try { location.reload(); } catch { /* yok say */ } } else H.toast(t('Dil değişikliği uygulama yeniden başlatıldığında uygulanır.'));
  }
}
