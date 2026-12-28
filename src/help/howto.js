// "Nasıl yapılır?": günlük işler için kısa adımlar. Yardım penceresinde sekme, yardım aramasında uygunluk sırasına göre (orderHelp);
// docs/features/nasil-yapilir.md bu listeden üretilir (tools/build-help-index.mjs). Komutlar testte kayıtlara karşı denetlenir.
import { t } from '../i18n.js';
import { tokenize } from '../agent/tools/help.js';

/** [{title, steps: [metin], cmds: [komut], tags?: metin}] — cmds: pencereden doğrudan çalıştırılabilen komutlar; tags: aramada bu işi öne getiren gündelik sözcükler */
export const howtos = () => [
  { title: t('Çizgi, dikdörtgen ve duvar çiz'), cmds: ['LINE', 'RECTANG'], tags: t('çizgi, duvar, dikdörtgen, oda'), steps: [
    t('LINE yazın ya da "Çizgi" düğmesine basın ve ilk noktayı tıklayın. İmleci gideceği yöne götürüp uzunluğu yazın, Enter\'a basın.'),
    t('Bitirmek için yeniden Enter\'a basın. F8 çizgiyi yatay ve düşeyde tutar. Dikdörtgen için RECTANG yazıp iki köşe gösterin.')] },
  { title: t('Sembolleri devreye bağla'), cmds: ['DEVRE'], tags: t('priz, anahtar, armatür, lamba, linye, devre'), steps: [
    t('Sağ paneldeki Sembol sekmesinden priz, anahtar ve armatürleri yerleştirin.'),
    t('Sembolleri seçip DEVRE yazın; pano, devre no ve sembol başına gücü girin.'),
    t('Linye güzergâhı ve etiketi çizilir; güç ve uzunluk pano cetveline aktarılır.')] },
  { title: t('Bütün devreleri otomatik oluştur ve denetle'), cmds: ['AUTODEVRE', 'TESISATDENETIM'], steps: [
    t('AUTODEVRE yazın, devre başına en fazla sembol ve güç sınırını girin; semboller devrelere dağıtılır.'),
    t('TESISATDENETIM atanmamış sembolleri ve cetvelle uyuşmayan devreleri listeler.')] },
  { title: t('Pano cetveli ve tek hat şeması'), cmds: ['PANO'], tags: t('pano, sigorta, kaçak akım, KAK, şalter, faz dengeleme'), steps: [
    t('PANO yazın, panonun ve devrelerin verisini girin. Uygun olmayan değerler satırında gösterilir.'),
    t('"Tek hat + cetveli çizime yerleştir" düğmesine basın ve çizimde yerini gösterin.')] },
  { title: t('Gerilim düşümü ve kablo kesiti'), cmds: ['GERILIMDUSUMU'], steps: [
    t('Kablo güzergâhını (çizgi ya da polyline) seçin ve GERILIMDUSUMU yazın.'),
    t('"Seçimden al" uzunluğu doldurur; güzergâh payı hesapta bu uzunluğa eklenir. Gücü ve gerilimi girince düşüm ve uygun en küçük kesit görünür.')] },
  { title: t('Metraj ve hesap raporu'), cmds: ['METRAJ', 'RAPOR'], steps: [
    t('METRAJ kablo boylarını, şalt malzemesini ve sembol adetlerini listeler; CSV olarak kaydedilir ya da çizime konur.'),
    t('RAPOR bütün panoların hesap raporunu PDF olarak yazar.')] },
  { title: t('Ölçekli PDF ya da yazıcı çıktısı'), cmds: ['PLOT'], tags: t('yazdırma, çıktı, PDF, ölçek'), steps: [
    t('Ctrl+P ile yazdırma penceresini açın; kâğıdı, yazdırma alanını ve ölçeği seçin.'),
    t('Önizlemeyi denetleyin, sonra yazdırın. PDF vektöreldir.')] },
  { title: t('Pafta oluştur ve ölçek ver'), cmds: ['YENIPAFTA'], steps: [
    t('YENIPAFTA yazın, kâğıdı seçin; antetli pafta oluşur.'),
    t('Paftada MV yazıp iki köşe gösterin: görünüm penceresi açılır. Pencereye çift tıklayıp ölçeğini girin.')] },
  { title: t('Bütün paftaları tek PDF yap'), cmds: ['PUBLISH'], steps: [
    t('PUBLISH yazın; geçerli çizimin paftaları listelenir. Başka çizim de ekleyebilirsiniz.'),
    t('Sırayı ve sayfa ayarlarını denetleyip yayınlayın.')] },
  { title: t('AutoCAD kullanan birine dosya ver'), cmds: ['SAVEAS'], steps: [
    t('Ctrl+Shift+S ile DXF 2004 olarak kaydedin ve bu dosyayı gönderin.'),
    t('Pano ve hesap verisi için kendi çalışma dosyanızı .vcad olarak ayrıca saklayın.')] },
  { title: t('Mimari altlığı bağla'), cmds: ['XATTACH', 'PDFIMPORT'], steps: [
    t('DWG ya da DXF altlık için XATTACH yazıp dosyayı seçin; altlık değişince XRELOAD ile yenilenir.'),
    t('Altlık PDF ise PDFIMPORT ile çizgiye çevirerek alın.')] },
  { title: t('İki sürümü karşılaştır'), cmds: ['COMPARE'], steps: [
    t('Yeni çizimi açın, COMPARE yazın ve eski dosyayı seçin; eklenen, silinen ve değişen nesneler renklendirilir.'),
    t('COMPAREEXPORT farkları PDF ya da CSV olarak yazar.')] },
  { title: t('Yalnız bir katmanla çalış'), cmds: ['LAYISO', 'LAYUNISO'], steps: [
    t('LAYISO yazıp katmandan bir nesne seçin; öteki katmanlar kapanır ya da kilitlenir.'),
    t('LAYUNISO katmanları eski hâline getirir.')] },
  { title: t('Kaydedilmemiş çizimi kurtar'), cmds: ['DRAWINGRECOVERY'], steps: [
    t('DRAWINGRECOVERY yazın; otomatik kayıtlar listelenir.'),
    t('Doğru kaydı açın ve yeni bir adla kaydedin. Önceki sürüm çizimin yanındaki .bak dosyasıdır: KURTAR komutuyla açın.')] },
];

/**
 * Sorgudaki bütün kökleri taşıyan işler (yardım araması ile aynı katlama: aksansız, ekli sözcük de bulunur). Tam eşleşme
 * yoksa köklerin en az üçte ikisini (ve en az ikisini) taşıyanlar: "gerilim düşümü nasıl hesaplanır".
 */
export function findHowtos(q, list = howtos()) {
  const w = [...new Set(tokenize(q))];
  if (!w.length) return [];
  const n = list.map((x) => { const s = new Set(tokenize([x.title, x.tags || '', ...x.steps, ...x.cmds].join(' '))); return w.filter((k) => s.has(k)).length; });
  const full = list.filter((_, i) => n[i] === w.length);
  return full.length ? full : list.filter((_, i) => n[i] >= 2 && n[i] * 3 >= w.length * 2);
}

/**
 * Yardım aramasının gösterim sırası: uygunluğa göre [{guide} | {doc}]. Komut adı arandıysa önce komutun kendi sayfası, sonra o komutla
 * yapılan işler, sonra komutu anan sayfalar; konu arandıysa başlığı uyan işler öndedir. Yalnız adımlarında geçen işler sondadır.
 * @param {(cmd: string) => boolean} isCmd  işin komutu aranan komut mu (takma ad dâhil)
 */
export function orderHelp(q, guides, results, isCmd = () => false) {
  const doc = (x) => ({ doc: x }), guide = (x) => ({ guide: x }), own = results.filter((r) => r.level >= 3);
  const w = [...new Set(tokenize(q))], titled = (g) => { const s = new Set(tokenize(`${g.title} ${g.tags || ''}`)); return w.filter((k) => s.has(k)).length * 3 >= w.length * 2; };
  const near = guides.filter((g) => (own.length ? g.cmds.some(isCmd) : g.cmds.some(isCmd) || titled(g)));
  // komutun sayfası yalnız AutoCAD istem tablosuysa (İngilizce istemler) kısa adımlar önce gelir
  if (near.length && own.length && own.every((r) => /komut-esligi\.md$/.test(r.file))) return [...near.map(guide), ...own.map(doc), ...results.filter((r) => !own.includes(r)).map(doc), ...guides.filter((g) => !near.includes(g)).map(guide)];
  return [...own.map(doc), ...near.map(guide), ...results.filter((r) => !own.includes(r)).map(doc), ...guides.filter((g) => !near.includes(g)).map(guide)];
}

/** docs/features/nasil-yapilir.md içeriği (Türkçe kaynak metin) */
export function howtoDoc(list = howtos()) {
  return `# Nasıl yapılır?\n\nGünlük işlerin kısa adımları. Programda: F1 → "Nasıl yapılır?". <!-- geliştirici -->Bu dosya \`src/help/howto.js\` listesinden üretilir (\`node tools/build-help-index.mjs\`); elle düzenlemeyin.<!-- /geliştirici -->\n\n${
    list.map((x) => `## ${x.title}\n\n${x.steps.map((s, i) => `${i + 1}. ${s}`).join('\n')}\n\nKomutlar: ${x.cmds.map((c) => `\`${c}\``).join(', ')}\n`).join('\n')}`;
}
