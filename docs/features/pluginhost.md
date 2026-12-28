# Çalışma anında eklenti yükleme, manifest ve SECURELOAD

Dalga 2 maddesi: "Çalışma anında eklenti yükleme + manifest + SECURELOAD (izinler, imza, güvenilir klasör)"
(bkz. `docs/arastirma/2026-11-28-ozellik-bosluk-analizi-ve-acik-kaynak-arastirmasi.md`, Dalga 2 tablosu).

Şimdiye kadar eklentiler (`src/ext/*.js`) derleme anında gömülüyordu. Bu birimle üçüncü taraf eklentiler **çalışma anında**
yüklenir; ayrı bir iş parçacığında (Web Worker), ağ ve depolama erişimi kapalı olarak çalışır ve uygulamayla yalnız
sürümlü bir ileti protokolüyle konuşur. Ne yapabilecekleri manifestte istedikleri ve kullanıcının onayladığı izinlerle sınırlıdır.

| Dosya | Görev |
|---|---|
| `src/plugin-host.js` | Saf mantık (DOM yok): manifest doğrulama, paket okuma, SHA-256, imza doğrulama, güven kararı, TRUSTEDPATHS, protokol kanalı, korumalı alan önyükleyicisi |
| `src/ext/pluginhost.js` | Arayüz ve çalışma zamanı: Worker başlatma, izin onayı, eklenti yöneticisi, "Eklentiler" sekmesi, LISP güveni |
| `electron/plugins.cjs` | Masaüstü eklenti klasörü (`userData/plugins`) okuma / kurma / kaldırma, Node crypto ile Ed25519 doğrulama |
| `electron/main.cjs`, `electron/preload.cjs` | Dar IPC: `plugins-list`, `plugins-install`, `plugins-remove`, `plugins-verify`, `plugins-reveal` |
| `src/ext-api.js` (`d2x/pluginhost` bloğu) | `registerLispAutoloadGuard`, `lispAutoloadAllowed` |
| `src/main.js` | Tek satır: açılışta otomatik yüklenen LISP dosyası koruyucudan geçer |
| `tools/eklenti-imzala.mjs` | Anahtar üretme, imzalama, doğrulama (geliştirici aracı) |
| `samples/plugins/ornek-sayac/` | ÖRNEK (kurgusal) eklenti: nesneleri türe göre sayar |

## Komutlar

| Komut (Türkçe kısa adlar) | İşlev |
|---|---|
| `PLUGINS` (`EKLENTILER`, `EKLENTIYONET`) | Eklenti yöneticisi: liste, durum, izinler, imza; etkin / devre dışı, başlat (▶), durdur (■), izinleri yeniden sor, günlük (≡), kaldır (×); "Eklenti kur…", "Klasörü aç" (masaüstü), "Güvenlik…" |
| `PLUGINLOAD` (`EKLENTIYUKLE`) | `.vcplugin` / `.zip` / `.js` paketi seçip kurar |
| `SECURELOAD` (`GUVENLIYUKLE`) | Komut satırında `0/1/2`; düşürmek onay ister |
| `TRUSTEDPATHS` (`GUVENILIRYOLLAR`) | Güvenlik iletişim kutusu: SECURELOAD + güvenilir klasörler |
| `TRUSTEDKEYS` (`GUVENILIRANAHTARLAR`) | Güvenilir yayımcı anahtarları (Ed25519 genel anahtarı, base64) |
| `LISPTRUST` (`LISPGUVEN`) | Güvenilen LISP ve betik dosya özetleri: otomatik yükleme, elle açılan `.lsp` / `.scr` (listele, unut) |

**Araçlar** menüsünde "Eklenti yöneticisi…", sağ panelde "Eklentiler" sekmesi (eklentilerin panelleri) vardır.
`APPLOAD` eskisi gibi LISP sekmesini açar (değişmedi).

## Paket biçimi

Eklenti bir klasör, `.zip`, `.vcplugin` ya da tek `.js` dosyası olarak gelir. Paketin içindeki tanım dosyası (manifest) adını, sürümünü,
istediği izinleri, bağlanacağı adresleri ve komutlarını bildirir; hatalı ya da eksik tanımlı paket kurulmaz.
- Sınırlar: paket 8 MB, kod 4 MB, tanım 64 KB; arşiv açıldığında 16 MB'ı aşarsa reddedilir. En çok 32 komut, komut başına 4 kısa ad.
- Ağ izni için en az bir HTTPS adresi bildirilmelidir.

<!-- geliştirici -->
* **Klasör / zip / .vcplugin:** kökte (ya da tek bir üst klasörde) `manifest.json` ve manifestteki `main` dosyası
  (varsayılan `main.js`). İmza isteğe bağlı olarak `signature.json` dosyasında ya da manifestin `signature` alanında.
* **Tek .js:** dosya `/* voltcad-plugin { …manifest JSON… } */` yorum bloğuyla başlar; kod bloğun ardından gelir.
* Sınırlar: paket 8 MB, kod 4 MB, manifest 64 KB; arşiv açıldığında 16 MB'ı aşarsa reddedilir.
* Eklenti kodu klasik betiktir (ES `import` yok); `async function (voltcad) { … }` gövdesinde katı kipte çalışır,
  üst düzeyde `await` kullanılabilir.

### Manifest

```json
{
  "id": "tr.ornek.sayac",          // ters alan adı: küçük harf, rakam, tire; 2–7 parça, en çok 64 karakter
  "name": "Örnek nesne sayacı",    // 1–64 karakter, denetim / yön karakteri yok
  "version": "1.0.0",              // anlamsal sürüm (Semantic Versioning 2.0.0 §2: MAJOR.MINOR.PATCH, isteğe bağlı -ön-sürüm)
  "apiVersion": 1,                 // uygulamanın desteklediği API sürümü (şimdilik yalnız 1 = getApi() v1)
  "description": "…", "author": "…", "license": "…", "homepage": "https://…",
  "main": "main.js",               // klasörsüz .js adı
  "permissions": ["read-drawing", "commands", "ui-panels"],
  "network": ["https://api.ornek.com"],                 // yalnız "network" izniyle; https kökeni, yol / joker yok
  "commands": [{ "name": "ORNEKSAYAC", "aliases": ["OSAY"], "description": "…" }],
  "panels": [{ "id": "sayac", "title": "Nesne sayacı" }],
  "signature": { "alg": "ed25519", "publicKey": "<base64, 32 bayt>", "value": "<base64, 64 bayt>" }
}
```

Doğrulama kuralları (`validateManifest`): bilinmeyen izin → hata; `network` izni varsa en az bir HTTPS kökeni zorunlu, izin
yoksa köken bildirilemez; komut bildirmek `commands` izni, panel bildirmek `ui-panels` izni ister; komut adları
`^[A-Z][A-Z0-9_]{1,31}$`, en çok 32 komut × 4 kısa ad, tekrarsız. Bilinmeyen alanlar uyarıyla yok sayılır.
<!-- /geliştirici -->

## İzinler ve API

Varsayılan olarak eklentinin hiçbir izni ve ağ erişimi yoktur; ne isterse kurulumda size sorulur.
- Eklenti yerleşik bir komutu, başka eklentinin komutunu ya da kısa adınızı değiştiremez.
- SECURELOAD ve TRUSTEDPATHS'i hiçbir eklenti ya da LISP değiştiremez.
- Eklenti paneli yalnız başlık, metin, düğme, giriş alanı, onay kutusu, liste ve tablo gösterebilir (panel başına 200 öğe, tabloda 20 sütun ×
  2000 satır).

<!-- geliştirici -->
Varsayılan: **hiçbir izin yok**; ağ yok. Eklenti `voltcad` nesnesini kullanır; her çağrı bir Promise döner.

| İzin | Risk | `voltcad` yöntemleri | Uygulama tarafı |
|---|---|---|---|
| (izinsiz) | — | `info()`, `log(...)`, `ui.toast(msg, hata?)` | hız sınırlı (bildirim: 10 / 10 sn) |
| `read-drawing` | orta | `query(filtre)`, `entget(uid)`, `getvar(ad)`, `onChange(cb)` | `getApi()` v1 (`docs/features/journal.md`) |
| `modify-drawing` | yüksek | `applyOps(ops, {dryRun, label})`, `entmod(uid, yama)`, `setvar(ad, değer)` | her çağrı tek geri alma adımı; komut etiketi `EKLENTI:<id>`; 30 değişiklik / 10 sn, çağrı başına ≤ 20 000 işlem |
| `commands` | düşük | `registerCommand(ad, işlev)`, `unregisterCommand(ad)` | yalnız manifestteki adlar; yerleşik / başka komutu, kullanıcı kısa adını örtemez |
| `ui-panels` | düşük | `ui.panel(tanım, olayİşlevi)`, `ui.closePanel(id)` | "Eklentiler" sekmesinde bildirimsel panel (aşağıda) |
| `files` | orta | `files.open({accept, binary})`, `files.save(ad, veri, mime)`, `storage.get/set/remove/keys` | her dosya işleminde kullanıcıya sorulur ve dosyayı kullanıcı seçer; özel depo 1 MB / 256 anahtar (IndexedDB) |
| `network` | yüksek | `net.fetch(url, {method, headers, body})` | yalnız manifestteki HTTPS kökenleri; çerez gönderilmez (`credentials: 'omit'`), yönlendirme izlenmez (`redirect: 'error'`), izinli başlıklar: accept, content-type, authorization, x-api-key; gövde ≤ 1 MB, yanıt ≤ 5 MB |

* İzin onayında kullanıcı istenen izinlerin bir kısmını kapatabilir; kapatılan izinle yapılan çağrı `EPERM` ile reddedilir
  (eklenti `voltcad.has('files')` ile denetleyebilir).
* `SECURELOAD` ve `TRUSTEDPATHS` eklenti API'siyle (ve `SETVAR` / LISP `setvar` ile) değiştirilemez.
* `files.save` yalnız `.txt .csv .tsv .json .xml .dxf .svg .md .lsp .scr .log` uzantılarına izin verir.

### Panel tanımı (bildirimsel arayüz)

Eklenti HTML gönderemez; yalnız şu öğeler, **metin olarak** (`textContent`) çizilir: `heading`, `text`, `separator`,
`button`, `input`, `number`, `checkbox`, `select` (`options`), `table` (`columns`, `rows`; ≤ 20 sütun × 2000 satır).
Panel başına ≤ 200 öğe. Düğme tıklaması ve alan değişikliği eklentiye `{panel, id, type: 'click'|'change', value, values}`
olayı olarak gelir.

### İleti protokolü (sürüm 1)

Tüm iletiler düz JSON nesnesidir ve `vc: 1` taşır (`src/plugin-host.js` → `createHostChannel`, `sandboxWorkerSource`):

* eklenti → uygulama: `{t:'call', id, method, args}` · `{t:'ready'}` (üst düzey kod bitti) · `{t:'error', message}`
* uygulama → eklenti: `{t:'result', id, ok, value | error:{code, message}}` · `{t:'event', event:'change'|'command'|'ui', data}`
* Hata kodları: `EPERM` (izin yok / bildirilmemiş komut), `ENOSYS` (bilinmeyen yöntem), `EINVAL` (hatalı ileti / argüman),
  `EBUSY` (hız sınırı), `EFAIL` (işlem hatası).
* Gelen çağrı argümanları işleyiciye ulaşmadan boyut ve derinlikle sınırlanır (`inboundOverBudget`): yaklaşık 8 MB
  (`files.save` için 48 MB — 32 MB dosyanın base64 hâli) ve en çok 32 iç içe düzey; aşan çağrı `EINVAL` alır. Worker'dan
  gelen iletinin tarayıcıdaki yapısal kopyası (structured clone) bu denetimden önce yapılır; o maliyet ancak "Durdur" ile
  Worker sonlandırılarak kesilir.
* Yanıtlar JSON gidiş-dönüşüyle düz veriye çevrilir: uygulama nesnelerine başvuru sızmaz. `change` olayı yalnız
  `read-drawing` izinli ve `onChange` ile abone olmuş eklentiye gider.
<!-- /geliştirici -->

## Korumalı alan

Eklenti kodu uygulamadan yalıtılmış çalışır; çizime ve ekrana yalnız verdiğiniz izinlerle ulaşır.
**Sınırlar:** üçüncü taraf kod yalıtıma rağmen *tamamen* güvenli sayılamaz. İşlemci ve belleği çok kullanabilir (yöneticideki "Durdur" keser)
ya da çizimi okuma ve ağ izinleri birlikteyse okuduğunu bildirdiği adrese gönderebilir. İzin onayındaki riskleri okuyun, tanımadığınız
yayımcının eklentisini kurmayın.

<!-- geliştirici -->
Eklenti, `Blob` URL'den oluşturulan klasik bir **Web Worker**'da çalışır (ana iş parçacığını kilitlemez; DOM'a, çizime, çerezlere
ve uygulamanın `localStorage`'ına erişemez). Önyükleyici eklenti kodundan önce şu genel adları, prototip zincirindeki
karşılıklarıyla birlikte yazılamaz / silinemez biçimde `undefined` yapar: `fetch`, `XMLHttpRequest`, `WebSocket`,
`WebSocketStream`, `EventSource`, `WebTransport`, `importScripts`, `Worker`, `SharedWorker`, `BroadcastChannel`, `indexedDB`,
`caches`, `cookieStore`, `RTCPeerConnection`, `Notification`, dosya sistemi API'leri…; `navigator` küçük bir kopyayla
değiştirilir (`navigator.storage` / OPFS yok). Worker, sayfanın İçerik Güvenliği Politikasını (CSP Level 3, `worker-src`
ve `script-src` yönergeleri) devralır: `eval` / `new Function` ve başka kökenden `import()` engellenir. Bu davranış gerçek
tarayıcıda (Chromium) doğrulandı.

**Sınırlar (bilerek):** Tarayıcıda çalışan üçüncü taraf kod, yalıtıma rağmen *tamamen* güvenli sayılamaz (araştırma
belgesi bölüm 5 "Dürüst Sınırlar" ile aynı değerlendirme). Örneğin eklenti aynı kökenden (`'self'`) modül içe aktarabilir (yalnız kendi Worker'ında,
uygulama nesneleri olmadan çalışır), CPU / bellek tüketebilir (yönetici "Durdur" düğmesi Worker'ı sonlandırır) ya da
`read-drawing` izniyle okuduğunu `network` izni varsa bildirdiği kökene gönderebilir. Bu yüzden izin onayında riskler
gösterilir ve imza / güvenilir konum mekanizması vardır.

### Ek güvenlik önlemleri

Nabız bekçisi (yanıt vermeyen eklenti uyarıyla durdurulur), eklenti ağ günlüğü (`PLUGINNETLOG`), eklenti başına ağ
ilkesi (sor / kapalı), `modify-drawing` için "her seferinde sor", yanıt bekleyen çağrı sınırı ve manifest v2
(`manifestVersion: 2`: izin gerekçeleri, köken amaçları, KVKK md. 10 aydınlatma bilgisi) eklendi. `apiVersion` 1
değişmedi; v1 manifestler aynen geçerlidir. Ayrıntı: `docs/features/plugin-sandbox-hardening.md`.
<!-- /geliştirici -->

## SECURELOAD, TRUSTEDPATHS ve imza

### SECURELOAD (0 / 1 / 2)

AutoCAD'deki anlamıyla (kendi sözlerimizle):

| Değer | Davranış |
|---|---|
| 0 | Konum denetimi yok, uyarı yok. **İzin onayı yine de ilk yüklemede sorulur.** Otomatik LISP sorusuz yüklenir. |
| 1 (varsayılan) | Güvenilir konumdan ya da güvenilir anahtarla imzalı eklenti uyarısız (ilk yüklemede yalnız izin onayı); diğerlerinde onay diyaloğunda uyarı. |
| 2 | Yalnız güvenilir konumdan ya da güvenilir anahtarla imzalı eklenti yüklenir; diğerleri engellenir. Güvenilmeyen otomatik LISP yüklenmez. |

Karar işlevi `decideLoad` (sıra önemlidir):

1. Kullanıcı devre dışı bıraktıysa → atla.
2. İmza var ama **geçersizse** → her düzeyde engelle (paket imzadan sonra değiştirilmiş).
3. `güvenilirKöken = TRUSTEDPATHS içinde || imza güvenilir anahtarla geçerli`. SECURELOAD = 2 ve köken güvenilir değil → engelle.
4. Aynı paket özeti için verilmiş onay varsa → sormadan, onaylı izinlerle yükle.
5. Aksi hâlde → izin onayı sor (SECURELOAD ≥ 1 ve köken güvenilir değilse uyarıyla). Paket değiştiyse (güncelleme,
   elle düzenleme) "eklenti onaydan sonra değişti" gerekçesiyle yeniden sorulur.

SECURELOAD'u düşürmek onay ister; ayar değişince çalışan eklentiler yeniden değerlendirilir (2'ye çıkınca güvenilmeyenler durur).

### TRUSTEDPATHS

Noktalı virgülle ayrılmış tam klasör yolları. Sonunda `\...` (ya da `/...`) olan girdi alt klasörleri de kapsar, olmayan yalnız o klasörü.
Göreli yol ve bir sürücünün tamamı (`C:\...`) kabul edilmez. Tarayıcıda klasör olmadığından güvenilir konum yoktur: güven yalnız imza ya da
onayla verilir.

<!-- geliştirici -->
`;` ile ayrılmış mutlak klasörler. Sonda `\...` (ya da `/...`) olan girdi alt klasörleri de kapsar; olmayan yalnız o klasörü.
Yollar sözcüksel olarak normalleştirilir (`.` / `..` çözülür, Windows'ta büyük / küçük harf duyarsız), böylece
`C:\Guvenli\..\Kotu` ya da önek çakışması (`C:\GuvenliDegil`) güvenilir sayılmaz. Göreli yollar ve bir sürücünün tamamı
(`C:\...`) reddedilir. Masaüstünde eklenti klasörü `userData/plugins` varsayılan olarak **güvenilir değildir**; isteyen
"Eklenti klasörünü ekle" düğmesiyle ekler. Tarayıcıda eklentiler klasörden değil IndexedDB'den yüklendiği için güvenilir
konum yoktur; güven yalnız imza ya da onayla verilir.
<!-- /geliştirici -->

### Ed25519 imzası

İmza, paketin yayımcıdan çıktığı gibi geldiğini gösterir; imzadan sonra değişen paket hiçbir güvenlik düzeyinde yüklenmez.
- Güvendiğiniz yayımcı anahtarlarını TRUSTEDKEYS ile ya da izin onayındaki kutuyla eklersiniz. Güvenilir anahtar izin onayının yerini tutmaz.
- İmza bu ortamda doğrulanamıyorsa eklenti imzasız sayılır; SECURELOAD = 2'de engellenir.
- Anahtarı listeden çıkarınca, SECURELOAD = 2 ise o anahtara dayanan eklenti hemen durdurulur.

<!-- geliştirici -->
* İmzalanan ileti (UTF-8):
  `"VOLTCAD-PLUGIN-v1\n" + kanonikJSON(manifest − signature) + "\n" + hex(SHA-256(kod))`
  Kanonik JSON: anahtarlar sıralı, boşluksuz (RFC 8259 JSON sözdizimi). SHA-256: FIPS 180-4 §6.2 (saf JS, WebCrypto
  olmayan güvensiz bağlamda da çalışır; Node `crypto` ile karşılaştırmalı test edildi).
  Kodun başındaki UTF-8 BOM (U+FEFF) özetten **önce atılır**: zip / .vcplugin okuması BOM'u atarken klasörden okuma
  (imzalama aracı, masaüstü `userData/plugins`) korur; iki yol aynı iletiyi üretir (Not Defteri'nin "BOM'lu UTF-8" kaydı imzayı bozmaz).
* İmza algoritması: Ed25519 (RFC 8032 §5.1; ham 32 baytlık genel anahtar, 64 baytlık imza).
  Doğrulama sırası: tarayıcıda WebCrypto `Ed25519`; desteklenmezse masaüstünde `plugins-verify` IPC'si (Node `crypto.verify`).
  Hiçbiri yoksa durum "doğrulanamadı" olur ve eklenti imzasız sayılır (SECURELOAD = 2'de engellenir).
* Paket özeti (onay kaydı) = `SHA-256(imzalanan ileti)`: manifest ya da kod değişince değişir, imza alanından bağımsızdır.
* Anahtar parmak izi: `SHA-256(ham anahtar)`'ın ilk 8 baytı, `ab12:cd34:…` biçiminde.
* Güvenilir anahtar listesi kullanıcıya aittir (`TRUSTEDKEYS`); izin onayında "bu yayımcı anahtarını güvenilir listeye ekle"
  seçeneği de vardır. Güvenilir anahtar, izin onayının yerini **tutmaz**; yalnız köken güveni verir.
* Anahtar listeden çıkarılınca (ya da eklendiğinde) çalışan eklentilerin imza durumu yeniden hesaplanır ve güven kararı
  hemen yeniden verilir: SECURELOAD = 2'de artık güvenilmeyen eklenti yeniden başlatma beklemeden durdurulur.

İmzalama aracı:

```
node tools/eklenti-imzala.mjs anahtar yayinci          # yayinci.key.pem (gizli) + genel anahtar ve parmak izi
node tools/eklenti-imzala.mjs imzala <klasör|.js> yayinci.key.pem
node tools/eklenti-imzala.mjs dogrula <klasör|.js>
```

Klasör paketinde araç önce manifesti doğrular, kodu ancak sonra okur; `manifest.json`, kod dosyası ve `signature.json`
klasörün içinde, sembolik bağ olmayan düz dosya olmalıdır. `signature.json` pakette özel olarak oluşturulan geçici dosyaya
yazılıp yeniden adlandırılır; böylece yerinde bir bağ (sembolik / sabit) varsa gösterdiği dosya ezilmez.
<!-- /geliştirici -->

## Otomatik yüklenen LISP için güven

"Açılışta otomatik yükle" işaretli LISP dosyaları, elle açılan LISP ve `.scr` betikleri güvenlik denetiminden geçer. Güven dosyanın
içeriğine verilir: dosya değişirse yeniden sorulur.
- SECURELOAD = 0: sorulmadan yüklenir. SECURELOAD = 1: "Yükleme / Bir kez yükle / Her zaman yükle" sorulur. SECURELOAD = 2: güvenilen listede
  değilse yüklenmez.
- Güvenilen dosyalar LISPTRUST ile listelenir ve unutturulur. Kütüphaneye yeni eklenen dosya otomatik yüklemeye kendiliğinden girmez.

<!-- geliştirici -->
LISP sekmesindeki kütüphanede "Açılışta otomatik yükle" işaretli dosyalar (acad.lsp benzeri) artık açılışta
güvenlik denetiminden geçer. Güven **dosya içeriğinin SHA-256 özetine** verilir (`decideLispAutoload`):
SECURELOAD = 0 → yüklenir; özet güvenilir listedeyse → yüklenir; SECURELOAD = 2 → yüklenmez; SECURELOAD = 1 → "Yükleme /
Bir kez yükle / Her zaman yükle" sorulur. Dosya değişirse yeniden sorulur. Koruyucu hata verirse dosya yüklenmez.
Ü0 (Y-3) ile elle açılan LISP (APPLOAD, LISP sekmesi, dosya açma) ve `.scr` betikleri de aynı kurala ve aynı güvenilir listeye
bağlandı; yeni kütüphane kaydı otomatik yüklemeye eklenmez, betikten kayıt onay ister. Ayrıntı: `docs/features/security.md`.
<!-- /geliştirici -->

## Saklama yerleri

Masaüstünde paketler `%APPDATA%\VoltCAD Viewer\plugins` klasöründe, tarayıcıda bu cihazın tarayıcı deposunda tutulur. Güvenlik ayarları
çizime yazılmaz: açılan bir çizim güvenlik düzeyini düşüremez. Masaüstünde kurulum ve kaldırma ayrıca onaylanır; yarıda kalan kurulum iz
bırakmaz.
Aynı eklenti birden çok klasörde varsa PLUGINLOAD'ın kurduğu yüklenir; ötekiler yöneticide "⚠ Aynı kimlikli yüklenmeyen kopya" olarak gösterilir.

<!-- geliştirici -->
| Veri | Yer |
|---|---|
| Masaüstü paketleri | `%APPDATA%\VoltCAD Viewer\plugins\<eklenti-kimliği>\` (manifest.json, main.js, isteğe bağlı signature.json) |
| Tarayıcı paketleri | IndexedDB `voltcad-plugins` → `pkg` |
| Eklenti özel deposu | IndexedDB `voltcad-plugins` → `data` (eklenti kimliği başına) |
| Etkinlik, onay (özet + izinler) | `localStorage['voltcad.plugins']` |
| SECURELOAD, TRUSTEDPATHS | `localStorage['voltcad.secureload']` |
| Güvenilir anahtarlar / LISP özetleri | `localStorage['voltcad.plugins.keys']`, `localStorage['voltcad.lisptrust']` |

Bu ayarlar **çizime (.vcad / DXF) yazılmaz**: AutoCAD'de de bu değişkenler kullanıcı profilinde tutulur ve bir çizimin güvenlik
düzeyini düşürebilmesi istenmez. Bu yüzden `registerNativeHook` / DXF kalıcılığı bu birimde bilerek kullanılmadı.

Masaüstü güvenlik modeli (mevcut `electron/main.cjs` deseniyle aynı): oluşturucu süreç eklenti klasörünü yalnız okuyabilir;
kurulum ve kaldırma ana süreçte **yerel bir onay penceresiyle** yapılır, hedef klasör yolu oluşturucudan alınmaz, eklenti
kimliğinden / listelenen klasör adından türetilir (`..`, ayırıcı, sembolik bağ izlenmez); kurulum geçici klasöre yazılıp yeniden
adlandırılır (yarım kurulum kalmaz).

Aynı manifest kimliği birden çok klasörde bulunursa (ör. örnek eklenti elle `plugins\ornek-sayac` olarak kopyalanıp sonra
PLUGINLOAD ile güncellendiyse) **kimlikle aynı adlı klasör** (PLUGINLOAD'ın kurduğu yer) yüklenir; yoksa listeleme sırasındaki ilki.
Yüklenmeyen kopyalar eklenti yöneticisinde "⚠ Aynı kimlikli yüklenmeyen kopya" olarak gösterilir, kurulumdan sonra da uyarı verilir.
<!-- /geliştirici -->

## Varsayımlar ve sınırlar

* API sürümü 1 = `getApi()` v1 alt kümesi; seçim (selection) ve etkileşimli nokta isteme (getpoint) henüz yok.
* Programda eklenti mağazası, otomatik güncelleme ve iptal (revocation) listesi yok. Katalog biçimi ve imza zinciri hazırdır
  ([eklenti-magazasi](eklenti-magazasi.md)), ama eklenti yükleyicisine henüz bağlı değildir.
* Komutlar yalnız komut satırından çalışır (LISP `(command …)` içinden çağrılamaz).
* Paneller yalnız bildirimsel öğelerle; tuval üstü çizim (overlay) yok.
* Bir eklenti çok sık değişiklik bildirimi alırsa kendi `onChange` işleyicisinde sınırlama yapmalıdır; değişiklik çağrıları
  hız sınırına takılınca `EBUSY` alır.

## Testler

`tests/pluginhost.test.js` (manifest, paket, SHA-256, TRUSTEDPATHS, SECURELOAD kararı, LISP kararı, ağ / panel / depo denetimi),
`tests/pluginhost-sig.test.js` (Ed25519: WebCrypto + Node, kurcalama, anahtar listesi, imzalama aracı),
`tests/pluginhost-fix.test.js` (anahtar çıkarılınca yeniden değerlendirme, BOM'lu kod imzası, aynı kimlikli klasör seçimi),
`tests/pluginhost-protocol.test.js` (izin kapısı, hata kodları, hız sınırı, olay süzme; `vm` içinde sahte Worker ile
önyükleyici ve uçtan uca çağrılar), `tests/pluginhost-electron.test.js` (klasör, kurulum / kaldırma, IPC onayı),
`tests/pluginhost-ext.test.js` (komut / sistem değişkeni kaydı, SETVAR koruması, LISP koruyucusu, örnek eklenti).
