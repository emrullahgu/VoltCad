# Ücretsiz web görüntüleyici (Ü6.6)

Ürünleşme planı (`docs/arastirma/2026-12-21-urunlesme-plani.md` §2, §7, §8.1 Ü6.6, §9 karar 11): DWG / DXF / PDF
açan, katman, ölçüm, pafta ve yazdırma sunan, **kayıt ve düzenleme içermeyen** ücretsiz web ürünü. Kendi alan
adında barındırılır, analitik içermez, "VoltCAD Pro satın al" bağlantısı taşır. <!-- geliştirici -->Temeli Dalga 4C salt okunur inceleme
modudur ([review-mode](review-mode.md)).<!-- /geliştirici -->

## Kullanıcı ne alır

- Tarayıcıda DWG (R14 – 2018+), DXF, vektörel ve **taranmış** PDF açma (taranmış sayfa resim olarak gösterilir). Dosya bilgisayardan çıkmaz.
- Katman görünürlüğü, mesafe ve alan ölçümü, nesne bilgisi (LIST), pafta (layout) seçimi, 3B gezinme.
- **Yazdır** düğmesi, Ctrl+P (macOS'ta ⌘P), `REVIEWPRINT` ve `REVIEWPDF` tarayıcının yazdırma penceresini açar.
  Modelde mevcut görünüm, paftada kâğıt alanı ve görünüm pencereleri basılır. `REVIEWPUBLISH` bütün paftaları sırayla basar.
  Çıktı A3'e sığdırılan renkli görüntüdür. Ölçekli çıktı için tam düzenleyici gerekir.
  Görüntüleyici dosya indirmez. Bellek sınırında paftaları tek tek yazdırın.
  Yazdırılmayan (NoPlot) katmanlar ve Defpoints basılmaz.
  Yüklenmesi süren resimler bütün paftalar için beklenir (en çok 15 sn); açılamayan resim yazdırmayı durdurmaz, sayısı bildirilir.
  Beklerken başka dosya açılırsa ya da pafta değişirse baskı başlamaz.
- **PDF ölçeği:** PDF açıkken inceleme çubuğundaki *Ölçek* düğmesi. Paftada yazan N girilir ya da son *Ölç* sonucunun gerçek
  uzunluğu yazılır; ölçümler bundan sonra gerçek boyutu (mm) verir. `50`, `1:50` ve `1/50` geçerlidir. `1.250` gibi ondalık mı
  binlik mi belli olmayan sayı reddedilir (`1250` ya da `1,25` yazın); yalnız metre biriminde 1,250 kabul edilir.
- Parolalı PDF'te parola sorulur. Parola saklanmaz.
- Üst çubukta *Gizlilik* (KVKK aydınlatma), *Hakkında / Lisans* (sürüm, GPL-3, kaynak kodu) ve *VoltCAD Pro satın al*
  bağlantısı. *?* düğmesi yalnız görüntüleyicide çalışan işlemleri listeler; dar ekranda gizlilik ve lisans oradan açılır.
  *Çevrimdışı kullanım…* ve *Uygulamayı yükle…* da bu penceredeki düğmelerdir.

Görüntüleyicide olmayanlar: kaydetme (DXF / VCAD / DWG), dışa aktarma menüsü, çizim ve değiştirme komutları, geri al /
yinele, yeni pafta, LISP / betik yükleme, yapay zekâ ajanı, elektrik ve aydınlatma hesapları, ön kontrol / revizyon etki
raporu / proje dosyası paketi, hesap ve lisans, bulut depo, uygulama güncelleme penceresi, otomatik kayıt (.sv$).
`GIZLILIK`, `YASAL` / `KVKK` ve `CEREZ` komutları görüntüleyicinin gizlilik bildirimini, `HAKKINDA` lisans penceresini açar.
Çift tık düzenleme penceresi açmaz: nesneyi seçer ve Özellik sekmesini gösterir.

<!-- geliştirici -->

## Derleme

```
npm run build:viewer        # → dist-viewer/ (index.html, sw.js, assets/, viewer-report.json)
npm run preview:viewer      # yerel önizleme
```

Ortam değişkenleri (derleme anında; gizli bilgi değildir):

| Değişken | Anlamı | Verilmezse |
|---|---|---|
| `VITE_VIEWER_DOMAIN` | özel alan adı (kanonik bağlantı, gizlilik metni) | `goruntuleyici.voltcad.invalid` |
| `VITE_VIEWER_PRO_URL` | "VoltCAD Pro satın al" bağlantısı (yalnız `https://`) | `https://voltcad.invalid/pro` |
| `VITE_VIEWER_CONTACT` | KVKK başvuru adresi (e-posta ya da `https://` sayfa) | `kvkk@voltcad.invalid` |
| `VITE_VIEWER_CONTROLLER` | KVKK veri sorumlusu: ünvan ve açık adres | `[VITE_VIEWER_CONTROLLER]` |
| `VITE_VIEWER_SOURCE_URL` | yayımlanan sürümün kaynak kodu (`https://`; `{version}` ve `{commit}` doldurulur, ör. `https://…/tree/v{version}`) | `https://voltcad.invalid/kaynak` |
| `VITE_VIEWER_LOG_DAYS` | isteğe bağlı: erişim günlüğünün saklama süresi (gün). Sunucu ayarıyla aynı olmalı | süre belirtmeyen genel ifade |
| `VITE_VIEWER_COMMIT` | isteğe bağlı: git olmayan ortamda commit | `git rev-parse` |
| `VITE_VIEWER_RELEASE` | `1`: yer tutucu ya da geçersiz değer kalmışsa derleme durur | yalnız uyarı |

**Yayın derlemesini `VITE_VIEWER_RELEASE=1` ile yapın.** Yer tutucularla derlenirse derleme bir uyarı yazar. `.invalid` alan adları hiçbir zaman gerçek bir adrese çözümlenmez.

<!-- /geliştirici -->

## Nasıl çalışır

| Parça | Dosya |
|---|---|
| Giriş sayfası (kimlikler `index.html` ile aynı; test denetler) | `viewer.html` |
| Giriş betiği: dil kataloğu → görüntüleyici kilidi → uygulama kabuğu | `src/viewer/boot.js` |
| Kalıcı inceleme modu, arayüz sadeleştirme, sürükle-bırak süzgeci | `src/viewer/app.js` |
| Dosya açma, PDF çözümleme ve yazdırma | `src/viewer/open.js`, `src/viewer/pdfopen.js`, `src/viewer/print.js` |
| Gizlilik, Hakkında / Lisans ve yardım pencereleri | `src/viewer/dialogs.js` |
| PDF ölçeği (1:N) | `src/viewer/pdfscale.js` |
| Eski kurtarma kaydının silinmesi | `src/viewer/recovery.js` |
| `THIRD-PARTY.txt` üretimi | `tools/viewer-notices.mjs` |
| Pakete girmeyen eklentiler ve glob dönüşümü | `src/viewer/manifest.js` |
| CSP ve güvenlik başlıkları (tek kaynak) | `src/viewer/csp.js` |
| Alan adı, bağlantılar, veri sorumlusu, kaynak kodu ayarı | `src/viewer/config.js` |
| Görünüm PDF / yazdır komutları | `src/ext/reviewprint.js` |
| WASM yapıştırıcılarındaki `new Function` kullanımının kaldırılması | `src/viewer/noeval.js` |
| Vite derleme hedefi | `vite.config.viewer.js` |

<!-- geliştirici -->

### Düzenleme neden yapılamaz (iki katman)

1. **Pakette yok.** `src/main.js` eklentileri `import.meta.glob('./ext/*.js', { eager: true })` ile yükler.
   Görüntüleyici derlemesi bu satırı, dosyayı değiştirmeden, `VIEWER_EXCLUDED_EXT` listesindeki eklentileri dışlayan olumsuz desenli bir glob'a çevirir
   (yapay zekâ ajanı, hesap / lisans / bulut / güncelleme, elektrik / aydınlatma / güneş hesapları, dizi / ötele / akıllı ölçü gibi çizim araçları, DWG ve
   3B dışa aktarma, otomatik kayıt…). Dışlama ölçütü testlidir (`tests/web-viewer.test.js`):
   - dışlanan modülün kaydettiği her komut inceleme modunda **yasaktır**; izinli (görüntüleme) komut taşıyan modül
     dışlanamaz. İstisna `VIEWER_DROPPED_ALLOWED`: tam düzenleyicinin inceleme modunda zararsız, ama görüntüleyicinin konusu
     olmayan komutlar (lisans durumu, bulut ayarı / kilidi, güncelleme, ön kontrol, revizyon etkisi, reaktif ceza PDF'i);
   - dışlanan modül yalnız *düşürülebilir* kanca kaydeder (hesap sekmesi, rapor, dışa aktarma, DXF yazıcı, commit
     kancası…). Çizimin açılmasını ya da görünmesini etkileyen kanca (yükleme, varlık çizimi, tarama kurucu, 3B ekleri,
     dosya içe aktarıcı, katman paneli) taşıyan modül pakette kalır. İstisna `EXCLUDED_SAFE_HOOKS`: bulut bağı, DWG kayıt
     baytları ve VoltCAD'in kendi etiketleri / `.vcad` verisi gibi DWG, DXF ve PDF görünümünü değiştirmeyen kancalar (gerekçe satırda);
   - pakette kalan hiçbir modül dışlanan modülü içe aktarmaz; derleme sonunda paket yeniden taranır ve dışlanan bir
     modül ya da `VIEWER_FORBIDDEN_DIRS` klasörlerinden (bulut, lisans, güncelleme, sözleşmeler, YZ sağlayıcıları) bir
     dosya pakete girmişse **derleme durur**;
   - `public/legal/` (ücretli ürünün satış sözleşmesi ve KVKK sayfaları) çıktıya ve çevrimdışı önbellek planına girmez
     (`VIEWER_EXCLUDED_PUBLIC`): görüntüleyicinin gizlilik ve Hakkında metinleri kendisinindir.
   Kısıt çözücüsü (PlaneGCS), elektrik hesap raporu (yasak `RAPOR` komutu), pano ve metraj pencereleri ile metraj hesabı (yasak `PANO`, `METRAJ`), gizli Hesap sekmesi, Word rapor yazıcısı, menü ve şerit tablosu, yasak olan kural denetimi (`KURALDENETIM`, MESAJLAR) ile hesap kuralı paketleri, 3B katı oluşturma komutları ve hiçbir
   parçanın başvurmadığı işçi dosyaları da pakete girmez. PWA çekirdeği 5 MB'ın altındadır (ham). 3B görünümün çizim motoru ayrı gruptadır: ilk 3B kullanımında ya da *Çevrimdışı kullanım* penceresinden iner. İlk ziyaret için
   çekirdek ve en büyük dil kataloğu toplamı yaklaşık 2,0 MB (gzip). DWG/DXF işçisi ve WASM (8,4 MB ham),
   pdf.js ve dil katalogları ilk kullanımda iner. Ölçüm `pwa-plan.json` dosyasındadır.

   **İlk yüklemeyi küçük tutan tablo** (`src/viewer/manifest.js` `VIEWER_IMPORTS`). Kaynak dosyalar ve tam program değişmez; derleme şu
   içe aktarmaları değiştirir, satır bulunamazsa durur:
   - *geç yüklenen* (`to`): LISP yorumlayıcısı ve komut motoru (komut satırına ilk `(…)` ifadesi, paletteki betik), çizim karşılaştırma
     (`KARŞILAŞTIR`, `-KARŞILAŞTIR`), DXF yama yazıcısı (yalnız `DOSYARAPORU`). Vekil modüller: `src/viewer/latelisp.js`, `latecompare.js`,
     `latepatch.js`; komut bekleyişi `late.js`;
   - *düşürülen* (`drop`): yalnız yasak komutların kullandığı DXF / Word yazıcıları, elektrik hesap raporu, PANO ve METRAJ pencereleri, hesap sekmesi, blok temizleme ve denetim, kural paketleri, kırpma
     yardımcıları, menü tanımları, yazı düzenleyicisi. Adları, çağrılınca modülü söyleyen hata verir.

   Bu parçalar `ek` önbellek grubundadır (*Ek araçlar*): komutla iner, ilk çizim açıldıktan sonra da çevrimdışı kullanım için arka planda
   saklanır. İndirilemezse ileti çıkar, komut yeniden verilince yeniden denenir; beklerken Esc LISP ifadesini iptal eder, başlatılmış başka
   bir aracı geç gelen komut kesmez. `VIEWER_LATE_MODULES` listesindeki bir modül yeniden ilk yüklemeye girerse derleme durur; zinciri
   `tests/web-viewer-ilkyukleme.test.js` yazar. Yeni bir eklenti yalnız bir sabit için büyük bir modül istiyorsa sabiti küçük bir modüle
   taşıyın (`src/lispbase.js`, `src/xrefflag.js` gibi).

   Pakette kalan yeni birimler (açma / görünüm / çıktı için gerekli): `plot.js` (pafta sayfa ayarı ve yazdırılmayan katman
   bilgisi), `plotstyles.js` (CTB renkleri), `dimstyle.js`, `blocks.js` (iç içe blok koruması), `shxfonts.js`, `tesslimit.js`
   (eksik çizim uyarısı), `cmdline.js`, `cmdwrap.js`, `draftaids.js`, `statusbar.js`, `ctxmenu.js`. Bunlardaki düzenleme
   komutları çalışma anında reddedilir. `PUBLISH` yerine `REVIEWPUBLISH` kullanılır (yayın listesi projeye yazılır).
2. **Çalışma anında kilitli.** Pakette kalan çekirdek düzenleyici (`src/editor.js`) ve görüntülemeye gereken
   eklentilerdeki düzenleme komutları kilitli inceleme moduyla engellenir: komut süzgeci (yasak ya da sınıflanmamış
   komut çalışmaz, "Ücretsiz görüntüleyicide bu komut yok" iletisi), belge düzeyinde commit / geri al / yinele
   koruması, kaydetme kısayolları ve düğmeleri, pafta "+" düğmesi. Moddan çıkış (Çık, `INCELE`, `VCREVIEW` → 0)
   reddedilir (`lockReview`, `src/ext/review.js`).

<!-- /geliştirici -->

<!-- geliştirici -->

### Dil katalogları

`tools/viewer-locales.mjs` her dilin ~100 kataloğunu derlemede tek dosyada birleştirir ve görüntüleyiciden erişilen kaynak
dosyalardaki dizgilere süzer (`t(değişken)` ile çevrilen tablo metinleri de korunur). Birleştirme sırası tam üründekiyle
aynıdır. Taramanın bulamadığı bir modül pakete girerse derleme durur.

<!-- /geliştirici -->

### Telefon, tablet ve çevrimdışı

- 900 px ve altında üst çubukta Aç, Pro bağlantısı, panel ve *?* öne çıkar. Dokunmatik +/−/sığdır/büyüteç düğmeleri
  inceleme çubuğunun altında başlar; geri al / yinele düğmeleri ve iki/üç parmak dokunuşu salt okunur modda yoktur.
- Android ve iOS'ta dosya seçicinin uzantı süzgeci kaldırılır (sistem .dwg türünü tanımayabilir); seçilen dosya yine denetlenir.
- Sonu eksik (yarım inmiş) DXF okunabilen bölümüyle açılır ve kapatılana kadar duran bir uyarı gösterilir (`src/dxf/dxfend.js`, `src/ext/openguard.js`). Aynı uyarı karşılaştırma, yayın, içerik alma, standart ve dış referansta okunan dosyalar için de gösterilir.
- Açma sürerken ikinci istek reddedilir. <!-- geliştirici -->DWG/DXF işçisi yerinde kayıt için kaynak kopyası oluşturmaz.<!-- /geliştirici -->
  PDF boyutu cihaz bütçesinin dörtte birini aşarsa okumadan önce onay istenir.
- Açılan türün okuyucusu çevrimdışı önbelleğe istenir. *? → Çevrimdışı kullanım* penceresinde durumu denetleyin.
  Güncelleme sonrası açık çizimi yeniden seçmek gerekir. Başka sekmede *Yenile* denince çizim açık olan sekme kendiliğinden
  yenilenmez, şerit gösterir. O sekmede yeni dosya açmadan önce yenileyin: eski sürümün önbelleği silinmiştir.
- Paylaşım hedefi DWG, DXF ve PDF alır. Android'in genel türle (`application/octet-stream`) ya da uzantısız gönderdiği
  dosyanın türü ilk baytlardan bulunur.

### PDF açma

Tam düzenleyicide PDF *içe aktarma*, içeriği geçerli çizime ekler. Görüntüleyicide PDF *açma*dır: içerik yeni
bir çizim olarak tek adımda yüklenir, bu yüzden belge koruması delinmez, geri alma adımı ve
işlem günlüğü kaydı oluşmaz. Ekleme noktası, dönme, katman kipi gibi düzenleme seçenekleri sorulmaz; yalnız çok sayfalı
PDF'te sayfa sorulur. PDF önce tümüyle çözümlenir: bozuk, boş, parolası girilmeyen ya da açılamayan PDF'te açık
çizim olduğu gibi kalır. Sayfa içeriğinin bir bölümü hasarlıysa okunabilen bölüm açılır ve öğelerin eksik olabileceği söylenir.

Ölçek değişince nesneler kopyada büyütülüp yeniden yüklenir; bakılan yer ve katman görünürlüğü korunur. Ölçek
bütün sayfalar için tektir ve saklanmaz (dosya yeniden açılınca 1:1). Yatay ve düşey ölçeği farklı taramalar düzeltilmez.

Telefon, tablet ve 2 GB veya daha az bellek bildiren cihazlarda bir açılışta en çok 32 sayfa ve 150 bin nesne,
diğerlerinde 128 sayfa ve 300 bin nesne işlenir. Sınır aşılırsa açık çizim korunur;
tek sayfalı PDF ya da çok sayfalı dosyadan seçilen tek sayfa eksik çizilmez, resim olarak açılır. PDF'teki beyaz çizgi, dolgu ve yazı kâğıt (zemin) renginde çizilir.

Vektörü olmayan ya da resimleri sayfanın yarısından çoğunu kaplayan sayfa pdf.js ile çizilip kâğıt ölçüsünde (mm) `IMAGE`
olarak `PDF_RESIM` katmanına konur (`src/viewer/pdfraster.js`; en çok 300 dpi). Piksel bütçesi telefonda sayfa başına 8, toplam
24 milyon; masaüstünde 24 / 96 milyondur. Bütçeye sığmayan sayfalar gösterilmez ve sayısı bildirilir. JBIG2 ve JPEG 2000 çözücüleri
`pdfwasm/` klasöründen yalnız gerekince iner (lisansları yanındadır).

Gömülü olmayan Çince, Japonca ve Korece yazılar için Adobe karakter tabloları `pdfcmaps/` klasöründedir (BSD, 168 küçük dosya). Yalnız
gereken tablo iner; çevrimdışı plana girmez, bir kez kullanılınca önbellekte kalır. pdf.js'in eski tarayıcı (`legacy`) derlemesi kullanılır:
çağdaş derleme iOS 17 / 18 gibi bir iki yıllık tarayıcılarda hiçbir PDF açamaz.

<!-- geliştirici -->

### Lisans yükümlülüğü (GPL-3)

Paketi web'de yayımlamak "conveying" sayılır (plan §2.2). Derleme `LICENSE.txt` ve `THIRD-PARTY.txt` dosyalarını pakete
koyar; *Hakkında / Lisans* penceresi sürümü, commit'i, garanti reddini ve kaynak kodu bağlantısını gösterir.
`VITE_VIEWER_SOURCE_URL`, yayımlanan pakete **karşılık gelen** kaynağa (sürüm etiketi ya da commit) gitmeli ve paket
yayında kaldıkça açık kalmalıdır; değiştirilmiş, commit'lenmemiş ağaçtan yayın yapmayın.

<!-- /geliştirici -->

## Gizlilik ve güvenlik

- <!-- geliştirici -->Ağ: sayfa yalnız kendi kaynağından dosya yükler. CSP `connect-src 'self' data: blob:`; yapay zekâ sağlayıcıları,
  eklenti depoları, CDN'ler, yerel ağ ve `ws:` yoktur.<!-- /geliştirici --> `eval` yok (`'wasm-unsafe-eval'` yalnız DWG okuyucu
  WebAssembly derlemesi için). Görüntüleyici kodunda `fetch`, `sendBeacon`, analitik kitaplığı yoktur .
- Yerel saklama: tarayıcı görünüm tercihlerini ve uygulama dosyalarını bu cihazda tutabilir. Otomatik kayıt
  (.sv$) eklentisi görüntüleyici paketinde yoktur; uygulama kabuğunun kendi kurtarma kaydı da oluşmaz (belge hiç
  "kaydedilmemiş" olmaz), varsa eskisi başlangıçta silinir ve işlem günlüğü kapalıdır. Bu yüzden görüntüleyiciyi tam düzenleyiciyle aynı kaynakta
  (origin) yayımlamayın: düzenleyicinin kurtarma kaydı da silinir. Son dosya kopyaları kapalıdır. İşletim sistemi
  paylaşım hedefi gelen dosyayı açılışta silinen geçici önbelleğe alır. `?file=` ile uzaktan açma kapalıdır.
- Gizlilik bildirimi (üst çubuk → *Gizlilik*): KVKK m. 10 öğeleri — veri sorumlusu, işlenen veri ve amaç, hukuki sebep,
  toplama yöntemi, aktarım, saklama süresi, m. 11 hakları ve başvuru adresi. Bildirim metni hukuki danışmanlık yerine
  geçmez; hukuki sebep ve aktarım bölümünü (özellikle sunucu yurt dışındaysa KVKK m. 9) yayından önce hukukçunuza
  denetletin<!-- geliştirici --> (plan §2 Türkiye yasal yükümlülükler)<!-- /geliştirici -->.

<!-- geliştirici -->

### İşçiler ve `unsafe-eval`

Web işçileri CSP'yi sayfanın `<meta>` etiketinden değil, kendi HTTP yanıtlarının başlığından alır. DWG okuyucunun
(libredwg) ve kısıt çözücünün (planegcs) emscripten yapıştırıcısı `new Function` kullanır; başlıkla sunulan sıkı CSP'de
bu, hiçbir DWG / DXF'in açılmamasına yol açar. `'unsafe-eval'` eklemek yerine derleme bu üreteçleri aynı davranışlı
kapanışlara çevirir (`src/viewer/noeval.js`) ve çıktıda kod üretimi kalmışsa durur. Kütüphane sürümü yükseltilince
desenler tutmazsa test ve derleme hata verir. Bu yüzden siteyi yayına alırken başlıklarla birlikte deneyin:
yalnız `<meta>` ile (ör. `npm run preview:viewer`) yapılan deneme bu tür sorunları göstermez.

<!-- /geliştirici -->

<!-- geliştirici -->

## Barındırma

Örnekler: [`docs/hosting/viewer/Caddyfile`](../hosting/viewer/Caddyfile),
[`docs/hosting/viewer/nginx.conf`](../hosting/viewer/nginx.conf). İkisi de `src/viewer/csp.js` ile birebir aynı
başlıkları gönderir (test sapmayı yakalar):

| Başlık | Değer / amaç |
|---|---|
| `Strict-Transport-Security` | `max-age=63072000; includeSubDomains` (2 yıl). HSTS preload listesine başvuru alan adı sahibinin kararıdır: bir kez listeye girince bütün alt alan adları yalnız HTTPS ile açılabilir |
| `Content-Security-Policy` | `<meta>` sürümüne ek olarak `frame-ancestors 'none'` (yalnız başlıkta geçerli; başka sitenin çerçevesine gömülmeyi engeller) |
| `X-Content-Type-Options` | `nosniff` |
| `Referrer-Policy` | `no-referrer` |
| `X-Frame-Options` | `DENY` (eski tarayıcılar için) |
| `Cross-Origin-Opener-Policy`, `Cross-Origin-Resource-Policy` | `same-origin` |
| `Permissions-Policy` | kamera, mikrofon, konum, ödeme, USB, seri, HID, Bluetooth, konu reklamcılığı kapalı |

Yükleme sırası: önce `assets/` (eski dosyaları silmeden), sonra diğer dosyalar, en son `index.html` ve `sw.js`. Aksi
hâlde yeni `index.html`'i alan ziyaretçi henüz kopyalanmamış bir parçada 404 alır. Örnekler 404 yanıtını uzun süreli
önbelleğe aldırmaz.

Önbellek: `assets/` altındaki adları hash'li dosyalar bir yıl ve `immutable`; `index.html`, `sw.js` ve
`manifest.webmanifest` her istekte yeniden doğrulanır (`no-cache`). Çevrimdışı önbellek (service worker) tam
düzenleyiciyle aynı katmanlı plandır (`docs/features/pwa.md`).

Özel alan adı: `goruntuleyici.voltcad.invalid` yer tutucusunu (derleme: `VITE_VIEWER_DOMAIN`; sunucu yapılandırması)
kendi alan adınızla değiştirin. Erişim günlüğünün saklama süresini yasal yükümlülüğünüze göre ayarlayın; günlükleri
analitik aracına aktarmayın.

<!-- /geliştirici -->

## Bilinen sınırlamalar

- Çekirdek düzenleyici kodu (`src/editor.js`) uygulama kabuğunun parçası olduğu için pakettedir; çizim komutları
  çalışma anında reddedilir. Kabuğun ayrı bir salt görüntüleme sürümü bu birimin kapsamı dışındadır.
- Tutamaçlar yalnız seçimi gösterir: tıklamak, sürüklemek ya da üzerinde beklemek düzenleme başlatmaz.
- Özellikler sekmesi değerleri gösterir; alanlar tıklanamaz (değişiklik zaten belge korumasına takılır).
- Görüntüleyicide yalnız DWG, DXF ve PDF açılır; `.vcad`, resim, CSV, LISP ve betik dosyaları reddedilir (dosya
  seçicide "Tüm dosyalar" seçilse ya da dosya paylaşılsa da). Yüklenen uygulamanın (PWA) dosya
  ilişkilendirmesi ve işletim sistemi paylaşım hedefi de bu üç türdür.
- Taranmış PDF'te nesne yakalama, katman ve nesne bilgisi yoktur; ölçüm, *Ölçek* girilmedikçe kâğıt mm'sidir. Vektörel sayfadaki küçük resimler (logo) gösterilmez; açılış iletisinde söylenir.
- Telefon düzeni, jestler ve çevrimdışı açılış statik denetim ve Node testleriyle sınandı; gerçek cihazda doğrulanmalıdır.
- PNG, SVG ve PDF indirme kapalıdır. Tarayıcının yazdırma seçenekleri cihaza bağlıdır.

## Testler

`tests/web-viewer-build.test.js`: gerçek Vite derlemesi (geçici klasöre): `index.html` ve CSP, dışlanan modüller, kod
üretimi, lisans dosyaları, sürüm / kaynak bağlantısı, yayın derlemesinin yer tutucuda durması.

`tests/web-viewer-ilkyukleme.test.js`: ilk yüklemeye girmemesi gereken modüller, içe aktarma tablosu, geç yükleme (hata, yeniden deneme, beklerken
ikinci komut, Esc), önbellek grubu.

`tests/web-viewer-mobil.test.js`: DWG/DXF örnekleri, dosya açma, PDF sınırları, PDF ölçeği, parola ve hasarlı içerik, yazdırmada resim bekleme, katalog süzgeci, önbellek grupları, telefon düzeni ve pafta baskısı.

`tests/web-viewer.test.js`: dışlama ölçütü (komut sınıfı, kanca türü, sistem değişkeni kullanımı), içe aktarma
grafiği, glob dönüşümü, derleme eklentisi (CSP, alan adı, paket ihlali, `index.html`), CSP darlığı, barındırma
örnekleriyle eşleşme, `viewer.html` kimlikleri ve dış kaynak / analitik yokluğu, yapılandırma doğrulaması, kilitli
inceleme modu, belgenin hep temiz kalması ve kurtarma kaydı, PDF açma (vektörsüz / bozuk PDF dâhil), REVIEWPDF işi
(birimler, PDF içeriğindeki kalınlıklar), KVKK ve lisans metinleri, dosya türü süzgeci, PWA bildirimi, kod üretimi yasakken gerçek
libredwg ile DWG açma. Komut sınıflandırması: `tests/review-mode.test.js`.
