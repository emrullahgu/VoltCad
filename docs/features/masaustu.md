# Masaüstü uygulaması: pencere, dosya açma, izleme, çökme

**Dosyalar:** `electron/main.cjs` (kabuk), `electron/winstate.cjs` (pencere yerleşimi), `electron/fileio.cjs` (okuma ve hata iletileri), `electron/filewatch.cjs` (disk izleme), `electron/hang.cjs` (yanıt vermeyen pencere, ana süreç hatası), `electron/ipc/plot.cjs` (yazdırma), `src/openqueue.js` (açma sırası), `src/ext/checkout.js` ve `src/ext/filetabs.js` (sekme tarafı), `build/installer.nsh` (Windows kurulumu). Testler: `tests/r5-masaustu.test.js`, `tests/bulgu-masaustu.test.js`. Paketler ve işletim sistemi farkları: [platforms](platforms.md).

## Pencere

- Boyut, konum, ekran, büyütülmüş ve tam ekran durumu `userData/window-state.json` dosyasında tutulur. Değişiklikten 0,5 sn sonra ve kapanırken yazılır; süreç öldürülse de son yer kalır.
- Pencerenin ekranı artık yoksa (dizüstü yuvadan çıktı, çözünürlük değişti) pencere var olan bir ekrana taşınır; başlık çubuğu her zaman görünür.
- Pencere arkadayken ya da küçültülmüşken açma, kaydetme ve kurtarma kaydı yavaşlamaz (`backgroundThrottling: false`).

## Dosya açma

| Yol | Davranış |
|---|---|
| Çift tıklama, komut satırı, ikinci örnek, Finder | Bütün dosyalar açık pencerede, geliş sırasıyla, ayrı sekmelerde açılır. Boşluk, Türkçe karakter, göreli yol, `file://` ve ağ (UNC) yolları desteklenir |
| Sürükle-bırak | Pencerenin her yerine bırakılabilir. Çizim kendi yoluyla açılır; Ctrl+S aynı dosyaya yazar |
| Son dosyalar | Uygulama içi liste ve (paketlenmiş sürümde) Windows atlama listesi / macOS *Son Açılanlar*. Listeyi temizlemek ikisini de temizler |

Açık bir dosya başka bir yolla (eşlenmiş sürücü ↔ ağ yolu, simgesel klasör) yeniden açılırsa var olan sekmesine geçilir (`electron/samefile.cjs`). *Farklı kaydet* penceresinde böyle bir yol seçilirse üzerine yazılmaz.

Açılamayan dosyalar tek iletide, nedeniyle listelenir. Okuma 0,7 saniyeyi aşarsa "okunuyor" bildirilir; yavaş ağ pencereyi dondurmaz. Kısa süreli kilitte (virüs tarayıcı, eşitleme) okuma birkaç kez denenir.

| Durum | Ne olur |
|---|---|
| Salt okunur dosya | Açılırken söylenir, durum çubuğunda *SALT OKUNUR* görünür; kaydederken başka ad istenir |
| Başka programın kilitlediği dosya | Kayıt durur, neden söylenir, *Farklı kaydet* önerilir; çizim açık ve kaydedilmemiş kalır. Dosyaya dokunulmamışsa yanına kopya bırakılmaz. Kayıt yarıda kesilir ve eski içerik geri konup diske işlenemezse sağlam hali `ad_onceki.uzantı` olarak kalır ve söylenir |
| Disk dolu | Eski dosya olduğu gibi kalır, yarım dosya bırakılmaz |
| Kopmuş ağ sürücüsü | "Silindi" denmez; ulaşılamadığı bir kez bildirilir, bağlantı gelince izleme sürer |

## Disk izleme

Açık bütün çizimler 2 saniyede bir denetlenir. Arka plandaki dosya değişince bildirim gelir ve sekmesinde ⟳ görünür. *Yeniden yükle / Benimkini koru / Karşılaştır* sorusu o sekmeye geçince sorulur ([checkout](checkout.md)).

## Çökme ve kapanma

- Kaydedilmemiş çizimin kurtarma kaydı ilk değişiklikten yaklaşık 3 sn sonra, çalışma sürdükçe en az 15 sn arayla yazılır ve diske işlenir (`src/tabs/manager.js`). Aralık ölçülen yazma süresine uyar: sürenin 30 katı, en çok 60 sn. Ölçülen: 50.000 nesnede yaklaşık 85 ms, 200.000 nesnede yaklaşık 350 ms; ikisinde de aralık 15 sn kalır. Süreç öldürülür ya da elektrik kesilirse sonraki açılışta sunulur.
- Program kapanırken ya da çöktükten hemen sonra yeniden açılırsa önceki süreç profil dosyalarını birkaç saniye tutabilir. Pencere bunu beklemez. Depo arka planda artan aralıklarla en çok 60 sn denenir (`src/storageready.js`) ve açılınca kurtarma sorulur; 1,5 sn'yi aşan beklemede ekranda söylenir. Dosyalar kilitliyken depoya dokunulmaz, çünkü Chromium kilitli kota veritabanına rastlarsa IndexedDB'yi süreç boyunca kapatır; bunu ana süreç denetler (`storageBusy`, `electron/profile-guard.cjs`). Süre dolarsa kalıcı bir uyarı görünür: otomatik kurtarma bu oturumda kapalıdır, eski kayıtlar silinmez ve programı yeniden açınca kurtarılabilir.
- Depoyu kullanan yeni kod açmadan önce `needStorage()` / `idbReady()` bekler (Web Locks da depoyu açar). Yerel ayarların kilidi tutuluyorsa sayfa en çok 1 sn bekletilir. Okunamayan katalog kütüphanesinin ve LISP sanal klasörünün üzerine yazılmaz.
- Çöken ya da öldürülen süreç tek örnek kilidini hemen bırakmazsa yeni açılış kapanmaz; kilit bırakılana dek en çok 45 sn beklenir (bu sürede pencere görünmez) ve dosya açılır (`electron/instance.cjs`).
- Arayüz süreci çökerse (ör. bellek yetmedi) boş pencere yerine *Yeniden başlat* sorulur.
- Çizim penceresi yanıt vermezse *Bekle / Yeniden başlat / Kapat* sorulur (kapatma denemesinden 5 sn sonra ya da işletim sistemi pencereyi yanıtsız sayınca). Pencere kendine gelirse soru kapanır; *Bekle* denirse bir dakika yeniden sorulmaz.
- Ana süreçte beklenmeyen hata `userData/hata.log` dosyasına yazılır (256 KB'ta döner, makineden çıkmaz) ve oturumda bir kez söylenir; program çalışmayı sürdürür.
- İşletim sistemi oturumu kapanırken kaydedilmemiş çizim varsa kapanış bekletilir ve kurtarma kaydı hemen yazılır. Kurtarma deposu bu oturumda açılamadıysa etkin çizim `.sv$` olarak yazılır.
- Bilgisayar yeniden başladıysa aynı kullanıcının önceki oturumdan kalan kilidi hemen bayat sayılır; süre dolması beklenmez.

## Yazdırma

PLOT ([plot](plot.md)) ve *Hızlı yazdır* belgeyi geçici dosyadan gizli bir pencerede açar; pencere ve dosya iş bitince silinir. İşin yazıcıya gittiği, kullanıcının vazgeçtiği ya da yazıcının neden kabul etmediği söylenir.

## Windows dosya ilişkilendirmesi

Kurulum, `.dwg`, `.dxf`, `.lsp` ve `.scr` uzantılarının çalışan bir sahibi varsa (AutoCAD, Windows ekran koruyucusu) varsayılan programı değiştirmez; VoltCad *Birlikte aç* listesine girer. Sahipsiz uzantı ve `.vcad` VoltCad'e bağlanır. Önceki bir VoltCad kurulumunun varsayılanı korunur. Kaldırma, VoltCad'i gösteren varsayılanı temizler. VoltCad'i varsayılan yapmak için Gezgin'de *Birlikte aç → Başka bir uygulama seç → Her zaman* kullanılır.

## Güncelleme

Açılışta ağ isteği yoktur; denetim yalnız kullanıcı isteyince yapılır ([guncelleme](guncelleme.md)). Sunucuya ulaşılamazsa bu söylenir. İndirme sırasında 60 sn veri gelmezse indirme bırakılır ve yarım dosya silinir.

## Sınırlar

- Dosya adı 244 karakteri aşarsa kilit dosyası oluşturulamaz ve çizim o adla kaydedilemez; daha kısa bir ad seçin. Klasör yolunun uzunluğu sorun değildir.
- Kurtarma deposu kapalıyken oturum kapanırsa yalnız etkin çizim `.sv$` olarak yazılır; arka plandaki sekmeler yazılmaz.
- Eşlenmiş sürücü ile ağ yolunun aynı dosya olduğu, dosya izleme ya da kilit açıkken ve dosya adı aynıysa anlaşılır. Dosya numarası vermeyen bazı ağ depolarında iki ayrı dosya sayılır.
- Son kurtarma kaydından sonraki değişiklikler kaybolur: en çok yaklaşık 15–20 sn, yazması 0,5 sn'yi aşan çok büyük çizimlerde 60 sn'ye kadar. Aynı anda birden çok çizim değişiyorsa sırayla yazılır.
- Windows atlama listesi yalnız kurulu sürümde çalışır; taşınabilir sürüm dosya türü kaydetmez.
- Kurulum betiği derlenerek denendi; kurup kaldırarak ve AutoCAD yüklü bir bilgisayarda denenmedi.
- Yazdırma belgesi gerçek Electron'da PDF'e basılarak denendi; Windows yazdırma penceresi ve gerçek yazıcı elle denenmelidir.
- Güncelleme denetiminin çevrimdışı davranışı birim testleriyle denendi; bu derlemede güncelleme anahtarı olmadığı için uygulamada denetim ağa çıkmadan durur.
- macOS ve Linux yolları kod incelemesi ve birim testleriyle denetlendi; gerçek cihazda denenmedi.
- Disk dolması ve farklı ölçekli ikinci ekran yalnız birim testleriyle denendi.
