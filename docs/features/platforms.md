# Desteklenen platformlar, kurulum ve sürüm çıkarma

VoltCAD Viewer tek bir kod tabanından hem web uygulaması (GitHub Pages, PWA) hem de Electron masaüstü uygulaması olarak derlenir. Masaüstü paketleri `electron-builder` ile üretilir; yapılandırma `package.json` → `build` bölümündedir.

## Desteklenen işletim sistemleri

| Platform | Mimari | Paketler | Durum |
|---|---|---|---|
| Windows 10 / 11 | x64 | NSIS kurulum (`.exe`), taşınabilir (`.exe`), `.zip` | Yerelde ve CI'da derlenip denenir |
| macOS 12 Monterey ve üzeri | Apple Silicon (arm64) | `.dmg`, `.zip` | CI'da derlenir, imzasız (ad-hoc) |
| macOS 12 Monterey ve üzeri | Intel (x64) | `.dmg`, `.zip` | CI'da derlenir, imzasız (ad-hoc) |
| Linux (Ubuntu 22.04+, Debian 12+, Fedora vb.) | x64 | `.AppImage` (her dağıtım), `.deb` (Debian/Ubuntu) | CI'da derlenir |
| Web (Chrome, Edge, Firefox, Safari) | — | Kurulum yok / PWA | GitHub Pages |

macOS için alt sürüm sınırı Electron 39'un gereksinimidir (macOS 12+). Linux'ta arm64 paketleri şu an üretilmez; `electron-builder` x64 bir makineden `--linux --arm64` ile arm64 AppImage/deb üretebilir, ancak bu denenmemiştir.

### Dosya adları

Tüm paketler `VoltCAD-Viewer-<sürüm>-<mimari>-<platform>.<uzantı>` düzenini izler:

| Dosya | Platform |
|---|---|
| `VoltCAD-Viewer-Setup-0.8.1-x64.exe` | Windows kurulum |
| `VoltCAD-Viewer-Portable-0.8.1-x64.exe` | Windows taşınabilir |
| `VoltCAD-Viewer-0.8.1-x64-win.zip` | Windows zip |
| `VoltCAD-Viewer-0.8.1-arm64-mac.dmg` / `…-arm64-mac.zip` | macOS Apple Silicon |
| `VoltCAD-Viewer-0.8.1-x64-mac.dmg` / `…-x64-mac.zip` | macOS Intel |
| `VoltCAD-Viewer-0.8.1-x86_64-linux.AppImage` | Linux AppImage |
| `VoltCAD-Viewer-0.8.1-amd64-linux.deb` | Debian / Ubuntu |

Linux'ta `<mimari>` paket biçiminin kendi adlandırmasıyla yazılır (deb için `amd64`; AppImage için `electron-builder` sürümüne göre `x86_64`).

## Kurulum

### Windows

1. *Releases* sayfasından `VoltCAD-Viewer-Setup-<sürüm>-x64.exe` dosyasını indirip çalıştırın. Kurulum kullanıcı bazlıdır (yönetici yetkisi gerekmez), klasör değiştirilebilir, masaüstü kısayolu oluşturulur.
2. Kurulum istemiyorsanız `VoltCAD-Viewer-Portable-<sürüm>-x64.exe` doğrudan çalışır; `.zip` sürümü de klasöre açılıp `VoltCAD Viewer.exe` ile başlatılır.

Dosyalar kod imzalı olmadığından SmartScreen ilk çalıştırmada uyarabilir: *Ek bilgi → Yine de çalıştır*.

### macOS

1. İşlemcinize uygun `.dmg` dosyasını indirin: Apple Silicon (M1/M2/M3/M4) için `…-arm64-mac.dmg`, Intel Mac için `…-x64-mac.dmg`. ( → *Bu Mac Hakkında* → *Çip / İşlemci*.)
2. `.dmg` dosyasını açın ve **VoltCAD Viewer** simgesini *Uygulamalar* klasörüne sürükleyin.
3. Uygulama Apple Developer ID ile imzalı ve noter onaylı (notarized) **değildir**; yalnızca ad-hoc imzalıdır. Bu nedenle ilk açılışta Gatekeeper engeller:
   - **macOS 14 ve öncesi:** *Uygulamalar*'da simgeye **sağ tıklayın (Control-tık) → Aç**, çıkan pencerede yine **Aç** deyin. Bu yalnızca bir kez gerekir.
   - **macOS 15 Sequoia ve sonrası:** sağ tık → Aç artık yeterli değildir. Uygulamayı bir kez açmayı deneyin, sonra *Sistem Ayarları → Gizlilik ve Güvenlik* sayfasının altındaki **“Yine de Aç”** düğmesine basın ve parolanızla onaylayın.
   - **“Hasarlı, Çöp Sepeti'ne taşıyın” iletisi** ya da yukarıdakiler işe yaramazsa karantina işaretini Terminal'den kaldırın:
     ```bash
     xattr -dr com.apple.quarantine "/Applications/VoltCAD Viewer.app"
     ```
4. `.zip` sürümü aynı uygulamayı içerir (açıp `VoltCAD Viewer.app`'i *Uygulamalar*'a taşıyın); aynı Gatekeeper adımları geçerlidir.

Neden ayrı x64 ve arm64 paketleri? Evrensel (universal) paket her iki mimarinin Electron ikililerini taşıdığı için yaklaşık iki kat büyüktür; ayrı paketler daha küçüktür ve uygulamada yerel (native) modül olmadığından (DWG okuyucu ve kısıt çözücü WebAssembly) her iki paket de tek bir Apple Silicon koşucusunda derlenebilir.

### Linux — AppImage

```bash
chmod +x VoltCAD-Viewer-*-linux.AppImage
./VoltCAD-Viewer-*-linux.AppImage
```

- AppImage kurulum gerektirmez; her dağıtımda çalışır. Bazı dağıtımlarda (Ubuntu 22.04+) AppImage'ların çalışması için FUSE 2 kütüphanesi gerekir: `sudo apt install libfuse2` (Ubuntu 24.04: `libfuse2t64`).
- Menüye ekleme ve dosya ilişkilendirmesi için [AppImageLauncher](https://github.com/TheAssassin/AppImageLauncher) ya da *Gear Lever* gibi bir araç kullanılabilir; AppImage kendi başına sisteme dosya türü kaydetmez.

### Linux — Debian / Ubuntu (.deb)

```bash
sudo apt install ./VoltCAD-Viewer-*-amd64-linux.deb
```

- `apt install ./dosya.deb` biçimi bağımlılıkları (GTK 3, NSS, libgbm, ALSA vb.) otomatik kurar; `dpkg -i` kullanırsanız ardından `sudo apt -f install` çalıştırın.
- Uygulama `/opt/VoltCAD Viewer/` altına kurulur, komut adı `voltcad-viewer`'dır; menüde *Grafik* / *Mühendislik* altında görünür.
- Kaldırma: `sudo apt remove voltcad-viewer`.
- ALSA bağımlılığı `libasound2t64 | libasound2` olarak yazılmıştır: Ubuntu 24.04+ (t64 geçişi) ve Debian 12 / Ubuntu 22.04 her ikisi de karşılanır.

## Dosya ilişkilendirmeleri

| Uzantı | Tür adı | Windows | macOS rolü | Linux MIME türü |
|---|---|---|---|---|
| `.vcad` | VoltCAD Projesi | ✔ | Editor (sahibi: *Owner*, `tr.voltcad.viewer.vcad` UTI'si dışa aktarılır) | `application/x-voltcad` (yeni tür, paketle kaydedilir) |
| `.dwg` | AutoCAD Drawing | ✔ | Viewer | `image/vnd.dwg` |
| `.dxf` | Drawing Exchange Format | ✔ | Editor | `image/vnd.dxf` |
| `.lsp` | AutoLISP | ✔ | Editor (*Alternate*) | `text/x-autolisp` |
| `.scr` | AutoCAD Script | ✔ | Editor (*Alternate*) | `text/x-autocad-script` |

- **Windows:** NSIS kurulumu ilişkilendirmeleri kaydeder (taşınabilir sürüm kaydetmez).
- **macOS:** `Info.plist` içine `CFBundleDocumentTypes` yazılır; uygulama *Uygulamalar*'a taşınıp bir kez açıldığında Finder'ın *Birlikte Aç* menüsünde görünür.
- **Linux (.deb):** `/usr/share/applications/voltcad-viewer.desktop` dosyası `MimeType=` satırını, `/usr/share/mime/packages/voltcad-viewer.xml` dosyası da yukarıdaki türlerin `shared-mime-info` tanımını içerir; kurulumda `update-mime-database` / `update-desktop-database` çalıştırılır. Masaüstü dosyası `Exec=… %F` ile yerel dosya yolu alır.

## Bilinen platform farkları

| Konu | Windows | macOS | Linux |
|---|---|---|---|
| Dosyayı çift tıklayarak açma | Komut satırı argümanı ile (çalışır) | Finder dosyayı `open-file` olayıyla gönderir; ana süreçte bu olay henüz işlenmiyor (aşağıya bakın) | `.deb`: argüman ile (çalışır). AppImage + AppImageLauncher: `%U` ile `file://` adresi gelebilir |
| Uygulama menüsü | Yok (gizli) | Menü çubuğu boş; metin kutularında ⌘C / ⌘V / ⌘X / ⌘A çalışmayabilir (Electron bu kısayolları macOS'ta *Düzen* menüsü rolleriyle sağlar) | Yok (gizli) |
| Son pencere kapanınca | Uygulama kapanır | Uygulama kapanır (macOS geleneğinden farklı olarak Dock'ta kalmaz) | Uygulama kapanır |
| Dosya yolu büyük/küçük harf | Duyarsız | Genellikle duyarsız (APFS varsayılanı) | Duyarlı |
| Kod imzası | Yok (SmartScreen uyarısı) | Ad-hoc (Gatekeeper uyarısı) | Gerekmez |
| Otomatik güncelleme | Yok | Yok | Yok |

**Yapılacak (kaynak kodu tarafında):** macOS'ta Finder'dan çift tıklanan / Dock simgesine bırakılan dosyalar için `electron/main.cjs` içinde `app.on('open-file', …)` dinleyicisi eklenmeli (uygulama hazır değilken gelen yol saklanıp pencere açılınca gönderilmeli); Linux'ta `file://` biçimindeki argümanlar `fileURLToPath` ile yola çevrilmeli; macOS'ta `Menu.setApplicationMenu(null)` yerine yalnız *uygulama* ve *Düzen* (`role: 'editMenu'`) menülerini içeren asgari bir menü kurulmalı. Bu paketleme biriminin kapsamı dışında bırakıldı.

## Sürekli tümleştirme (CI)

`.github/workflows/ci.yml`, `main` ve `dalga-*` dallarına gönderimde ve bu dallara açılan PR'larda çalışır:

1. **Test** — `ubuntu-latest`, `windows-latest`, `macos-latest` (Apple Silicon) ve `macos-15-intel` (Intel) üzerinde Node 22 ile `npm ci` (`ELECTRON_SKIP_BINARY_DOWNLOAD=1`), `npm test` (`VC_TEST_TIME_FACTOR=4`; yavaş koşucularda zaman sınırlı testlere pay) ve `npx vite build`. Ubuntu'da `poppler-utils`, macOS'ta `poppler` (pdfinfo) ve Windows dışında `ezdxf` kurulur; bunlar yoksa ilgili testler atlanır.
2. **Paketleme denetimi** — testler geçince her işletim sisteminde `electron-builder` çalıştırılır (Windows ve macOS'ta `--dir`, Linux'ta gerçek AppImage + deb) ve deb içeriğindeki `.desktop` / MIME dosyaları listelenir.

Web sürümü ayrıca `pages.yml` ile `main`'e her gönderimde GitHub Pages'e yayınlanır.

## Sürüm çıkarma

1. `package.json` içindeki `version` alanını artırın (ör. `0.9.0`), değişiklik notlarını README'ye ekleyin ve `main`'e birleştirin.
2. Etiketi gönderin:
   ```bash
   git tag v0.9.0
   git push origin v0.9.0
   ```
3. `.github/workflows/release.yml` (*Sürüm paketleri*) üç işi paralel çalıştırır: `windows-latest` (NSIS + taşınabilir + zip), `macos-latest` (dmg + zip, x64 ve arm64) ve `ubuntu-latest` (AppImage + deb). Her iş önce testleri çalıştırır.
4. Üçü de başarılı olursa son iş tüm dosyaları indirip **tek** bir GitHub Release oluşturur ve otomatik sürüm notlarını ekler. Biri başarısız olursa yarım sürüm yayınlanmaz; hata giderilip iş yeniden çalıştırılabilir (*Re-run failed jobs*).
5. İş akışı *Actions* sekmesinden elle de (`workflow_dispatch`) başlatılabilir; bu durumda paketler yalnızca iş akışı çıktısı (artifact) olarak yüklenir, Release oluşturulmaz.

### Yerelde paketleme

```bash
npm run dist:win     # Windows'ta: NSIS + taşınabilir + zip
npm run dist:mac     # yalnız macOS'ta: dmg + zip (x64 + arm64)
npm run dist:linux   # Linux'ta (ya da macOS'ta): AppImage + deb
npm run dist:all     # üçü birden — pratikte yalnız macOS'ta (Windows hedefi için Wine gerekir); CI tercih edilmeli
```

`electron-builder` macOS paketlerini yalnızca macOS'ta üretebilir. Windows'tan Linux `.deb` üretmek için `fpm` gerekir, bu yüzden Linux paketleri için CI ya da bir Linux makinesi kullanın.

### İmzalama (ileride)

- **macOS:** Developer ID sertifikası alındığında `build.mac.identity` kaldırılıp `CSC_LINK` / `CSC_KEY_PASSWORD` gizli değişkenleri tanımlanmalı, `hardenedRuntime: true` yapılmalı (`build/entitlements.mac.plist` JIT/WASM yetkilerini zaten içerir) ve `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID` ile noter onayı açılmalıdır. İş akışındaki `CSC_IDENTITY_AUTO_DISCOVERY: "false"` de kaldırılmalıdır.
- **Windows:** `CSC_LINK`, `CSC_KEY_PASSWORD` ile kod imzalama sertifikası eklenebilir.

### Simge

`build/icon.png` 512×512 pikseldir; `electron-builder` bundan macOS `.icns`, Windows `.ico` ve Linux simgelerini üretir. 512 piksel macOS için asgari boyuttur; Retina Dock/Finder görünümü için 1024×1024 bir PNG önerilir.
