# Platform dosya katmanı: File System Access, Paylaş, paylaşım hedefi (Dalga 4C — pwa-dosya)

Web sürümünde dosya açma ve kaydetme tarayıcının sunduğu en iyi yolla yapılır. Chrome ve Edge'de "Kaydet" aynı dosyaya
yazar. iPhone ve iPad'de kaydetme Paylaş sayfasıyla yapılır. Yüklü uygulamaya başka bir uygulamadan DWG/DXF/VCAD
paylaşılabilir. Son dosyaların yerel kopyası yalnız siz açarsanız tutulur.

Masaüstü (Electron) sürümü bu katmanı kullanmaz. İşletim sisteminin aç/kaydet pencereleri, dosya ilişkilendirme ve açılışta
dosya bekletme (v0.9.0-rc.1 `renderer-ready` düzeltmesi) eskisi gibi çalışır.

| Dosya | Görev |
|---|---|
| `src/platform/files.js` | Saf mantık: yetenek algılama, arka uç seçimi, FSA seçici türleri, kaydetme hizmeti (tutamak hatırlama, geri dönüşler), son dosyalar deposu (rıza, sınırlar, OPFS), paylaşım hedefi yardımcıları ve SW alıcı kaynağı |
| `src/ext/pwafiles.js` | Arayüz: dosya platformunu kurar (yalnız web), paylaşılan dosyayı açar, DOSYAPLATFORM / SONDOSYALAR / PAYLAS komutları |
| `src/main.js` | Yalnız çağrı yerleri: `openDialog`, `openFile` (tutamak), `download` / `saveBlob` / `saveDxf` web dalı, `launchQueue` tutamağı, `attach` satırı |
| `src/ext-api.js` | `setFilePlatform` / `filePlatform` (ekle-çık blok `// --- Dalga 4: pwa-dosya ---`) |
| `public/manifest.webmanifest` | `share_target` (POST, `multipart/form-data`, `files` alanı) |
| `vite.config.js` | `swSource` sarmalayıcısı, üretilen `sw.js`'in sonuna paylaşım hedefi alıcısını ekler |
| `tests/pwa-dosya.test.js` (planda `tests/platform-files.test.js`; o ad 4A çoklu-platform testlerinde kullanıldığı için ayrı dosya) | Yetenek matrisi, FSA "Kaydet", iOS Paylaş, son dosyalar rızası, OPFS, manifest, SW alıcısı, masaüstü yolunun korunması |

## Yetenek matrisi

| Ortam | Aç | Kaydet |
|---|---|---|
| Electron (masaüstü) | İşletim sistemi penceresi (`desktop.openFile`) | İşletim sistemi penceresi (`desktop.saveFile`, `app.savePath`) |
| Chrome / Edge (masaüstü) | File System Access seçicisi (`showOpenFilePicker`) | Kaydetme seçicisi (`showSaveFilePicker`); "Kaydet" aynı dosyaya yazar |
| Android Chrome | Tarayıcı sürümüne göre: destekliyorsa doğrudan dosya erişimi, yoksa tarayıcı dosya seçici (**doğrulanmalı**) | Destekliyorsa aynı dosyaya kayıt, yoksa indirme (**doğrulanmalı**) |
| iPhone / iPad (Safari, ana ekran) | Tarayıcı dosya seçici; dosya **her zaman kopya** olarak açılır | Paylaş sayfası: "Dosyalar'a Kaydet", AirDrop… |
| Firefox, masaüstü Safari | Tarayıcı dosya seçici | İndirme (`<a download>`) |

Güvenli olmayan bağlamda (http) ve kökenler arası çerçevede File System Access ve paylaşım kapalı sayılır; eski yola düşülür.
DOSYAPLATFORM komutu o anki tarayıcının matrisini ve seçilen yolları gösterir. File System Access açma seçicisi
`<input type=file>` ile aynı türleri sunar (DWG, DXF, VCAD, PDF, LSP, DCL, SCR, CSV, TXT, görüntüler); "Tüm dosyalar" seçeneği kalır.

### "Kaydet" ve "Farklı kaydet"

- **DXF "Kaydet" (Ctrl+S):** çizim File System Access ile açılmış bir DXF ise o dosyanın üzerine yazılır. İlk kayıtta bir kez
  sorulur ("Üzerine kaydet" / "Farklı kaydet"); tarayıcıda .bak yedeği tutulmaz. Dosya açıldıktan sonra diskte değiştiyse ya da
  silindiyse yeniden sorulur (`diskState`). DWG'den açılan ve yeni çizimlerde ilk kayıtta seçici açılır (`<ad>_rev.dxf`
  önerilir). Sonraki "Kaydet"ler aynı dosyaya diyalogsuz yazar.
- **"Farklı kaydet…" (Ctrl+Shift+S):** önce dosya biçimini sorar, sonra her zaman seçici açar ve yeni dosyayı hatırlar. Üst çubuktaki
  "Dışa aktar ▾" düğmesinin "DXF 2004 olarak kaydet…" öğesi biçim sormadan aynı işi yapar.
- Hatırlanan dosya çizim sekmesine aittir (Ü5.9, `dosya-sekmeleri.md`); başka sekmenin kaydı ona yazmaz.
- Yazma izni geri alınmışsa (tarayıcı izni) yeniden istenir; verilmezse seçici açılır.
- Seçici açılamazsa (ör. kullanıcı jesti süresi doldu) indirmeye düşülür. Seçici kapatılırsa hiçbir şey kaydedilmez ve
  çizim "kaydedilmedi" olarak kalır.
- `.vcad`, SVG, PNG ve eklenti dışa aktarmaları (`host.saveBlob`) her seferinde seçici açar; dosya hatırlanmaz.

### iOS Paylaş sayfası

iOS'ta indirme bağlantısı (özellikle ana ekran uygulamasında) güvenilir değildir. Kaydetme bu yüzden Paylaş sayfasıyla
yapılır; dosya adı ve türü korunur. Paylaşım kapatılırsa hiçbir şey kaydedilmez. Tarayıcı dosya paylaşmayı reddederse
(`canShare` yanlış ya da izin hatası) indirmeye düşülür.

PAYLAS (PAYLAŞ, SHAREFILE) komutu açık çizimi DXF 2004 olarak her platformda Paylaş sayfasıyla gönderir (dosya paylaşımı
destekleyen tarayıcılarda). Paylaşım her seferinde kullanıcının başlattığı bir işletim sistemi işlemidir; VoltCAD ağa
hiçbir şey göndermez.

## Paylaşım hedefi (share_target)

Yüklü uygulama (Android Chrome, masaüstü Chrome / Edge) işletim sisteminin paylaşım listesinde görünür. Dosya gelince "Paylaşılan dosya açılsın
mı: <ad>" sorulur; onaylamadan açılmaz ve kopyalanmaz. Onaylarsanız DWG, DXF ya da VCAD dosyası açılır (son dosyalar açıksa oraya da
kopyalanır); web görüntüleyici DWG, DXF ve PDF alır.
- Birden çok dosya paylaşılırsa yalnız ilki açılır ve bu bildirilir. Tek paylaşımda en çok 8 dosya, toplam 200 MiB.
- Paylaşılan dosyanın geçici kopyası en geç bir sonraki açılışta silinir. Ağ isteği yapılmaz.
- iPhone / iPad'de uygulama paylaşım listesinde görünmez (Apple sınırı).
- Android'de bazı dosya yöneticileri DWG'yi genel dosya türüyle bildirir; VoltCAD o listede görünmeyebilir. Gerçek Android cihazda denenmedi.

<!-- geliştirici -->
Yüklü uygulama (Android Chrome, masaüstü Chromium) işletim sisteminin paylaşım listesinde görünür. Akış:

1. Başka uygulama dosyayı `./?share-target=1` adresine `POST multipart/form-data` ile gönderir.
2. Service worker alıcısı (`shareTargetSwSource`) `files` alanındaki dosyaları `voltcad-share` önbelleğine koyar (en çok 8
   dosya, toplam 200 MiB) ve sayfayı `./?share-target=<n>` adresine 303 ile yönlendirir. Önceki paylaşım silinir.
3. `src/ext/pwafiles.js` dosyaları önbellekten alır, önbelleği boşaltır, adres çubuğundan parametreyi siler ve
   **"Paylaşılan dosya açılsın mı: <ad>" onayı** ister. Onaylanırsa ilk DWG/DXF/VCAD dosyasını açar (rıza açıksa son
   dosyalara kopyalar). Birden çok dosya paylaşılırsa yalnız ilki açılır ve bildirilir. Uzantısız gelen dosyanın türü ilk
   baytlardan bulunur (`sniffDrawingExt`). Web görüntüleyici aynı yolla DWG, DXF ve PDF alır.

Güvenlik: başka bir web sitesi de bir form ile yüklü uygulamanın kapsamına `POST ?share-target` gezinmesi gönderebilir.
Bu yüzden paylaşılan dosya kullanıcı onaylamadan açılmaz ve kopyalanmaz (asıl koruma). Alıcı ayrıca yalnız gezinme
(`mode: 'navigate'`) isteklerini alır ve `Sec-Fetch-Site` başlığı `cross-site`/`same-site` ise dosyayı almadan köke
yönlendirir. Service worker'a gelen isteklerde bu başlık bulunmayabilir; işletim sistemi paylaşımında `none` beklenir
(**doğrulanmalı**), bu yüzden başlık yalnız ek savunmadır.

Önbellek geçicidir ve rıza modelinin dışında kalmaz: sayfa her açılışta (paylaşım dönüşü olsun olmasın) `voltcad-share`
önbelleğini tümüyle siler; son dosyalar rızası kapatıldığında ve "Tümünü sil" ile de silinir. Yönlendirme sayfası hiç
açılmazsa dosya en geç bir sonraki açılışta silinir.

Dosya adları güvenli hâle getirilir (yol ayraçları ve denetim karakterleri atılır). Ağ isteği yapılmaz. iOS `share_target`
desteklemez (Apple sınırı).

Android'de DWG dosyalarının MIME türü uygulamaya göre değişir (`application/acad`, `image/vnd.dwg`, `application/x-dwg`,
çoğu zaman `application/octet-stream`). `octet-stream` her türlü dosyayı eşleyeceği için kabul listesine konmadı; bazı dosya
yöneticilerinde VoltCAD paylaşım listesinde görünmeyebilir. **Doğrulanmalı:** gerçek Android cihazda dosya yöneticisi ve
e-posta uygulamasıyla paylaşım (plan §3.9, §6 K-M7).
<!-- /geliştirici -->

## Son dosyalar (yerel kopya) — yalnız açık rızayla

Plan §6 K-M8 kararı: **yalnız açık rızayla (KVKK).**

- Varsayılan kapalı. Rıza verilmeden hiçbir dosya, hatta liste bile yazılmaz.
- SONDOSYALAR (RECENTFILES) komutu ya da "Araçlar" menüsündeki "Son dosyalar (yerel kopya)…" ile açılır/kapatılır.
- Açıkken açtığınız, paylaştığınız ve kaydettiğiniz DWG/DXF/VCAD dosyalarının kopyası tarayıcının cihaza özel
  depolamasında (OPFS, `voltcad-recent/`) tutulur. En çok 8 dosya, dosya başına 50 MiB, toplam 200 MiB; sınır aşılınca en
  eskisi silinir.
- Liste (ad, boyut, zaman) bu cihazda durur. Kopyalar hiçbir yere gönderilmez.
- Kapatınca (onaylı) bütün kopyalar ve liste silinir. "Tümünü sil" ve tek tek silme de vardır.
- OPFS'yi desteklemeyen tarayıcıda özellik görünmez. OPFS'ye ana iş parçacığından `FileSystemFileHandle.createWritable`
  ile yazılır; OPFS'si olup `createWritable`'ı olmayan tarayıcılarda (eski Safari/WebKit; yalnız işçide
  `createSyncAccessHandle` vardı, Safari 26 ile eklendi — sürüm **doğrulanmalı**) özellik de görünmez.
- <!-- geliştirici -->Kopya baytları dosya açılırken **eşzamanlı** alınır (açılan tampon hemen ardından çözümleme işçisine aktarılır).<!-- /geliştirici -->
- Rıza kapatma hemen yazılır; o sırada süren bir kopya yazımı biterse kopya silinir ve listeye eklenmez. Depolama işleri
  tek kuyrukta sırayla çalışır (eş zamanlı aç + kaydet iki kaydı da tutar).
- Bir kopya yazılamazsa (depolama dolu vb.) oturumda bir kez uyarı gösterilir.
- Masaüstü sürümü kopya tutmaz; başlangıç ekranındaki son dosyalar listesi yalnız dosya yolunu tutar (değişmedi).

## Standartlar

<!-- geliştirici -->
- WICG File System Access (`showOpenFilePicker`, `showSaveFilePicker`, `FileSystemFileHandle.createWritable`,
  `queryPermission` / `requestPermission`)
- WHATWG File System (Origin Private File System, `navigator.storage.getDirectory`)
- W3C Web Share API Level 2 (`navigator.share({files})`, `navigator.canShare`)
- W3C Web Share Target (manifest `share_target`, POST `multipart/form-data`)
- WICG File Handling (`launchQueue`; işleyici pwa-kabuk birimindedir, burada yalnız tutamak aktarılır)
<!-- /geliştirici -->

## Bağımlılık ve lisans

<!-- geliştirici -->
Yeni dış bağımlılık yok (~350 satır kendi kodumuz). Planda isteğe bağlı geçen browser-fs-access (Apache-2.0) kullanılmadı.
<!-- /geliştirici -->

## Sınırlar

- Yerinde kayıt yalnız DXF içindir; DWG'den açılan çizim ilk "Kaydet"te `_rev.dxf` önerir. Böylece özgün DWG ezilmez.
- Chromium dışında "aynı dosyaya kaydet" yoktur (Firefox ve Safari File System Access seçicilerini sunmaz).
- Android Chrome: seçim özellik algılamayla yapılır; hangi sürümde hangi seçicinin bulunduğu gerçek cihazda **doğrulanmalı**.
- Paylaşım hedefi çevrimdışı çalışma bileşeni (service worker) etkin olmadan çalışmaz. Uygulama yüklendikten sonra ilk çevrimiçi açılış gerekir.
- <!-- geliştirici -->Service worker yeni sürümde etkinleşirken `voltcad-share` önbelleğini siler (yalnız geçici aktarım önbelleği).<!-- /geliştirici -->
- **Doğrulanmalı:** gerçek iPhone ve Android cihazda Paylaş sayfası ve paylaşım hedefi elle denenmedi<!-- geliştirici -->  (plan §3.9 test satırı; K-M7 kararı bekleniyor)<!-- /geliştirici -->.

## Dosyayla açılma ve kısayollar (Ü5.7)

- Yüklü uygulamada işletim sisteminden açılan dosyalar tek pencerede ayrı sekmelerde açılır (`launch_type: single-client`,
  `launch_handler: focus-existing`). Aynı dosya ikinci kez açılırsa sekmesine geçilir. **Doğrulanmalı:** yüklü PWA ile.
- Dosya seçici, sürükle-bırak ve `<input type=file>` birden çok dosya alır.
- Tarayıcı Ctrl+N, Ctrl+T, Ctrl+W ve Ctrl+Tab'ı kendine ayırır. Karşılıkları: Alt+N yeni çizim, Alt+W kapat, Alt+PageDown /
  Alt+PageUp sonraki / önceki çizim. İpuçları ve menüler çalışılan ortamın kısayolunu gösterir.
- Herhangi bir sekmede kaydedilmemiş değişiklik varsa sayfadan ayrılırken, sürüm yenilenirken ve dil değişirken uyarılır.

## Dosya kimliği (aynı adlı iki dosya)
Tarayıcı klasör yolunu vermez. Aynı adlı iki DWG / DXF'in pano verisi ve yerel kopyası karışmasın diye her dosyaya kalıcı kimlik verilir (`createFileIds`; IndexedDB `file-ids`, yalnız bu tarayıcıda):
- Chromium'da dosya tutamağıyla (`isSameEntry`), tutamak yoksa ad ve içerik özetiyle tanınır. İndirilen kopya çizimin kimliğini sürdürür.
- Dosya tanınmıyor ama aynı adla saklanmış pano verisi varsa kullanıcıya sorulur. "Hayır" denirse boş panoyla açılır; eski kayıt silinmez.
- Sınır: tutamaksız tarayıcıda adı ve içeriği birebir aynı iki dosya tek dosya sayılır.
