# Çizim sekmeleri (Ü5.9)

Birden çok çizim aynı pencerede, her biri kendi sekmesinde açılır. NEW ve OPEN yeni sekme açar; aynı dosya ikinci kez açılmaz,
sekmesine geçilir. Her sekmenin belgesi, geri alma yığını, görünümü, paftası, geçerli özellikleri, seçimi, kayıt yolu, dosya
kilidi, kurtarma kaydı ve pano / hesap projesi ayrıdır.

## Kullanım

| İşlem | Masaüstü | Tarayıcı |
|---|---|---|
| Yeni çizim | Ctrl+N, çubukta + | Alt+N |
| Sonraki / önceki çizim | Ctrl+Tab / Ctrl+Shift+Tab | Alt+PageDown / Alt+PageUp |
| Kapat | Ctrl+F4, orta tık, × | Alt+W, orta tık, × |

- Kaydedilmemiş çizimin adının yanında * görünür. Kapatırken Kaydet / Kaydetme / Vazgeç sorulur.
- Uygulama kapanırken birden çok (ya da görünmeyen) kaydedilmemiş çizim varsa her biri sekmesi öne getirilerek ayrı sorulur;
  tek ve görünen çizimde işletim sisteminin penceresi yeter. Vazgeç, hiçbir şeyi kapatmaz.
- Menüler: Dosya > Tüm çizimleri kaydet; Pencere > Çizim sekmeleri.
- Sağ tık menüsü: kaydet, tümünü kaydet, kapat, diğerlerini / tümünü kapat, tam dosya yolunu kopyala, sola / sağa taşı.
- Sekmeler sürüklenerek sıralanır. Üzerinde beklenince önizleme ve tam yol çıkar.
- Klavye: çubukta oklar, Home / End, Enter, Delete, Shift+F10.
- Nesneler çizimler arasında Ctrl+C / Ctrl+V ile kopyalanır.

| Komut | Türkçe | İş |
|---|---|---|
| FILETAB / FILETABCLOSE | SEKMECUBUGU / SEKMECUBUGUGIZLE | Çubuğu göster / gizle |
| NEXTDRAWING / PREVDRAWING | SONRAKICIZIM / ONCEKICIZIM | Çizim değiştir |
| CLOSEALL / CLOSEALLOTHER | TUMUNUKAPAT / DIGERLERINIKAPAT | Toplu kapat |
| SAVEALL | TUMUNUKAYDET | Kirli çizimleri sırayla kaydet |
| RESTORESESSION | SONOTURUM | Son oturumdaki çizimleri aç |

Değişkenler: `FILETABSTATE` (salt okunur), `FILETABPREVIEW` (0/1), `TABRESTORE` (0/1; 1 ise son oturum açılışta kendiliğinden açılır).

## Dosyalar

| Dosya | Görev |
|---|---|
| `src/tabs/model.js` | Saf liste mantığı, kısayollar, bellek uyarısı eşikleri |
| `src/tabs/manager.js` | Sekme yöneticisi: açma, geçiş, kapatma, kurtarma kaydı |
| `src/tabs/state.js` | Geçişte taşınan app / editör / görünüm alanları |
| `src/tabs/session.js` | Kurtarma kayıtlarının anahtarları, pencere kilidi, son oturum listesi |
| `src/tabs/projects.js` | DWG / DXF başına pano projesi (bu cihazda, en çok 60 dosya) |
| `src/ext/filetabs.js` | Çubuk, komutlar, pencereler |
| `src/savedrawing.js` | Kayıt akışı; bağlı dosya, biçim ve disk özeti belge başına ([kayit-akisi](kayit-akisi.md)) |
| `tests/u5-sekme*.test.js` | Testler |

## Geçiş kuralları

- Geçiş eşzamanlı tek bloktur: süren komut kendi çizimi etkinken iptal edilir, durum saklanır, belge değişir, durum geri yüklenir.
- Süren kayıt beklenir (`holdTabs(söz, {hard: true})`). Bitmeyen işlem varken ya da kalıcı pencere açıkken geçilmez.
- Kurtarma kaydı: değişen her çizim ayrı kayda yazılır (değişiklikten yaklaşık 3 sn sonra, en az 15 sn arayla; ayrıntı: [masaustu](masaustu.md)). Kaydedince ve kapatınca silinir.
  Açılışta yalnız sahipsiz kayıtlar tek pencerede listelenir; başka açık pencerenin kayıtları listelenmez.
- Yeniden yükleme (REVERT, diskte değişen dosya) kaydedilmemiş değişiklik varsa sorar.
- SAVEALL ve kapatırken kaydetme, arka plandayken diskte değişen dosyanın üzerine yazmaz; o çizim ve sorusu görünür kalır.
- Bir çizim, başka sekmede açık olan dosyanın üzerine kaydedilmez. Kayıt penceresinde (masaüstü ve tarayıcı) seçilen dosya için de geçerlidir.
- Palette ya da şeritte yazılmakta olan değer geçişten önce kendi çizimine işlenir; kapatırken komut iptal edilir, sonra sorulur.
- Bir soru açıkken gelen dosya, pencere kapanana dek bekler; sorunun ait olduğu çizim değişmez.
- Kapanışta "Hayır, kaydetme" denen çizim yeniden sorulmaz ve kurtarma kaydı silinir; pencere kapanmazsa ya da çizim değişirse yine sorulur.
- DXF / DWG'de "Hayır, kaydetme", bu bilgisayarda saklanan proje bilgisini ve pano verisini de son kayda, kayıt yoksa açılışa döndürür; soru penceresi bunu söyler. Öbür dosyaların kayıtlarına dokunulmaz. Kurtarma kaydı silinirse de aynısı olur. Farklı kaydettiğiniz çizimin ilk dosyasındaki veri olduğu gibi kalır.
- Yalnız ekrandaki çizim kaydedilmemişse soru işletim sistemi penceresinde sorulur. Orada "Kaydetmeden çık" (macOS: "Kaydetmeden kapat") da o çizimin kurtarma kaydını siler; yeni açılışta sunulmaz. İptal, çökme ve birden çok kaydedilmemiş çizimde yanıtsız kalan soru kayıtlara dokunmaz.
- `.vcad` çiziminde ve hiç kaydedilmemiş yeni çizimde pano projesi değişince çizim kaydedilmemiş sayılır: pano listesi, kaynak / trafo, rapor kapağı ve ek hesap ayarları. Yalnız pencere açmak, etkin panoyu değiştirmek ya da hesap penceresinin kendiliğinden oluşturduğu başlangıç ayarları sayılmaz. Ctrl+S'te, SAVEALL'da ve kapatırken önce `.vcad` önerilir.
- Çizim açmadan girilen panolar başka yerde saklanmaz. Bunların ardından bir dosya açılırsa panolar önce yeni bir çizim sekmesine alınır, dosya ayrı sekmede açılır.
- DXF / DWG çiziminde pano projesi değişince çizim kaydedilmemiş sayılmaz: bu dosyalar projeyi taşıyamaz, kaydetmek bir şey eklemez. Proje en geç 1 saniyede bu bilgisayarda dosyanın yoluyla saklanır ve dosya yeniden açılınca gelir. Hangi verinin dosyaya yazılmadığı (pano, arazi yüzeyi, GES yerleşimi, aydınlatma…) sekme başına bir kez adıyla söylenir. DWG R2000 ve dışa aktarılan DXF kopyası için de aynı veri kopyanın yoluyla saklanır. Masaüstünde kopyanın içeriği sonradan değiştiyse (başka programda düzenlendi ya da aynı adla başka dosya geldi) açılırken verinin bu dosyanın olup olmadığı sorulur. Aynı dosya iki pencerede açıksa bir pencerede kaydedilen proje verisini öbür pencere silmez. Saklanamazsa (depo dolu) çizim kaydedilmemiş sayılır ve kapatırken sorulur.
- "Boş çizim" boş pano projesiyle başlar; önceki oturumun panoları kendi dosyasında ya da kurtarma kaydında kalır. Hiç çizim açılmadan girilen panolar başka yerde durmadığından yeni çizime geçer; çizim kaydedilmemiş sayılır ve bu söylenir; şablonun kendi panoları bunların yerine geçmez. PANO penceresindeki "çizime yerleştir" düğmeleri de açık projeyi yeni çizime taşır.
- Bulut kaydı ve IFC içe aktarma, beklerken başka çizime geçildiyse o çizime dokunmadan durur.

## Yeni durum eklemek

Bir eklenti çizime bağlı veriyi modül değişkeninde tutuyorsa sekme değişince başka çizime sızar. Sırayla:

1. Veriyi belge nesnesinde ya da `WeakMap(doc)` içinde tutun. Ek iş gerekmez.
2. <!-- geliştirici -->Olmuyorsa `registerDocState({ key, save(doc), restore(doc, durum | undefined), forget? })` ekleyin.<!-- /geliştirici --> `restore` tanımsız durumda sıfırlamalıdır.
3. Belge olaylarını `modelDoc.on` yerine `onActiveDoc(fn)` ile dinleyin; geçişte `('load', { switch: true }, doc)` gelir.
4. Belgeye geç yazan eşzamansız işi `holdTabs(söz)` ile bildirin ya da sonunda `H.modelDoc === doc` olduğunu denetleyin.

## Sınırlar

- Sekme değişince sıfırlananlar: ajan sohbeti, sayım / bloklaştırma önizlemesi, arıza benzetimi, etki analizi, çizim öncesi
  denetim ve revizyon etkisi sonuçları. Karşılaştırma ve 3B görünüm kapanır.
- LISP değişkenleri ile ORTHO, SNAP, ızgara gibi yardımcılar bütün çizimlerde ortaktır.
- Belgeler bellekte tam tutulur; arka plandaki çizim boşaltılmaz. Bellek azalınca uyarı verilir.
- Masaüstünde bütün sekmelerin dosyaları izlenir ([masaustu](masaustu.md)); arka plandaki değişikliğin sorusu sekmesine geçince sorulur.
- Arka plandayken yeni adla kaydedilen çizimin kilidi sekmesine dönünce yenilenir.
- Web görüntüleyicide çizim sekmesi yoktur.
