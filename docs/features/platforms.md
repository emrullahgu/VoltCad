# Desteklenen platformlar, kurulum ve sürüm çıkarma

VoltCad 2027 tek bir kod tabanından hem web uygulaması (GitHub Pages, PWA) hem de Electron masaüstü uygulaması olarak derlenir. Masaüstü paketleri `electron-builder` ile üretilir; yapılandırma `package.json` → `build` bölümündedir.

## Desteklenen işletim sistemleri

| Platform | Mimari | Paketler | Durum |
|---|---|---|---|
| Windows 10 / 11 | x64 | NSIS kurulum (`.exe`), taşınabilir (`.exe`), `.zip` | Yerelde ve CI'da derlenip denenir |
| macOS 13 Ventura ve üzeri | Apple Silicon (arm64) | `.dmg`, `.zip` | CI'da derlenir, imzasız (ad-hoc) |
| macOS 13 Ventura ve üzeri | Intel (x64) | `.dmg`, `.zip` | CI'da derlenir, imzasız (ad-hoc) |
| Linux (Ubuntu 22.04+, Debian 12+, Fedora vb.) | x64 | `.AppImage` (her dağıtım), `.deb` (Debian/Ubuntu) | CI'da derlenir |
| Web (Chrome, Edge, Firefox, Safari) | — | Kurulum yok / PWA | GitHub Pages |

Masaüstü kabuğu **Electron 45** (Chromium 156, Node 24) üzerindedir. macOS için alt sürüm sınırı Electron 44+'ün gereksinimidir (macOS 13+); `build.mac.minimumSystemVersion: "13.0"` paketin `Info.plist`'ine `LSMinimumSystemVersion` olarak yazılır, böylece macOS 12'de uygulama çökmek yerine "daha yeni macOS gerekir" uyarısı verir. Electron 44 Windows 32 bit (ia32) ve Linux 32 bit ARM (armv7l) ikililerini de kaldırdı; bütün hedefler zaten x64 (macOS'ta ayrıca arm64), `--ia32` / `armv7l` eklenmemelidir. Linux'ta arm64 paketleri şu an üretilmez; `electron-builder` x64 bir makineden `--linux --arm64` ile arm64 AppImage/deb üretebilir, ancak bu denenmemiştir.

### Dosya adları

Tüm paketler `VoltCad-2027-<sürüm>-<mimari>-<platform>.<uzantı>` düzenini izler:

| Dosya | Platform |
|---|---|
| `VoltCad-2027-Setup-0.9.0-x64.exe` | Windows kurulum |
| `VoltCad-2027-Portable-0.9.0-x64.exe` | Windows taşınabilir |
| `VoltCad-2027-0.9.0-x64-win.zip` | Windows zip |
| `VoltCad-2027-0.9.0-arm64-mac.dmg` / `…-arm64-mac.zip` | macOS Apple Silicon |
| `VoltCad-2027-0.9.0-x64-mac.dmg` / `…-x64-mac.zip` | macOS Intel |
| `VoltCad-2027-0.9.0-x86_64-linux.AppImage` | Linux AppImage |
| `VoltCad-2027-0.9.0-amd64-linux.deb` | Debian / Ubuntu |

Linux'ta `<mimari>` paket biçiminin kendi adlandırmasıyla yazılır (deb için `amd64`; AppImage için `electron-builder` sürümüne göre `x86_64`).

## Kurulum

### Windows

1. *Releases* sayfasından `VoltCad-2027-Setup-<sürüm>-x64.exe` dosyasını indirip çalıştırın. Kurulum kullanıcı bazlıdır (yönetici yetkisi gerekmez), klasör değiştirilebilir, masaüstü kısayolu oluşturulur. İçinde başka dosyalar olan bir klasör seçerseniz kurulum onun içinde `VoltCad` klasörünü açar. Kurulum klasörüne proje koymayın: güncelleme ve kaldırma bu klasörün tamamını siler.
2. Kurulum istemiyorsanız `VoltCad-2027-Portable-<sürüm>-x64.exe` doğrudan çalışır; `.zip` sürümü de klasöre açılıp `VoltCad.exe` ile başlatılır.

**VoltCad 2026 kuruluysa** önce programı kapatın, sonra yeni kurulumu çalıştırın. Kurulum eskisini kaldırır, aynı klasöre yerleşir, masaüstü ve Başlat kısayollarını yeni adla oluşturur. Ayarlar, kurtarma kopyaları, eklentiler ve lisans korunur. Görev çubuğuna sabitlenmiş eski simge çalışmazsa kaldırıp yenisini sabitleyin. Taşınabilir ve `.zip` sürümde eski dosyayı kendiniz silin. Eski ve yeni program aynı kullanıcı klasörünü kullanır ve aynı anda açılmaz: biri açıkken öbürüyle açılan çizim, açık olan pencerede açılır.

Dosyalar kod imzalı olmadığından SmartScreen ilk çalıştırmada uyarabilir: *Ek bilgi → Yine de çalıştır*.

### macOS

1. İşlemcinize uygun `.dmg` dosyasını indirin: Apple Silicon (M1/M2/M3/M4) için `…-arm64-mac.dmg`, Intel Mac için `…-x64-mac.dmg`. İşlemciyi görmek için sol üstteki Apple menüsü → *Bu Mac Hakkında* → *Çip* ya da *İşlemci* satırına bakın.
2. `.dmg` dosyasını açın ve **VoltCad 2027** simgesini *Uygulamalar* klasörüne sürükleyin.
3. Uygulama Apple Developer ID ile imzalı ve noter onaylı (notarized) **değildir**; yalnızca ad-hoc imzalıdır. Bu nedenle ilk açılışta Gatekeeper engeller:
   - **macOS 14 ve öncesi:** *Uygulamalar*'da simgeye **sağ tıklayın (Control-tık) → Aç**, çıkan pencerede yine **Aç** deyin. Bu yalnızca bir kez gerekir.
   - **macOS 15 Sequoia ve sonrası:** sağ tık → Aç artık yeterli değildir. Uygulamayı bir kez açmayı deneyin, sonra *Sistem Ayarları → Gizlilik ve Güvenlik* sayfasının altındaki **“Yine de Aç”** düğmesine basın ve parolanızla onaylayın.
   - **“Hasarlı, Çöp Sepeti'ne taşıyın” iletisi** ya da yukarıdakiler işe yaramazsa karantina işaretini Terminal'den kaldırın:
     ```bash
     xattr -dr com.apple.quarantine "/Applications/VoltCad 2027.app"
     ```
4. `.zip` sürümü aynı uygulamayı içerir (açıp `VoltCad 2027.app`'i *Uygulamalar*'a taşıyın); aynı Gatekeeper adımları geçerlidir.
5. *Uygulamalar* klasöründe eski `VoltCad 2026.app` varsa Çöp Sepeti'ne taşıyın; ayarlarınız ayrı klasördedir, silinmez.

Neden ayrı x64 ve arm64 paketleri? Evrensel (universal) paket her iki mimarinin Electron ikililerini taşıdığı için yaklaşık iki kat büyüktür; ayrı paketler daha küçüktür ve uygulamada yerel (native) modül olmadığından (DWG okuyucu ve kısıt çözücü WebAssembly) her iki paket de tek bir Apple Silicon koşucusunda derlenebilir.

### Linux — AppImage

```bash
chmod +x VoltCad-2027-*-linux.AppImage
./VoltCad-2027-*-linux.AppImage
```

- AppImage kurulum gerektirmez. FUSE 2 kütüphanesi (`libfuse2`) gerekmez; sistemdeki `fusermount3` kullanılır (Ubuntu'da hazır gelir). FUSE hiç yoksa: `./VoltCad-2027-*-linux.AppImage --appimage-extract-and-run`.
- Sistem, uygulamalara kullanıcı ad alanı açtırmıyorsa (Ubuntu 24.04 ve sonrası) AppImage, Chromium korumalı alanı kapalı açılır. Bu sistemlerde `.deb` kullanın: paket gereken AppArmor iznini kurar ve korumalı alan açık kalır.
- Menüye ekleme ve dosya ilişkilendirmesi için [AppImageLauncher](https://github.com/TheAssassin/AppImageLauncher) ya da *Gear Lever* gibi bir araç kullanılabilir; AppImage kendi başına sisteme dosya türü kaydetmez.

### Linux — Debian / Ubuntu (.deb)

```bash
sudo apt install ./VoltCad-2027-*-amd64-linux.deb
```

- `apt install ./dosya.deb` biçimi bağımlılıkları (GTK 3, NSS, libgbm, ALSA vb.) otomatik kurar; `dpkg -i` kullanırsanız ardından `sudo apt -f install` çalıştırın.
- Uygulama `/opt/VoltCad/` altına kurulur, komut adı `voltcad-viewer`'dır; menüde *Grafik* / *Mühendislik* altında görünür.
- Kaldırma: `sudo apt remove voltcad-viewer`.
- ALSA bağımlılığı `libasound2t64 | libasound2` olarak yazılmıştır: Ubuntu 24.04+ (t64 geçişi) ve Debian 12 / Ubuntu 22.04 her ikisi de karşılanır.

## Dosya ilişkilendirmeleri

| Uzantı | Tür adı (Windows ProgID / macOS) | Açıklama (Gezgin *Tür* sütunu) | macOS rolü | Linux MIME türü |
|---|---|---|---|---|
| `.vcad` | VoltCAD Projesi | VoltCAD Projesi | Editor (sahibi: *Owner*, `tr.voltcad.viewer.vcad` UTI'si dışa aktarılır) | `application/x-voltcad` (yeni tür, paketle kaydedilir) |
| `.dwg` | AutoCAD Drawing | AutoCAD Çizimi (DWG) | Viewer | `image/vnd.dwg` (sistemdeki tür; yalnız anılır) |
| `.dxf` | Drawing Exchange Format | DXF Çizimi | Editor | `image/vnd.dxf` (sistemdeki tür; yalnız anılır) |
| `.lsp` | AutoLISP | AutoLISP Programı | Editor (*Alternate*) | `text/x-autolisp` |
| `.scr` | AutoCAD Script | AutoCAD Betiği | Editor (*Alternate*) | `text/x-autocad-script` |

*Tür adı* Windows'ta kayıt defterindeki ProgID'dir; değiştirilirse önceki sürümlerin ilişkilendirme kayıtları sahipsiz kalır, bu yüzden 0.8 sürümündeki adlar korunur. Gezginde görünen metin *Açıklama*'dır.

- **Windows:** NSIS kurulumu ilişkilendirmeleri kaydeder (taşınabilir sürüm kaydetmez); uzantının çalışan sahibi varsa varsayılan program değişmez ([masaustu](masaustu.md)). Dosya yolu komut satırı argümanıyla gelir; uygulama açıksa tek örnek kilidi dosyayı açık pencereye iletir.
- **macOS:** `Info.plist` içine `CFBundleDocumentTypes` yazılır; uygulama *Uygulamalar*'a taşınıp bir kez açıldığında Finder'ın *Birlikte Aç* menüsünde görünür. Finder'da çift tıklanan ya da Dock simgesine bırakılan dosya macOS'ta argümanla değil `open-file` olayıyla gelir: <!-- geliştirici -->`electron/main.cjs` bunu dinler; <!-- /geliştirici -->uygulama henüz hazır değilken gelen dosya saklanıp pencere yüklenince açılır, uygulama açıkken gelen dosya pencereyi öne alır.
- **Linux (.deb):** `/usr/share/applications/voltcad-viewer.desktop` dosyası `MimeType=` satırını (yukarıdaki beş tür), `/usr/share/mime/packages/voltcad-viewer.xml` dosyası da yalnız uygulamanın kendi türlerinin (`.vcad`, `.lsp`, `.scr`) `shared-mime-info` tanımını içerir; `image/vnd.dwg` / `image/vnd.dxf` sistemin kendi (yerelleştirilmiş) tanımlarıyla kalır, yalnız masaüstü dosyasında anılır (`linux.mimeTypes`). Kurulumda `update-mime-database` / `update-desktop-database` çalıştırılır. Masaüstü dosyası `Exec=… %F` ile yerel dosya yolu alır.
- **Linux (AppImage):** `electron-builder` AppImage masaüstü girdisini `AppRun %U` olarak yazar; AppImageLauncher / Gear Lever gibi araçlar dosyayı `file:///…` adresi olarak verebilir. <!-- geliştirici -->`electron/platform.cjs` (`fileFromArgv`) bu adresleri `fileURLToPath` ile yerel yola çevirir.<!-- /geliştirici -->

## Bilinen platform farkları

| Konu | Windows | macOS | Linux |
|---|---|---|---|
| Dosyayı çift tıklayarak açma | Komut satırı argümanı | `open-file` olayı (ilk açılışta da, uygulama açıkken de) | `.deb`: yerel yol (`%F`); AppImage: `file://` adresi de olabilir (`%U`), yola çevrilir |
| Uygulama menüsü | Yok (gizli; uygulamanın kendi şeridi var) | Asgari menü: *VoltCad 2027* (Hakkında, Gizle ⌘H, Çık ⌘Q), *Düzen* (Geri al, Kes/Kopyala/Yapıştır, Tümünü seç), *Pencere*. macOS'ta ⌘C/⌘V/⌘X/⌘A/⌘Z ve ⌘Q bu menü rolleriyle çalışır | Yok (gizli) |
| Son pencere kapanınca | Uygulama kapanır | Uygulama kapanır (macOS geleneğinden farklı olarak Dock'ta kalmaz) | Uygulama kapanır |
| Dosya yolu büyük/küçük harf | Duyarsız | Genellikle duyarsız (APFS varsayılanı) | Duyarlı. Çizimin başvurduğu resim, PDF ve dış referansta tam ad yoksa yalnız harf büyüklüğü farklı tek dosya kullanılır; birden çok varsa "Bulunamadı" denir |
| Kod imzası | Yok (SmartScreen uyarısı) | Ad-hoc (Gatekeeper uyarısı) | Gerekmez |
| Otomatik güncelleme | Yok | Yok | Yok |

macOS davranışı henüz denenmemiştir. Linux paketleri (`.deb` ve AppImage) 28.12.2026'da Ubuntu 24.04 kapsayıcısında, sanal ekranda (X11) denendi: çizim, kaydetme ve açma, PDF, dosya kilidi, dış değişiklik, ikinci örnek, kurtarma. Gerçek masaüstünde (GNOME, KDE, Wayland), yazıcıda ve anahtarlıkta denenmedi; deneme Chromium korumalı alanı kapalıyken yapıldı.

- **Linux kaydetme penceresi:** var olan bir dosya seçilirse üzerine yazmayı program sorar. Bazı masaüstlerinde sistem penceresi de sorabilir.

- **Pencere simgesi:** `build/icon.png` paket içine (`app.asar`) alınır; Linux'ta pencere / görev çubuğu simgesi buradan gelir (masaüstü dosyasıyla eşleşmeyen doğrudan çalıştırılmış AppImage dahil).

<!-- geliştirici -->

### Electron 45 notları

Electron 39 → 45 yükseltmesinde (bkz. `tests/electron-45.test.js`) korunan davranışlar:

- **Dosya penceresinin başlangıç klasörü (Electron 43+).** `defaultPath` verilmeyen aç / kaydet pencereleri artık İndirilenler'de açılıyor ve işletim sistemi son klasörü hatırlamıyor. Ana süreç bu yüzden klasörü kendisi verir: bu oturumda en son açılan / kaydedilen dosyanın klasörü → güvenilir yollar listesindeki (`userData/trusted-paths.json`) en yeni dosyanın klasörü → *Belgeler*. Yalnız ad önerilen kaydetmelerde (`Dışa aktar` vb.) ad bu klasöre eklenir. Klasörün varlığı eşzamansız ve en çok 1,5 sn beklenerek denetlenir (`dirExists`); bağlantısı kopmuş ağ sürücüsündeki klasör ana süreci dondurmaz, "yok" sayılıp sıradakine geçilir. Kural `electron/platform.cjs` → `dialogDir` / `dirExists` / `dialogDefaultPath` içindedir.
- **Korumalı preload (Electron 45).** Sandbox'lı preload'da `Buffer`, `setImmediate`, `clearImmediate` ve `events` / `timers` / `url` taklitleri yok; `require` yalnız `electron` modülünü yükler, `ipcRenderer` yerel EventEmitter'dır (`events.once(ipcRenderer, …)` çalışmaz). `electron/preload.cjs` bunların hiçbirini kullanmaz; değiştirirken de kullanılmamalıdır (`Uint8Array` / `TextEncoder` tercih edin).
- **`window.open` (Electron 45).** Açanla aynı sandbox durumunda olmayan çocuk pencere ayrı süreçte açılır ve `window.open` `null` döner. Ana pencere `sandbox: true` olduğu ve `setWindowOpenHandler` `overrideBrowserWindowOptions` vermediği için yazdırma yedeği (`printCanvas`) etkilenmez; ana pencerede `sandbox: false` yapılmamalıdır.
- **İkili indirme (Electron 42+).** `electron` paketi ikilisini artık `postinstall`'da değil, `electron` ilk çalıştırıldığında indirir (`npm run electron`'un ilk çalışması ≈ 100 MB indirir). `ELECTRON_SKIP_BINARY_DOWNLOAD` desteklenmiyor ve iş akışlarından kaldırıldı. `electron-builder` kendi Electron zip'ini indirdiği için `dist:*` betikleri etkilenmez; araç zinciri Node ≥ 22.12 ister (`package.json` → `engines`).
- **`electron-builder` ≥ 26.18.1.** Electron 45 `electron_wer.dll` getirir; 26.18.1 bunu `VoltCad_wer.dll` olarak yeniden adlandırır (Windows hata raporlama dökümleri için).
- **Profil geri dönüşü.** Electron 45 ile açılmış bir kullanıcı profili (`%APPDATA%\VoltCAD Viewer`) daha eski bir VoltCAD (Electron 39) ile açılırsa Chromium IndexedDB'yi "bilinmeyen şema" diye siler: otomatik kurtarma kaydı ve tarayıcı tarafı eklenti / geçmiş verileri kaybolur. Sürüm düşürmeden önce bu bilinmelidir. Bu sürümden itibaren *Profil sürüm kilidi* (aşağıda) bunu engeller; ancak kilitten ÖNCEKİ derlemeler (ör. Electron 39 ile çıkmış 0.8.x) işaret dosyasını okumaz, onlarla yeni profili açmayın.

<!-- /geliştirici -->

### Profil sürüm kilidi

Program, kullanıcı profilinde son kullanılan sürümü yazan bir işaret dosyası tutar: `voltcad-profile.json` (`electron/profile-guard.cjs`).

1. **Açılışta, pencere / oturum profile dokunmadan önce** (`ready`'den ve tek örnek kilidinden önce) işaret okunur. Profil daha YENİ bir Electron ya da Chromium ana sürümüyle kullanılmışsa bu (eski) sürüm profili **açmaz**: ayrı bir profil klasörü kullanır (ör. `%APPDATA%\VoltCAD Viewer-v39`) çevrilir, böylece Chromium asıl profile hiç dokunmaz. Pencere açılmadan şu soru sorulur (işaretteki son arayüz dilinde):
   - **Çık** (varsayılan, Esc) — hiçbir şey açılmaz; güncel VoltCAD sürümünü kullanın.
   - **Ayrı profille aç** — bu sürüm kardeş klasördeki ayrı (ilk açılışta boş) profille çalışır; asıl profilin işareti ve verisi değişmez. Soru her açılışta yeniden sorulur, sessizce devam edilmez.
2. **İşaret daha eskiyse ya da yoksa** (kilit öncesi bir sürümün profili) ve profilde veri varsa, yeni ana sürümle ilk kullanımdan önce `IndexedDB` ve `Local Storage` klasörleri profildeki `backups` klasörüne kopyalanır. Son 3 yedek tutulur, eskiler silinir (yalnız bu adlandırmaya uyan klasörler). İki klasör birlikte 500 MB'tan büyükse yedek atlanır ve günlüğe `[profil] Yedek atlandı…` yazılır. Yedek tek örnek kilidi alındıktan sonra alınır (ikinci örnek kopyalamaz).
3. **İşaretin sürüm alanları, Chromium depolamaya yeni ana sürümle dokunmadan önce** yazılır: `ready`'de, olası soru yanıtlandıktan sonra ve ilk pencere / sayfa yüklemesinden önce. Böylece uygulama ilk sayfa yüklenmeden çökse ya da kapatılsa bile işaret yeni sürümü gösterir ve sonraki eski sürüm açılışı profili açmaz. İlk sayfa yüklenince `lastWrite`, arayüz dili değişince `lang` alanı tazelenir. Yazım atomiktir (geçici dosya + yeniden adlandırma) ve tekdüzedir: daha yeni bir sürümün yazdığı işaret eski bir sürümle asla düşürülmez.
   Yedek budamada az önce alınan yedek hiçbir zaman silinmez; sistem saati mevcut yedeklerden geride olsa da (CMOS pili, elle değiştirilen saat, sanal makine anlık görüntüsü) yeni yedek korunur ve en eski diğer yedek silinir.

Tek örnek kilidi ve dosya açma (komut satırı, `second-instance`, macOS `open-file`) aynen çalışır: kilit ve bekleyen dosya, seçilen profile göre işler; "Çık" seçilirse bekleyen dosya açılmaz. <!-- geliştirici -->Electron sürümü bilinmeyen ortamda (düz Node, sınamalar) koruma devre dışıdır.<!-- /geliştirici -->

#### Kurtarma: yedekten geri yükleme

1. VoltCAD'i tamamen kapatın (macOS'ta Cmd+Q; Windows'ta görev çubuğunda simge kalmasın).
2. Profil klasörünü açın: Windows `%APPDATA%\VoltCAD Viewer`, macOS `~/Library/Application Support/VoltCAD Viewer`, Linux `~/.config/VoltCAD Viewer`.
3. `backups` altında istediğiniz yedeği seçin (ad zamanı ve yedeği alan önceki ana sürümü gösterir, ör. `2026-12-21T09-30-00-000Z-from-e39`).
4. Profildeki `IndexedDB` ve `Local Storage` klasörlerini silmek yerine yeniden adlandırın (ör. `IndexedDB.eski`), sonra yedekteki aynı adlı klasörleri profile kopyalayın.
5. Yedek eski bir Electron ana sürümünden alındıysa onu **o sürümle ya da daha yenisiyle** açın; daha eski bir sürümle açmak aynı silinmeye yol açar. Gerekirse `voltcad-profile.json` dosyasını silin; sonraki açılışta yeniden yazılır (işaret yoksa açılışta bir yedek daha alınır).

"Ayrı profille aç" ile oluşan `<userData>-v<ana>` klasörü ayrı bir profildir; artık gerekmiyorsa VoltCAD kapalıyken silinebilir.

<!-- geliştirici -->

### Ana süreç paketi (`dist-electron/`)

`package.json` → `build.files` `"!node_modules/**/*"` ile `node_modules`'ü pakete koymaz; ana süreç bir npm paketi require etseydi paketlenmiş uygulama açılışta çökerdi. Bu yüzden (karar K-X2) `electron/main.cjs` ve `electron/preload.cjs` derlemede `tools/build-electron.mjs` ile **tek dosyaya** paketlenir:

- Çıktı `dist-electron/main.cjs` + `dist-electron/preload.cjs` (git'e girmez). `package.json` → `main` bunu gösterir; `build.files` `electron/**` yerine `dist-electron/**`'ı paketler.
- Vite'ın SSR derlemesi (Rolldown) kullanılır, ek bağımlılık yoktur. Yerel modüller (`./platform.cjs` …) ve `node_modules` bağımlılıkları (ileride `ws`, `bonjour-service`) içeri alınır; yalnız `electron`, Node yerleşik modülleri ve isteğe bağlı yerel eklentiler dışarıda kalır. Betik, çıktıda başka bir `require` kalırsa derlemeyi durdurur.
- **İsteğe bağlı eklentiler:** `ws` 8, `bufferutil` ve `utf-8-validate` `.node` eklentilerini `try { require(…) } catch {}` ile dener. Bunlar `OPTIONAL_EXTERNALS` listesindedir: pakete girmez (kurulu olsalar bile `.node` gömülemez), paketlenmiş uygulamada require hata verir ve kütüphane saf JS yoluna düşer. Aynı desenle yeni bir isteğe bağlı modül çıkarsa (derleme "paketlenmemiş modül kaldı" der) ve kütüphane onu gerçekten try/catch ile deniyorsa listeye eklenir.
- **Sınır — gömülü bağımlılıkların `__dirname`'i:** CJS çıktısında pakete gömülen bir `node_modules` modülünün `__dirname` / `__filename` değeri kendi klasörü değil `dist-electron/` olur. Yanındaki dosyaları (veri/JSON, `.node` ikilileri) `__dirname` ile okuyan bir bağımlılık yalnız paketlenmiş uygulamada, çalışma anında bozulur. Böyle bir bağımlılık dış (external) işaretlenmeli ve `build.files` / `asarUnpack`'e dar bir istisnayla kopyalanmalıdır. Betik, gömdüğü `node_modules` modüllerinde `__dirname` / `__filename` görürse **uyarı** basar; bu uyarı ilgili kodun gözden geçirilmesi gerektiği anlamına gelir.
- Her giriş ayrı derlenir: sandbox'lı preload bir parça (chunk) dosyasını yükleyemez, bu yüzden preload da kendi başına tek dosyadır.
- `dist-electron/` `electron/` ile aynı derinliktedir; kaynaktaki `__dirname` tabanlı yollar (`../dist`, `../dist/locales`, `preload.cjs`) değişmeden çalışır.
- Kaynak gerçeği `electron/*.cjs`'tir; testler (`tests/electron-*.test.js`) kaynakları doğrudan yükler. `npm run build` = `vite build` + `node tools/build-electron.mjs`; `npm run electron` ve bütün `dist:*` betikleri bunu çağırır. Yalnız ana süreci yeniden paketlemek için `npm run build:electron`.
- `npm run verify:release`, `release/` altında **bu derlemeden sonra üretilmiş** (mtime'ı `dist-electron/main.cjs`'ten yeni) her `app.asar`'da `dist-electron/main.cjs`, `preload.cjs`, `dist/index.html` bulunduğunu, `electron/` kaynaklarının ve `node_modules`'ün bulunmadığını denetler (CI paketleme işi ve sürüm paketleri bunu koşar). Yerelde `release/` temizlenmediği için önceki derlemelerden ya da başka platformlardan kalan paketler "eski" diye listelenip atlanır; hepsini denetlemek için `node tools/build-electron.mjs --verify-release release --all`.

<!-- /geliştirici -->

<!-- geliştirici -->

### macOS yerel ağ izni

macOS 15+ yerel ağa (LAN) bağlanan uygulamadan bir kez izin ister. İzin penceresindeki açıklama `build.mac.extendInfo.NSLocalNetworkUsageDescription` ile `Info.plist`'e yazılır (Türkçe + İngilizce tek metin). Bugün VoltCAD yerel ağı kullanmaz; metin Dalga 4'teki LAN ortak çalışma (collab-lan-host) içindir ve o özellik varsayılan kapalıdır: izin penceresi yalnız kullanıcı bir oturum başlattığında çıkar. Bonjour hizmet adı (`NSBonjourServices`) o birim eklendiğinde yazılacaktır.

<!-- /geliştirici -->

<!-- geliştirici -->

## Sürekli tümleştirme (CI)

`.github/workflows/ci.yml`, `main` ve `dalga-*` dallarına gönderimde ve bu dallara açılan PR'larda çalışır:

1. **Test** — `ubuntu-latest`, `windows-latest`, `macos-latest` (Apple Silicon) ve `macos-15-intel` (Intel) üzerinde Node 22 ile `npm ci` (Electron 42+ ikilisini kurulumda indirmez), `npm test` (`VC_TEST_TIME_FACTOR=4`; yavaş koşucularda zaman sınırlı testlere pay) ve `npm run build` (web + ana süreç paketi).
   - poppler (`pdfinfo`, `pdftotext`) üç sistemde de kurulur: Ubuntu'da `poppler-utils` (apt), macOS'ta `poppler` (brew), Windows'ta koşucuda hazır bulunan MSYS2 ile `mingw-w64-x86_64-poppler` (yalnız test adımında PATH'in sonuna eklenir). Araç yoksa ilgili denetimler atlanır, saf JS sayfa denetimi (`pdfPageInfo`) yine koşar; CI'da kurulması bağımsız okuyucu denetimlerinin de çalışması içindir.
   - Testler sabit `/tmp` / `C:\tmp` kullanmaz (`os.tmpdir()` + `mkdtemp`); Windows'ta `C:\tmp` oluşturma adımı kaldırıldı. `tests/tests-portable.test.js` her sistemde sabit geçici yol ve korumasız poppler çağrısı arar.
   - `ezdxf` Windows dışında kurulur; yoksa ilgili testler atlanır.
2. **Paketleme denetimi** — testler geçince her işletim sisteminde `electron-builder` çalıştırılır (Windows ve macOS'ta `--dir`, Linux'ta gerçek AppImage + deb), `npm run verify:release` `app.asar` içeriğini denetler ve deb içeriğindeki `.desktop` / MIME dosyaları listelenir.

Web sürümü ayrıca `pages.yml` ile `main`'e her gönderimde GitHub Pages'e yayınlanır.

<!-- /geliştirici -->

<!-- geliştirici -->

## Sürüm çıkarma

1. `package.json` içindeki `version` alanını artırın (ör. `0.9.0`), değişiklik notlarını README'ye ekleyin ve `main`'e birleştirin.
2. Etiketi gönderin:
   ```bash
   git tag v0.9.0
   git push origin v0.9.0
   ```
3. `.github/workflows/release.yml` (*Sürüm paketleri*) önce `ci.yml`'yi yeniden kullanılabilir iş akışı olarak çağırır (aynı test matrisi, poppler / ezdxf kurulumu ve paketleme denetimi; kurulum tek yerde). CI geçerse üç paket işi paralel çalışır: `windows-latest` (NSIS + taşınabilir + zip), `macos-latest` (dmg + zip, x64 ve arm64) ve `ubuntu-latest` (AppImage + deb). Paket işleri testleri yeniden çalıştırmaz; paketten sonra `npm run verify:release` koşar.
4. Üçü de başarılı olursa son iş tüm dosyaları indirip **tek** bir GitHub Release oluşturur ve otomatik sürüm notlarını ekler. Biri başarısız olursa yarım sürüm yayınlanmaz; hata giderilip iş yeniden çalıştırılabilir (*Re-run failed jobs*).
5. İş akışı *Actions* sekmesinden elle de (`workflow_dispatch`) başlatılabilir; bu durumda paketler yalnızca iş akışı çıktısı (artifact) olarak yüklenir, Release oluşturulmaz.

<!-- geliştirici -->

### Yerelde paketleme

```bash
npm run dist:win     # Windows'ta: NSIS + taşınabilir + zip
npm run dist:mac     # yalnız macOS'ta: dmg + zip (x64 + arm64)
npm run dist:linux   # Linux'ta (ya da macOS'ta): AppImage + deb
npm run dist:all     # üçü birden — pratikte yalnız macOS'ta (Windows hedefi için Wine gerekir); CI tercih edilmeli
```

`electron-builder` macOS paketlerini yalnızca macOS'ta üretebilir. Windows'tan Linux `.deb` üretmek için `fpm` gerekir, bu yüzden Linux paketleri için CI ya da bir Linux makinesi kullanın.

<!-- /geliştirici -->

<!-- geliştirici -->

### İmzalama (ileride)

- **macOS:** Developer ID sertifikası alındığında `build.mac.identity` kaldırılıp `CSC_LINK` / `CSC_KEY_PASSWORD` gizli değişkenleri tanımlanmalı, `hardenedRuntime: true` yapılmalı (`build/entitlements.mac.plist` JIT/WASM yetkilerini zaten içerir) ve `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID` ile noter onayı açılmalıdır. İş akışındaki `CSC_IDENTITY_AUTO_DISCOVERY: "false"` de kaldırılmalıdır.
- **Windows:** `CSC_LINK`, `CSC_KEY_PASSWORD` ile kod imzalama sertifikası eklenebilir.

<!-- /geliştirici -->

<!-- geliştirici -->

### Simge

`build/icon.png` 1024×1024 pikseldir; `electron-builder` bundan macOS `.icns` üretir. Linux simgeleri `build/icons` klasöründedir (16–512 piksel; simge teması daha büyüğünü tanımaz). Windows `build/icon.ico` kullanır: 48 px ve altı yazısız, üstü yazılı simge. Hepsi `npx electron tools/marka-ikonlar.cjs` ile yeniden üretilir.

**Ürün adı ve değişmeyen adlar.** Görünen ad yıldan yıla değişir (*VoltCad 2026* → *VoltCad 2027*): `package.json` (`productName`, `artifactName`, `dmg.title`, `linux`), `src/config.js` ve `electron/platform.cjs` (`APP_NAME`), `index.html` (logonun yanındaki yıl da), `public/manifest.webmanifest`, iş akışları. `tests/ad2027.test.js` bunların aynı olduğunu denetler. Şunlar yılsızdır ve değiştirilmez:

- Kullanıcı klasörü `VoltCAD Viewer` (`pinUserData`): 2026 sürümü de, yeni kurulum da koşulsuz bunu kullanır; `VoltCad 2026` adlı klasöre bakılmaz. `--user-data-dir` ile verilen klasöre dokunulmaz.
- `appId`, kurulum kimliği (`appId`'den türer), dosya türü adları, `app://local`, güncelleme ürün adı `voltcad-viewer`.
- Windows program dosyası `VoltCad.exe` (`win.executableName`) ve Linux klasörü `/opt/VoltCad` (`-c.productName=VoltCad`).
- macOS Anahtar Zinciri ve Linux parola kasasındaki kayıt `VoltCad 2026` adıyla kalır (`holdSecretName`).

<!-- /geliştirici -->

<!-- /geliştirici -->
