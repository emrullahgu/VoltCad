# İmzalı güncelleme kanalı ve sürüm imzası (Ü7)

<!-- geliştirici -->Ürünleşme planı §6.1 Y-4 ve §6.2 madde 7 ve 9.<!-- /geliştirici --> Masaüstü sürümü yeni sürümü yalnız kullanıcı isteyince denetler.
Güncelleme bildirimi Ed25519 ile imzalıdır. Kurulum dosyası boyut ve SHA-256 özetiyle doğrulanır. Kendiliğinden
denetim, indirme ya da kurulum yoktur.

| Parça | Dosya |
|---|---|
| Saf çekirdek: zarf imzalama ve doğrulama, manifest denetimi, sürüm karşılaştırma, karar, akışlı indirme | `electron/updater.cjs` |
| Ana süreç IPC'si (ad alanı `update`) | `electron/ipc/update.cjs` |
| Güvenilir açık anahtarlar ve besleme adresi | `electron/update-keys.cjs` |
| Oluşturucu yardımcıları (adres, çıkış hedefi, iletiler) | `src/update/client.js` |
| Pencere ve komut | `src/ext/appupdate.js` |
| Sürüm imzalama aracı | `tools/release-sign.mjs` |
| Sınamalar | `tests/u7-sertlestirme.test.js`, `tests/u7-guncelleme-akis.test.js` |

## Komut

| Komut | Türkçe | İş |
|---|---|---|
| `APPUPDATE`, `UPDATECHECK` | `GUNCELLEME`, `GÜNCELLEME` | Güncellemeler penceresi: kurulu sürüm, kanal (Kararlı / Beta), **Güncellemeyi denetle**, **İndir**, **Kur…** |

Menüde: **Güncellemeleri denetle…**. Web sürümünde bu komut PWA güncellemesine yönlendirir (`GUNCELLEMEDENETLE`,
[pwa](pwa.md)). İnceleme modunda izinlidir: belgeye dokunmaz, çizim verisi göndermez.

## Akış

Pencere kendi `<dialog>` öğesindedir. Çıkış kapısının izin ve önizleme pencereleri onun üstünde açılır. Pencere
kapatılıp yeniden açılabilir; süren indirme ve sonucu görünür. İndirme sürerken kanal değiştirilemez. Kanal
değişince eski kanaldan indirilmiş kurulum dosyası silinir.

1. **Denetle.** Pencere kanal dosyasını (`<besleme>/stable.json` ya da `beta.json`) çıkış kapısından ister
   ([privacy](privacy.md)). İlk kez izin sorulur, her istekte önizleme gösterilir, denetim kaydına yazılır.
   Gönderilen yalnız bir GET isteğidir. Çizim, kullanıcı adı, cihaz kimliği ya da telemetri gönderilmez. Sunucu IP
   adresini görür.
2. **Doğrula.** Gelen zarf ana sürece verilir. İmza ana süreçte, uygulamaya gömülü açık anahtarlarla doğrulanır.
   Oluşturucu imza kararı veremez ve indirme adresi gönderemez. Adres yalnız doğrulanmış manifestten gelir.
3. **İndir** (düğmeyle). Önce dosya adresine çıkış kapısından bir HEAD isteği gider. Dosya başka bir kökendeyse
   (ör. CDN) bu köken için yeniden izin sorulur. Manifestin `origins` alanındaki yönlendirme kökenleri de izin
   penceresinde gösterilir. Asıl indirme ana süreçte yapılır. Adres ve her yönlendirme hem çıkış izin listesinde hem
   de imzalı manifestin kökenlerinde olmalıdır. Bildirilen boyut aşılırsa indirme kesilir. Sonda SHA-256 özeti denetlenir. Hatalı
   dosya silinir. Dosya `userData/updates/` altına yazılır.
4. **Kur** (düğmeyle). Ana süreç özeti denetler, kendi onay penceresini gösterir ve onaydan sonra, dosyayı açmadan
   hemen önce özeti yeniden denetler. Değişen dosya açılmaz ve silinir.
   Windows kurulumunda (NSIS) kurulum programı açılır ve VoltCAD kapanır. Taşınabilir sürüm, macOS (dmg) ve Linux
   (AppImage / deb) için dosya klasöründe gösterilir; kurulumu kullanıcı başlatır.

<!-- geliştirici -->

## Biçim

Kanal dosyası tek bir imzalı zarftır:

```json
{ "schema": "voltcad-update-envelope/1", "alg": "Ed25519", "kid": "…",
  "payload": "<manifest JSON'unun base64'ü>", "sig": "<payload baytları üzerinde Ed25519 imzası, base64>" }
```

Manifest:

```json
{ "schema": "voltcad-update/1", "product": "voltcad-viewer", "channel": "stable", "version": "0.9.0",
  "released": "2027-01-10T09:00:00.000Z", "expires": "2027-02-09T09:00:00.000Z", "minVersion": "0.8.0",
  "notes": { "tr": "…", "en": "…" },
  "origins": [ "https://release-assets.githubusercontent.com" ],
  "files": [ { "platform": "win32", "arch": "x64", "kind": "nsis", "name": "VoltCAD-Viewer-Setup-0.9.0-x64.exe",
               "url": "https://…/VoltCAD-Viewer-Setup-0.9.0-x64.exe", "size": 123456789, "sha256": "…" } ] }
```

`origins` isteğe bağlıdır (en çok 8). Dosya adresinin yönlendirebileceği başka https kökenlerini bildirir. Burada
olmayan bir kökene yönlendirme reddedilir (`NOT_ALLOWED`).

<!-- /geliştirici -->

## Güvenlik kuralları

| Tehdit | Önlem |
|---|---|
| Sahte sunucu ya da araya giren saldırgan | İmza gömülü açık anahtarla doğrulanır; TLS'e ek güvence |
| `alg` karışıklığı (RFC 8725) | Algoritma sabit Ed25519; zarftaki `alg` yalnız denetlenir |
| Anahtar sızıntısı | `kid` ile anahtar döndürme; eski anahtar `notAfter` ile süreli |
| Dondurma (eski bildirimi sonsuza dek sunma) | `expires` zorunlu, en çok 90 gün |
| Geri alma (eski sürüme indirme) | Yalnız kurulu sürümden yeni sürüm önerilir; daha önce kabul edilenden eski tarihli bildirim reddedilir (`userData/updates/state.json`) |
| Dosya değiştirme | Boyut + SHA-256; kurulum onayından sonra, açmadan hemen önce yeniden denetim |
| Rızasız ağ erişimi | Çıkış kapısı: rıza, önizleme, denetim kaydı; ana süreç indirmesi izin listesine bağlı |
| Anahtarsız derleme | Güvenilir anahtar yoksa<!-- geliştirici --> (`electron/update-keys.cjs` boş)<!-- /geliştirici --> her bildirim reddedilir (kapalı başarısız) |

Depodaki derlemede anahtar listesi boştur ve besleme adresi çözümlenmeyen `.invalid` alan adıdır. Resmî sürüm
yapılandırması aşağıdaki gibi yapılır.

<!-- geliştirici -->

## Resmî sürüm yapılandırması

1. Anahtar üret (bir kez, güvenli bir makinede):
   `node tools/release-sign.mjs keygen --out <güvenli-yol>/voltcad-release.key`
   Gizli anahtar yalnız o dosyaya yazılır (0600), ekrana basılmaz. Komut `{kid, publicKey}` satırını ve açık anahtar
   PEM dosyasını verir.
2. `electron/update-keys.cjs` içinde `KEYS` listesine bu satırı, `FEED` alanına gerçek besleme adresini yazın.
3. Gizli anahtarı GitHub deposunda `VOLTCAD_RELEASE_SIGNING_KEY` gizli değişkeni olarak saklayın. İsterseniz `kid`'i
   `VOLTCAD_RELEASE_KEY_ID` değişkenine yazın.
4. Sürüm iş akışı (`.github/workflows/release.yml`) paketleri derledikten sonra `SHA256SUMS`, `SHA256SUMS.sig`
   (64 bayt ham Ed25519 imzası) ve `SHA256SUMS.sig.json` üretir ve sürüme ekler. Gizli değişken yoksa yalnız
   `SHA256SUMS` üretilir. Ayrıca GitHub derleme kaynağı kanıtı (SLSA provenance) eklenir.
5. Kanal dosyasını üretin ve beslemeye yükleyin:
   `node tools/release-sign.mjs manifest release --channel stable --base-url https://<indirme-kökü>/v0.9.0 --notes notlar.md`
   Dosyalar GitHub Releases'teyse (`--base-url https://github.com/<sahip>/<depo>/releases/download/v0.9.0`) GitHub'ın
   dosya kökenleri `origins` alanına kendiliğinden eklenir. Başka bir kökene yönlendiren sunucuda
   `--origins https://a,https://b` verin; verilmezse indirme başarısız olur.

Bağımsız doğrulama:

```sh
sha256sum -c SHA256SUMS --ignore-missing
openssl pkeyutl -verify -pubin -inkey voltcad-release.pub.pem -rawin -in SHA256SUMS -sigfile SHA256SUMS.sig
node tools/release-sign.mjs verify release --pubkey <açık anahtar>
```

Kod imzalama (Windows Authenticode / Azure Trusted Signing, macOS Developer ID + noter onayı) sertifika gerektirir ve
henüz yapılandırılmadı. electron-builder bunları ortam değişkenleriyle (`CSC_LINK`, `CSC_KEY_PASSWORD`,
`APPLE_ID` …) alır; sertifika hiçbir zaman depoya yazılmaz. Ed25519 imzası Authenticode'un yerine geçmez, güncelleme
kanalını ve indirilen dosyanın bütünlüğünü korur.

Not: Ed25519, depodaki eklenti ve mağaza imzalarıyla aynı algoritmadır. Kuantum sonrası imzaya (ML-DSA) geçiş zarf
biçimindeki `alg` ve `kid` alanlarıyla ileride eklenebilir.

<!-- /geliştirici -->
