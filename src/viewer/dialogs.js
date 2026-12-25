// Ü6.6 ücretsiz web görüntüleyici: gizlilik (KVKK aydınlatma), Hakkında / Lisans (GPL-3) ve yardım pencereleri.
// İçerik saf işlevlerdedir (privacyParagraphs / aboutParagraphs / helpRows; tests/web-viewer.test.js).
// Lisans dosyaları derlemede pakete eklenir (vite.config.viewer.js): ./LICENSE.txt ve ./THIRD-PARTY.txt.
import { getHost, registry } from '../ext-api.js';
import { t } from '../i18n.js';
import { VIEWER_CONFIG } from './config.js';

export const LICENSE_FILE = 'LICENSE.txt';
export const NOTICES_FILE = 'THIRD-PARTY.txt';

/** Gizlilik bildirimi (paragraflar): KVKK m. 10 aydınlatma öğeleri. Hukuki danışmanlık yerine geçmez. */
export function privacyParagraphs(cfg = VIEWER_CONFIG) {
  return [
    t('Veri sorumlusu (6698 sayılı KVKK m. 10): {controller}', { controller: cfg.controller }),
    t('VoltCAD ücretsiz görüntüleyici dosyalarınızı yalnız bu tarayıcıda açar. Çizimleriniz hiçbir sunucuya yüklenmez ya da paylaşılmaz; çizim içeriği veri sorumlusuna ulaşmaz.'),
    t('Analitik, reklam, izleme çerezi ya da üçüncü taraf betik kullanılmaz. Sayfa yalnız kendi alan adından ({domain}) dosya yükler; tarayıcının içerik güvenliği politikası başka adreslere bağlantıyı engeller.', { domain: cfg.domain }),
    t('Tarayıcı görünüm tercihlerinizi ve çevrimdışı kullanım için uygulama dosyalarını bu cihazda tutabilir. Tarayıcı verilerini silerek bunları kaldırabilirsiniz.'),
    t('İşlenen veri ve amaç: barındırma sunucusu bağlantı kayıtlarını (IP adresi, zaman, istenen dosya, tarayıcı bilgisi) yalnız siteyi sunmak, güvenliğini sağlamak ve arızaları gidermek için tutar.'),
    t('Hukuki sebep: KVKK m. 5/2(f) veri sorumlusunun meşru menfaati; mevzuat kayıt tutmayı zorunlu kılıyorsa m. 5/2(ç) hukuki yükümlülük.'),
    t('Toplama yöntemi: kayıtlar, sayfayı açtığınızda web sunucusu tarafından otomatik ve elektronik yolla oluşturulur.'),
    t('Aktarım: kayıtlar yalnız yukarıdaki amaçlarla siteyi barındıran hizmet sağlayıcıya ve istenirse yasal olarak yetkili kamu kurumlarına aktarılabilir; başka kimseyle paylaşılmaz.'),
    cfg.logDays
      ? t('Saklama süresi: bağlantı kayıtları en çok {days} gün saklanır, sonra silinir.', { days: cfg.logDays })
      : t('Saklama süresi: bağlantı kayıtları amaç için gereken ve mevzuatın öngördüğü süre boyunca saklanır, sonra silinir.'),
    t('Haklarınız (KVKK m. 11): verinizin işlenip işlenmediğini, işlendiyse bilgisini, amacını ve aktarıldığı kişileri öğrenme; eksik ya da yanlış veriyi düzelttirme; silinmesini ya da yok edilmesini isteme ve bunların aktarılan kişilere bildirilmesini isteme; yalnız otomatik analizle aleyhinize çıkan sonuca itiraz etme; kanuna aykırı işleme yüzünden uğradığınız zararın giderilmesini isteme.'),
    t('Başvuru adresi: {contact}', { contact: cfg.contact }),
  ];
}

/** Hakkında / Lisans metni (GPL-3 §5(d) "Appropriate Legal Notices"). */
export function aboutParagraphs(cfg = VIEWER_CONFIG) {
  return [
    t('Sürüm: {version}', { version: [cfg.version, cfg.commit].filter(Boolean).join(' · ') || '—' }),
    'Copyright (C) 2024-2026 VoltCAD contributors',
    t('Bu program özgür yazılımdır: GNU Genel Kamu Lisansı (GPL) sürüm 3 ya da (isteğinize bağlı olarak) sonraki bir sürümünün koşullarıyla dağıtabilir ve değiştirebilirsiniz (GPL-3.0-or-later).'),
    t('Program HİÇBİR GARANTİ olmadan dağıtılır; satılabilirlik ya da belirli bir amaca uygunluk için örtülü garanti de yoktur.'),
    t('DWG dosyaları GNU LibreDWG (GPL-3.0) ile okunur. Diğer bileşenler ve lisansları üçüncü taraf bildirimlerindedir.'),
  ];
}

/** Hakkında penceresindeki bağlantılar: [etiket, adres]. İlki yayımlanan sürümün kaynak kodudur. */
export function aboutLinks(cfg = VIEWER_CONFIG) {
  return [
    [t('Bu sürümün kaynak kodu'), cfg.sourceUrl],
    [t('Lisans metni (GPL-3.0)'), './' + LICENSE_FILE],
    [t('Üçüncü taraf bildirimleri'), './' + NOTICES_FILE],
  ];
}

/** Yardım satırları: yalnız görüntüleyicide çalışan işlemler. [tuş / komut, açıklama, iç komut adı?] */
export function helpRows() {
  return [
    [t('Fare tekeri'), t('Yakınlaştır / uzaklaştır (imleç noktasına)')],
    [t('Orta tuş sürükle / Boşluk+sürükle'), t('Kaydır')],
    [t('Orta tuş çift tık, ZE'), t('Tümünü göster'), 'zoomext'],
    ['Z', t('Yakınlaştırma seçenekleri: pencere, önceki, ölçek…'), 'zoom'],
    ['P', t('Kaydır'), 'pan'],
    ['DI', t('Mesafe ölç (DI)'), 'dist'],
    ['AA', t('Alan / çevre (AA)'), 'area'],
    ['LIST', t('Nesne bilgisi: önce nesneyi tıklayıp seçin'), 'list'],
    ['F3', t('Ölçümde nesne yakalamayı aç / kapat')],
    [t('Ölçek'), t('PDF açıkken: çizimi 1:N ölçeğine getirir; ölçümler gerçek uzunluğu verir')],
    [t('Katman'), t('Göz simgesi katmanı gösterir / gizler; Tümünü aç hepsini gösterir')],
    ['FIND', t('Çizimdeki yazılarda ara')],
    ['LAYOUT, MODEL', t('Paftaya ya da modele geç')],
    ['REVIEWPDF', t('Tarayıcının yazdırma penceresini aç'), 'reviewpdf'],
    ['REVIEWPRINT', t('Model görünümünü veya açık paftayı yazdır'), 'reviewprint'],
    ['REVIEWPUBLISH', t('Bütün paftaları yazdır'), 'reviewpublish'],
  ];
}

const link = (h, label, href) => h('a', { href, target: '_blank', rel: 'noopener noreferrer' }, label);

function open(build) {
  const H = getHost();
  if (!H?.openDlg || !H?.h) return;
  const { h } = H;
  H.openDlg((f, resolve, close) => {
    f.classList.add('vw-dlg');
    const done = (then) => () => { resolve(true); close(); if (typeof then === 'function') then(); };
    const { title, body, extra = [] } = build(h, done);
    f.append(h('h2', {}, title), ...body,
      h('div', { class: 'actions' }, ...extra, h('button', { class: 'btn primary', type: 'button', autofocus: true, onclick: done() }, t('Kapat'))));
  });
}

export function openPrivacy() {
  open((h) => ({ title: t('Gizlilik bildirimi'), body: privacyParagraphs().map((p) => h('p', {}, p)) }));
}

export function openAbout() {
  open((h) => ({
    title: t('Hakkında / Lisans'),
    body: [...aboutParagraphs().map((p) => h('p', {}, p)), h('ul', {}, ...aboutLinks().map(([label, href]) => h('li', {}, link(h, label, href))))],
  }));
}

/** Çevrimdışı kullanım ve ana ekrana ekleme (src/ext/pwa.js): Araçlar menüsü görüntüleyicide gizli olduğundan buradan açılır. */
function offlineButtons(h, done) {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return [];
  return [['pwastatus', t('Çevrimdışı kullanım…')], ['pwainstall', t('Uygulamayı yükle…')]].filter(([k]) => registry.actions[k])
    .map(([k, label]) => h('button', { class: 'btn', type: 'button', onclick: done(() => setTimeout(() => registry.actions[k](), 0)) }, label));
}

export function openHelp() {
  open((h, done) => {
    const tb = h('table');
    for (const [a, b] of helpRows()) tb.append(h('tr', {}, h('td', {}, a), h('td', {}, b)));
    return {
      title: t('Görüntüleyici yardımı'),
      body: [tb, h('p', { class: 'muted' }, t('Düzenleme ve kaydetme bu ücretsiz görüntüleyicide yoktur.'), ' ', link(h, t('Bu sürümün kaynak kodu'), aboutLinks()[0][1]))],
      extra: [...offlineButtons(h, done), h('button', { class: 'btn', type: 'button', onclick: done(openAbout) }, t('Hakkında / Lisans')), h('button', { class: 'btn', type: 'button', onclick: done(openPrivacy) }, t('Gizlilik'))],
    };
  });
}
