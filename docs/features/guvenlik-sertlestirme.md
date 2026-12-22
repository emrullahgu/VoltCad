# Güvenlik sertleştirme (Ü7)

Ürünleşme planı (`docs/arastirma/2026-12-21-urunlesme-plani.md`) §6.1 bulgularının Ü0'dan ([security](security.md))
sonra kalan kısmı. Ayrıştırıcı fuzzing ayrı birimdedir.

| Bulgu | Durum | Ne yapıldı | Kod |
|---|---|---|---|
| Y-4 fuse | Tamam | Electron fuse'ları paketlemede yakılır, paket denetiminde okunur | `package.json` `build.electronFuses`, `tools/build-electron.mjs --verify-fuses` |
| Y-4 SHA256SUMS + imza | Tamam | Sürüm iş akışı `SHA256SUMS` ve ayrık Ed25519 imzası üretir; SLSA provenance | `tools/release-sign.mjs`, `.github/workflows/release.yml` |
| Y-4 imzalı güncelleme | Tamam | Ed25519 imzalı bildirim, onaylı indirme ve kurulum | [guncelleme](guncelleme.md) |
| Y-4 kod imzalama | Yapılandırma bekliyor | Authenticode / Developer ID sertifikası gerekir; depoya sertifika yazılmaz | [guncelleme](guncelleme.md#resmî-sürüm-yapılandırması) |
| O-1 prototip kirliliği | Tamam | Pano adı sözlükleri prototipsiz; `.vcad` JSON'unda `__proto__` atılır | `src/safeobj.js`, `src/ext/{cabinet,cabviews,thermal,busbar,vwire,cabcheck}.js`, `src/vcadfile.js` |
| O-2 DoS | Kısmen | Blok açılımı ilkel bütçesi, MINSERT sınırı. Dosya boyutu sorusu [mobil](mobil.md) biriminde vardı | `src/geometry.js` |
| O-6 CI | Tamam | En az yetki, SHA ile sabit action'lar, `npm ci --ignore-scripts`, sürümü sabit `pip`, audit kapısı, Dependabot | `.github/workflows/*.yml`, `.github/dependabot.yml` |
| D-4 zip `hasOwn` | Tamam | Arşiv girdileri prototipsiz sözlük; `__proto__` adlı girdi atlanır | `src/zipsafe.js` |
| Açık bildirme | Tamam | `SECURITY.md`, `/.well-known/security.txt` (RFC 9116) | kök dizin, `public/.well-known/` |

## Electron fuse'ları

Fuse'lar Electron yürütülebilir dosyasına gömülü açma / kapama anahtarlarıdır. electron-builder paketleme sırasında
`@electron/fuses` ile yakar (imzalamadan hemen önce). `npm run verify:fuses` paketlenmiş dosyadaki teli okur.

| Fuse | Değer | Neden |
|---|---|---|
| `RunAsNode` | kapalı | `ELECTRON_RUN_AS_NODE=1` ile uygulama Node yorumlayıcısı gibi kullanılamaz (imzalı dosya üzerinden kod çalıştırma) |
| `EnableNodeOptionsEnvironmentVariable` | kapalı | `NODE_OPTIONS=--require …` ile kod enjeksiyonu yok |
| `EnableNodeCliInspectArguments` | kapalı | `--inspect` / `--inspect-brk` ile hata ayıklayıcı bağlanamaz |
| `EnableEmbeddedAsarIntegrityValidation` | açık | `app.asar` özeti yürütülebilir dosyaya gömülür; değiştirilen `app.asar` yüklenmez (Windows ve macOS) |
| `OnlyLoadAppFromAsar` | açık | Yanına konan `app/` klasörü ya da `default_app.asar` yok sayılır |
| `GrantFileProtocolExtraPrivileges` | kapalı | Uygulama `app://` şemasını kullanır; `file://` sayfalarına ek ayrıcalık gerekmez |
| `EnableCookieEncryption` | açık | Çerez deposu işletim sistemi kasasıyla şifrelenir |
| `LoadBrowserProcessSpecificV8Snapshot` | kapalı | Kullanılmıyor |

`resetAdHocDarwinSignature` macOS'ta fuse yakıldıktan sonra ad-hoc imzayı yeniler (sertifikasız derleme).
Asar bütünlüğü Linux'ta desteklenmez; orada yalnız diğer fuse'lar etkilidir. CI'da fuse denetimi Windows ve macOS
paketlerinde çalışır.

Geliştirme ortamında (`npm run electron`) fuse yoktur. Yalnız paketlenmiş uygulama etkilenir. Paketlenmiş uygulamada
`--inspect` ile hata ayıklama yapılamaz.

## Prototip kirliliği (O-1)

Pano adı kullanıcının yazdığı metindir. `"__proto__"` ya da `"constructor"` adlı bir pano düz nesnede
`Object.prototype`'a ya da `Object` işlevine ulaşıyordu. Üstüne yazılan alanlar bütün nesnelere sızıyordu.

* Pano adıyla anahtarlanan bütün durum sözlükleri (`cabinet`, `cabviews`, `thermal`, `busbar`, `vwire`) prototipsizdir
  (`Object.create(null)`). Okumalar yalnız kendi alanına bakar (`own`).
* `.vcad` dosyası okunurken JSON'daki `__proto__` anahtarları her düzeyde atılır.
* `.vcad` biçimi değişmedi: prototipsiz sözlük düz nesne gibi yazılır.

## Hizmet dışı bırakma (O-2)

* Üst düzey her blok başvurusu (INSERT, ölçü, tablo) en çok 2.000.000 alt nesne çağrısı açabilir
  (`TESS_BUDGET`). 16 düzey derinlik sınırı vardı ama her düzeyde çok sayıda başvuru üstel büyüyordu.
* MINSERT dizisi en çok 100.000 kopya çizer (`MINSERT_MAX`). Fazla satır ve sütun çizilmez.
* Sınıra takılma `tessStats` sayacına yazılır. Olağan çizimler etkilenmez.
* Dosya açılmadan önce boyut ve bellek uyarısı [mobil](mobil.md) biriminde zaten vardı.

## CI sertleştirme (O-6)

* İş akışı geneli `contents: read`. Yazma yetkisi yalnız gereken işte: sürüm yayımlama (`contents: write`,
  provenance için `id-token` + `attestations`), Pages yayımlama (`pages`, `id-token`).
* Bütün üçüncü taraf action'lar 40 haneli commit SHA'sıyla sabitlendi (yanında sürüm yorumu). Dependabot haftalık
  güncelleme PR'ı açar.
* `npm ci --ignore-scripts`: bağımlılıkların kurulum betikleri çalışmaz. Electron ikilisini electron-builder indirir.
* `ezdxf` sürümü sabit (`==1.4.5`).
* `npm audit --omit=dev --audit-level=high`: dağıtılan bağımlılıklardaki yüksek ve kritik açık CI'ı durdurur.
  Derleme zinciri yalnız raporlanır.

## Açık bildirme

`SECURITY.md` bildirim yolunu (GitHub özel güvenlik bildirimi), süreleri ve kapsamı anlatır.
`public/.well-known/security.txt` web sürümüyle yayımlanır. `Expires` alanı en geç bir yıl içinde yenilenmelidir
(sınama denetler).

## Kalanlar

| Bulgu | Neden kaldı | Öneri |
|---|---|---|
| O-2 dosya kaynaklı düzenli ifade | Ayrıştırıcılar başka birimin dosyalarında | Düzenli ifadeyi işçide zaman aşımıyla çalıştır |
| D-3 güvenlik tercihleri localStorage'da | `agent-keys-privacy` birimiyle birlikte ana sürece taşınacak | `SECURELOAD`, güvenilir anahtarlar ana süreç deposunda |
| D-6 kilit dosyasında kullanıcı ve makine adı | Kilidin işlevi için gerekli | KVKK aydınlatma metninde belirtilmeli |
| D-7 LibreDWG bellek güvenliği | DWG kodu başka birimde | İşçi bellek ve süre sınırı |
| Y-4 kod imzalama ve noter onayı | Sertifika süreci | Azure Trusted Signing, Apple Developer ID |

D-1 (occt IPC şeması), D-2 (`save-file` güvenilmeyen yolda pencere) ve D-5 (Linux'ta anahtarlık yoksa anahtar diske
yazılmaz) önceki birimlerde kapatılmıştı.
