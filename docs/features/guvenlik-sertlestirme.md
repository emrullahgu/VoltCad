# Güvenlik sertleştirme (Ü7)

Ürünleşme planı (`docs/arastirma/2026-12-21-urunlesme-plani.md`) §6.1 bulgularının Ü0'dan ([security](security.md))
sonra kalan kısmı. Ayrıştırıcı fuzzing: [security](security.md).

| Bulgu | Durum | Ne yapıldı | Kod |
|---|---|---|---|
| Y-4 fuse | Tamam | Electron fuse'ları paketlemede yakılır, paket denetiminde okunur | `package.json` `build.electronFuses`, `tools/build-electron.mjs --verify-fuses` |
| Y-4 SHA256SUMS + imza | Tamam | Sürüm iş akışı `SHA256SUMS` ve ayrık Ed25519 imzası üretir; SLSA provenance | `tools/release-sign.mjs`, `.github/workflows/release.yml` |
| Y-4 imzalı güncelleme | Tamam | Ed25519 imzalı bildirim, onaylı indirme ve kurulum | [guncelleme](guncelleme.md) |
| Y-4 kod imzalama | Yapılandırma bekliyor | Authenticode / Developer ID sertifikası gerekir; depoya sertifika yazılmaz | [guncelleme](guncelleme.md#resmî-sürüm-yapılandırması) |
| O-1 prototip kirliliği | Tamam | Pano adı sözlükleri prototipsiz; `.vcad` JSON'unda `__proto__` atılır | `src/safeobj.js`, `src/ext/{cabinet,cabviews,thermal,busbar,vwire,cabcheck}.js`, `src/vcadfile.js` |
| O-2 DoS | Kısmen | Başvuru ve çizim düzeyinde blok açılımı bütçesi (2B, işçi, 3B), MINSERT sınırı, eksik çizim uyarısı. Dosya boyutu sorusu [mobil](mobil.md) biriminde vardı | `src/geometry.js`, `src/view3d.js`, `src/drawlimit.js`, `src/ext/tesslimit.js` |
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
* `.vcad` dosyası okunurken JSON'daki `__proto__` anahtarları (kaçışlı yazılmış olsa da) her düzeyde atılır. Metin
  bu anahtarı içeremiyorsa dosya yerel ayrıştırıcıyla, ek maliyet olmadan okunur (`mayHoldProtoKey`).
* `.vcad` biçimi değişmedi: prototipsiz sözlük düz nesne gibi yazılır.

## Hizmet dışı bırakma (O-2)

2B çizim, ayrıştırma işçisi, PARÇALA ve dosya yazımı tek bütçe düzenini kullanır (`src/geometry.js`, `TESS_LIMITS`):

| Sınır | Değer | Kapsam |
|---|---|---|
| `ref` | 2.000.000 birim | Üst düzey tek blok başvurusu (INSERT, ölçü, tablo) |
| `doc` | 6.000.000 birim | Bir belgedeki bütün başvuruların toplamı |
| `rest` | 200 birim | Belge bütçesinin son onda birine girilince başvuru başına pay (nesne tümden kaybolmasın) |
| `minsert` | 1.000.000 kopya | Tek MINSERT dizisi (ilk satırlar çizilir) |
| `explode` | 1.000.000 nesne | PARÇALA; aşan başvuru olduğu gibi kalır. "Parçala" işaretli blok ekleme hata iletisi verir |

Birim: gezilen her alt nesne ve her MINSERT kopyası 1 (boş ya da görünmez içerik de sayılır), bir alt nesnenin ilk ilkelinden
sonraki her ilkel 1, ilkellerin her 12 noktası 1 (küsurat birikir; her ilkelin ilk 5 noktası ücretsizdir, uzun yazının 16
karakteri bir nokta sayılır). Böylece harcama hem süreyi hem belleği sınırlar: nokta belleği belge başına en çok yaklaşık
1,2 GB, tek başvuruda 0,4 GB olur.

3B sahnenin parça sayısı farklı olduğundan kendi sınırları vardır, pay kuralı aynıdır (`src/view3d.js`, `VIEW3D_LIMITS`):
nesne başına 1.500.000 ziyaret ve 5.000.000 parça, belge toplamı 4.000.000 ziyaret ve 6.000.000 parça. Blok içerikli çoklu gösterge (MLEADER) de bu sınırlara girer.

16 düzey derinlik sınırı vardı ama her düzeyde çok sayıda başvuru üstel büyüyordu. Belge toplamı düzenlemede de tutulur:
silinen ya da yeniden kurulan nesnenin harcaması geri verilir. İşçide hazırlanan geometri harcamayı ve kesilme durumunu ana
iş parçacığına taşır; iki yol aynı sonucu verir. DXF yazımı ölçüyü patlatırken sınırsız açar (`fullTessPass`): kesilmiş açılım
dosyaya yazılmaz.

Sınıra takılan çizim sessizce eksik kalmaz:

* Ekranda tek kalıcı bir şerit kesilen blokları adıyla bildirir; **Nesneleri seç** onları seçer.
* PDF ve pafta yayımı önce onay ister. PDF, SVG ve PNG çıktısına "EKSİK ÇIKTI" notu basılır.
* 3B görünümde ve 3B dışa aktarmada ayrı uyarı vardır.
* Nesne verisi eksilmez. Çizim kaydedildiğinde bloklar aynen yazılır.

Kötü niyetli blok silindikten sonra çizim yeniden kurulunca (`REGEN`) kalan başvurular tam çizilir.

* Dosya açılmadan önce boyut ve bellek uyarısı [mobil](mobil.md) biriminde zaten vardı.

## CI sertleştirme (O-6)

* İş akışı geneli `contents: read`. Yazma yetkisi yalnız gereken işte: sürüm yayımlama (`contents: write`,
  provenance için `id-token` + `attestations`), Pages yayımlama (`pages`, `id-token`). Pages derleme işinde yalnız
  `pages: read` vardır (`configure-pages` site bilgisini okur).
* Bütün üçüncü taraf action'lar 40 haneli commit SHA'sıyla sabitlendi (yanında sürüm yorumu). Dependabot haftalık
  güncelleme PR'ı açar.
* `npm ci --ignore-scripts`: bağımlılıkların kurulum betikleri çalışmaz. Electron ikilisini electron-builder indirir.
* `ezdxf` sürümü sabit (`==1.4.5`).
* `npm audit --omit=dev --audit-level=high`: dağıtılan bağımlılıklardaki yüksek ve kritik açık CI'ı durdurur.
  Derleme zinciri yalnız raporlanır.

## 2026-12 gözden geçirmesi (r6)

Gerileme sınamaları: `tests/r6-guvenlik.test.js`.

| Bulgu | Çözüm |
|---|---|
| Pano TCC penceresi cihaz etiketini kaçışsız SVG'ye, oradan `innerHTML`'e yazıyordu; aynı SVG dosyaya da kaydediliyordu | `tccSvg` etiketi, rengi ve çevrilen metni kaçışlar |
| SVG dışa aktarma katman / varlık rengini kaçışsız yazıyordu (`.vcad` rengi serbest metindir); tarayıcıda açılan SVG betik çalıştırabilirdi | `exportSvg` rengi kaçışlar, genişlik çarpanını sayıya çevirir |
| CSV formül enjeksiyonu: çizimdeki `=HYPERLINK(…)` ya da `=cmd\|…` metni Excel'de formül olarak açılıyordu | `src/csvsafe.js`: bütün CSV yazıcıları ve tablo panosu (TSV) riskli metnin başına `'` koyar |
| `.vcad` içindeki base64 + deflate alanlar (katı ağı, fotometri, armatür, hesap alanı, senaryo) zip sınırından geçmiyordu | `src/inflatesafe.js`: ağ 512 MB, alan 256 MB, fotometri 64 MB, armatür 32 MB |
| Aynı `mesh/`, `brep/` ya da `media/` girdisine (farklı MIME ile de) çok sayıda başvuru belleği çoğaltıyordu | Girdi bir kez çözülür, dizgi paylaşılır |
| Sürüm geçmişi, şifreli bulut zarfı ve elle seçilen OCCT paketinde gzip sınırsız açılıyordu | `src/streamlimit.js`: 1 GB (OCCT 256 MB); sınırda akış bırakılır |
| UGR / parıltı CSV'sinin başlığına fotometri dosyasındaki armatür adı kaçışsız yazılıyordu | Başlık hücresi korunur ve tırnaklanır |
| Chromium yazım denetimi sözlüğü Google CDN'inden rızasız indirebiliyordu | Pencerelerde ve oturumda yazım denetimi kapalı |
| CSP'de `form-action` yoktu; form gönderimi `default-src` kapsamında değildir | `form-action 'self'` (meta ve Electron başlığı) |
| WebRTC, CSP'den ve `webRequest` süzgecinden geçmez | `disable_non_proxied_udp`; TCP üzerinden bağlantıyı tümüyle kapatmaz (uygulama WebRTC kullanmaz, eklentide sınıf kapalıdır) |
| Harmonik ağ (HARMONIKAG) CSV'si bara / dal adını kaçışsız yazıyordu: `;` içeren ad sütunları kaydırıyor, `=…` formül oluyordu | Hücreler korunur ve tırnaklanır |
| Metindeki denetim karakteri dışa aktarılan SVG'yi geçersiz XML yapıyordu (dosya hiç açılmıyordu) | `exportSvg` ve ajan görünümü bu karakterleri boşluğa çevirir |
| `app://baska/…` de uygulama dosyası döndürüyordu | Yalnız `app://local`; HTML ve WASM yanıtında `nosniff` |

**CSV kuralı.** Yalnız `= + - @` ile başlayan VE işlev çağrısı `AD(`, DDE `|` ya da dış dosya / sayfa başvurusu (`!`, LibreOffice `'dosya'#`, `://`) içeren metin
değişir. `-5,2`, `+24V`, `-Q1`, `=A1+B2-K1` aynen kalır. Excel böyle bir etiketi yine formül sanıp `#AD?` gösterebilir;
etiket listeleri için XLSX çıktısını kullanın (metin hücresi yazar). VoltCAD'in fiyat, katalog, tablo ve pano okuyucuları
`'` önekini geri alır; özgün metin zaten `'=AD(…` ise ona da `'` eklenir, böylece gidiş dönüş kayıpsızdır.
`-` / `+` ile başlayıp `ad (` içeren açıklama (ör. `-M1 Pompa (yedek)`) da kural kapsamındadır: `'` dosyada görünür.
**Değişim dosyaları.** ATTOUT metni ve SCADA etiket CSV'si AutoCAD'e / SCADA'ya verilir; o programlar `'` önekini silmez, çizime yazar.
Bu ikisinde dar kural (`csvSafeData`) geçerlidir: `=A1-M1 Pompa (yedek)` aynen yazılır; `AD(…` (parantez ada bitişik), `AD ("…"`,
DDE ve dış başvuru yine korunur. Dışarı istek yapan işlevler (`WEBSERVICE`, `HYPERLINK`, `IMAGE`, `IMPORT…` ve bilinen yerel
adları, ör. `WEBHİZMETİ`, `KÖPRÜ`) araya boşluk konsa da korunur. Bilinen sınır: bu iki dosyada listede olmayan bir işlevin
`=AD (B1)` (boşluklu, tırnaksız) biçimi korunmaz.

Doğrulanmadı: Electron ayarları (yazım denetimi, WebRTC, CSP başlığı) yalnız sahte nesnelerle ve kaynak denetimiyle
sınandı; paketli uygulamada ağ trafiği ölçülmedi. Koruma öneki Excel ve LibreOffice'te elle denenmedi.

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
