# VoltCAD Dalga 4 planı

Tarih: 2026-12-13 · Dal: `main` (Dalga 1–3 birleştirilmiş hâli) · Lisans: GPL-3.0-or-later

Bu belge, kullanıcının istediği Dalga 4 kapsamını tek planda topluyor. İstenen yedi tema şunlar: gerçek zamanlı ortak çalışma, yapay zekâ ajanı, eklenti mağazası, bulutta render, tam B-rep, yol aydınlatması ve mobil. Bunlara ek olarak **gün ışığı** da plana alındı. Gün ışığı kullanıcının listesinde yoktur. D3P §1.2'de "Dalga 4+'ya taşınanlar" arasında yer aldığı için buraya devralındı. Bu yüzden efor kısılırken ilk kesilecek tema odur (§7). Plan önceki araştırma belgelerine, `src/` taramasına ve 2026-12-13 tarihli kütüphane/standart doğrulamasına dayanır.

| Kısaltma | Belge | İlgili bölüm |
|---|---|---|
| **GEN** | `2026-11-28-ozellik-bosluk-analizi-ve-acik-kaynak-arastirmasi.md` | §4 "Dalga 4", §4 "Dalga 5", §5 Dürüst Sınırlar, §6 Lisans |
| **D3P** | `2026-12-02-dalga-3-plani.md` | §1.2 "Dalga 4+'ya taşınanlar", §3 kademe kuralı |
| **DR** | `2026-11-30-dialux-relux-entegrasyonu.md` | §3 yol paketi taslağı, §4 gün ışığı satırları, §9 hukuki notlar |
| **README** | `README.md` | "Dalga 2 modülleri" (satır 98), "Dalga 3 modülleri" (satır 172) tabloları |

Dış kaynaklar 2026-12-13'te üç yerden denetlendi: npm kayıt API'si (`registry.npmjs.org/<paket>/latest`), GitHub ve resmî belge sayfaları. Sürüm ve lisans ayrıntıları §5'tedir. Denetlenemeyen her bilgi metinde **doğrulanmalı** diye işaretlidir.

### Gözden geçirme notları (bu sürümde düzeltilenler)

Taslak depo ve web taramasıyla karşılaştırıldı. Aşağıdaki düzeltmeler doğrudan metne işlendi:

1. **Yol hataları.** `main.js` aslında `src/main.js`'tir (glob satır 36, SW kaydı 2046, `launchQueue` 2051). `falsecolor.js` ve `isolux.js` de `src/light/` altındadır. `registerWeatherSource` 520. satırda tanımlıdır, 516 açıklama satırıdır.
2. **Var olmayan fikstür.** `samples/` altında `.vcad` dosyası yok, yalnız DXF, DWG ve IFC var. collab-model kabulü buna göre değiştirildi.
3. **Ön koşul hattı somutlaştırıldı (§0.1).** `/tmp` ya da `pdfinfo` kullanan 8 test dosyası tek tek listelendi. Bugün PR'larda hiç CI çalışmıyor: `windows.yml` yalnız etikette tetikleniyor. Electron 39 desteği bitti: npm'deki güncel sürüm 45.7.0, Electron yalnız son üç ana sürümü destekliyor. `package.json` `build.files` içindeki `"!node_modules/**/*"` kuralı ana süreçte npm paketi (`ws`, `bonjour-service`) kullanmayı engelliyor. macOS için imzalama ve notarization gerekiyor, Yerel Ağ izni için de `NSLocalNetworkUsageDescription` gerekiyor.
4. **Aynı kademede çakışan dosyalar giderildi.**
   - store-web ile store-ui aynı `src/ext/store.js` dosyasını yazıyordu. store-web 4F'ye taşındı.
   - store-catalog-ci mevcut `tests/pluginhost-protocol.test.js` dosyasını değiştiriyordu. Aynı kademedeki plugin-sandbox-hardening de bu test düzenine dayanıyordu. store-catalog-ci artık kendi yardımcısını yazıyor ve mevcut teste dokunmuyor.
5. **Bağımlılık sırası düzeltildi.** "4C sonu radyoziteli DF" sözü tutarsızdı, çünkü dl-ui ile dl-skyrad aynı kademede ve aralarında bağ yok. Motor seçimi 4D'de dl-dc tarafından bağlanıyor ve ara teslim tablosu buna göre düzeltildi. dl-en17037'nin bir arayüz dosyası yoktu, eklendi.
6. **Güncel olmayan ya da yanlış bilgiler düzeltildi.**
   - vite-plugin-pwa 2.0.0 vite 8'i resmî olarak destekliyor. Kendi SW'mizde kalma gerekçesi artık mevcut kodu korumak.
   - planegcs'in npm lisans alanı LGPL-2.0-or-later.
   - @noble/ed25519 yayında, son sürüm 3.3.0.
   - @playwright/test 1.66.0, browser-fs-access 0.39.0.
   - MCP 2026-07-28 güncel kararlı revizyon. Önceki revizyon 2025-11-25, sıradaki hedef 2027-03-30.
   - Blender 5.2 LTS 2026-07-14'te çıktı, desteği 2028-07'ye kadar sürüyor.
7. **KVKK açıkları kapatıldı.**
   - MCP sunucusu fiilen veri çıkışı demektir. Artık egress-gate rızası ve araç çağrısı başına denetim kaydı istiyor.
   - Varlık bilgisi (ad, imleç) ve BCF/yorum yazar adları kişisel veridir. Dışa aktarmada uyarı ve anonimleştirme seçeneği eklendi.
   - Oturum anahtarı URL'nin `#` parçasında taşınır. Bu parça sunucuya gitmez.
   - Denetim kaydının kendisi için saklama süresi ve silme seçeneği eklendi.
   - Bugün var olan iki çıkış envantere eklendi: `src/ext/pluginhost.js:284` eklenti ağ vekili ve `src/main.js:562` `?file=` ile uzaktan çizim yükleme.
8. **Platformlar arası eksikler eklendi.** Blender yol keşfi artık macOS `.app`, Linux snap/flatpak ve Windows kayıt defterini kapsıyor. Windows güvenlik duvarı istemi eklendi. mDNS'in Linux'ta avahi ile çakışması **doğrulanmalı** olarak işaretlendi. OCCT WASM için `asarUnpack` yolu eklendi.
9. **Eksik kalan istekler açıkça yazıldı.** "Tam B-rep" ve "bulutta render" bu dalgada kısmen karşılanıyor (§1.1, §4). Kesme sırası da kullanıcının istediği temaları korur hâle getirildi (§7).

### Önceliklendirme

Önceliklendirme ilkesi GEN §4 ve D3P ile aynı: Türkiye'de çalışan bir elektrik tasarım mühendisine en çok değeri en az riskle veren işler önce gelir. Bu dalga için somut sıra şöyle:

1. **Yol aydınlatması (EN 13201 / TEDAŞ).** Hesap değeri yüksek. Tamamen yerelde çalışır. Ağ ve kişisel veri riski yoktur. Kullanıcı bunu istedi.
2. **Yapay zekâ ajanı ve MCP sunucusu.** Erken başlar. Hazır olan İşlem API v1 (`src/ops.js` dryRun) ve korumalı LISP üzerine kurulur. Her değişiklik önizlemeden geçer, tek geri alma adımıdır ve kullanıcı onayı ister.
3. **B-rep ve ortak çalışma.** Altyapı kademe kademe kurulur. Bu dalgada şunlar gelir: B-rep çekirdeği, STEP alışverişi ve kesin görünüşler; ortak çalışmada aynı makine ve LAN. Özellik ağacı, P2P ve sunucu Dalga 5'e kalır.
4. **Bulutta render en az kapsamla gelir.** Varsayılanı yerel Blender ve dışa aktarma paketidir. "Bulut" yalnız kullanıcının kendi barındırdığı düğüm anlamına gelir, onu da kullanıcı açıkça açar. VoltCAD sunucusu yoktur.
5. **Gün ışığı (DF, EN 17037, LENI FD).** D3P'den devralındı ve tamamen yerelde çalışır. Kullanıcının listesinde olmadığı için efor kısılırken ilk kesilen temadır.

**Gizlilik ilkesi (KVKK), bütün dalga için bağlayıcı:** Çizim verisi ve kişisel veri makineden yalnız açık rızayla çıkar. Bu rıza hedef başına verilir, varsayılanı kapalıdır ve her gönderimde önizleme gösterilir. Bütün çıkışlar tek bir kapıdan geçer (`egress-gate`, 4A). Bu kapıdan geçmeyen ağ çağrısı kod incelemesinde reddedilir. Telemetri ve hata raporu gönderimi yoktur.

### Efor varsayımları

Efor sayıları tek geliştirici + AI ajanları için kaba tahmindir. Her birimin eforuna şunlar dahildir:

- `tests/*.test.js` testi (`node --test`);
- `docs/features/<anahtar>.md` belgesi;
- README'deki yeni "Dalga 4 modülleri" tablosunda bir satır.

Testler `/tmp` ve harici araç (ör. `pdfinfo`) kullanmaz. Geçici dosya için `os.tmpdir()` + `fs.mkdtempSync` kullanılır. Harici araç gerektiren testler araç yoksa `skip` olur. Böylece Windows, macOS ve Ubuntu CI matrisinde çalışırlar.

---

## 0. Zaten yapılmış olduğu için düşülenler

Kod taraması `src/`, `electron/`, `docs/features/*.md` (128 dosya) ve README Dalga 2/3 tablolarını kapsadı. Sonuçta aşağıdaki Dalga 4 adayları ya **çıkarıldı** ya da yeni birimin **taban girdisi** olarak küçültüldü:

| Aday iş (kaynak) | Durum | Kanıt |
|---|---|---|
| Adlandırılmış sürümler, sürüm farkı, yıkıcı olmayan geri yükleme (GEN D4) | Dalga 2'de yapıldı. Üç yönlü birleştirmenin "taban"ı buradan alınır. | `src/versions.js` (`diffToOps`, `diffSets`), `src/histstore.js` |
| KARŞILAŞTIR / DWGCOMPARE (GEN D4'ten öne alındı) | Dalga 2'de yapıldı | `src/compare.js`, `src/revisions.js` |
| İşlem günlüğü / oplog, makro kaydının biçimi | Dalga 2'de yapıldı. Ortak çalışma ve ajan aynı biçimi kullanır. | `src/journal.js`, `src/ext/journal.js` |
| Dosya kilidi / checkout, dış değişiklik algılama | Dalga 2'de yapıldı. "Yumuşak kilit" metinleri için örnek alınır. | `src/checkout.js`, `electron/vclock.cjs`, `src/ext/checkout.js` |
| Kalıcı 128 bit UID (CRDT anahtarı) | Dalga 1'de yapıldı | `src/uid.js` (TRIM/PEDIT UID devri kuralı dahil) |
| İşlem API v1: atomik uygulama, dryRun, ters işlemler | Dalga 2'de yapıldı. Ajan önerileri ve uzak değişiklik uygulama doğrudan bunu kullanır. | `src/ops.js` (`applyOps`, `queryEntities`, `describe`) |
| Eklenti korumalı alanı, manifest izinleri, Ed25519 imza, SECURELOAD | Dalga 2'de yapıldı. Mağazanın güvenlik çekirdeği hazır. Katalog, güncelleme ve iptal yok. | `src/plugin-host.js`, `src/ext/pluginhost.js`, `electron/plugins.cjs` (`plugins-*` IPC'leri), `tools/eklenti-imzala.mjs`, `docs/features/pluginhost.md` |
| Eklenti ağ vekili (izinli kökene `fetch`) | Var. egress-gate envanterine girer. | `src/ext/pluginhost.js:284` |
| glTF/GLB/STL/OBJ/3MF dışa aktarma ("bulut render"ın GLB kısmı) | Yapıldı. Render profili yalnız ek olarak gelir. | `src/export3d.js` (fflate: `three/examples/jsm/libs/fflate.module.js`), `docs/features/export3d.md` |
| Güneş konumu (gün ışığı ve render için) | Dalga 2'de yapıldı | `src/pv/sun.js` (Meeus/PSA, SPA ile ±0,005°) |
| İklim verisi (EPW / PVGIS TMY) ve hava kaynağı kancası | Dalga 3'te yapıldı. Gün ışığı `getWeather()` ile okur. | `src/pv/weather.js`, `registerWeatherSource` (`src/ext-api.js:520`) |
| Perez ε/Δ, Erbs ayrıştırma, ufuk profili | Dalga 3'te yapıldı. Perez tüm-hava gök modelinde yeniden kullanılır. | `src/pv/transpose.js`, `src/pv/decomp.js`, `src/pv/horizon.js` |
| Radyozite Aşama A, oda/pencere modeli, sahneler, LENI, UGR | Dalga 2'de yapıldı. Gök kaynağı `solvePatches(P, Edir)` girişine bağlanır. | `src/light/radiosity.js`, `src/light/room.js` (`windowsOf`), `src/light/energy.js` |
| EN 12464-2 dış alan, GR, CIE 150 ışık kirliliği | Dalga 3'te yapıldı. Yol paketi `grAt` desenini paylaşır, `outdoor.js`'e dokunmaz. | `src/light/outdoor.js`, `src/light/obtrusive.js`, `docs/features/outdoor.md` |
| 3B doğrudan aydınlık düzeyi ölçü türleri (Eh, Ev, Esz, Ehs, E_göz) | Dalga 2/3'te yapıldı. EN 13201-3 aydınlık düzeyi sınıfları bunları kullanır. | `src/light/illum.js` |
| Yanlış renk ve eş-aydınlık eğrileri | Var | `src/light/falsecolor.js`, `src/light/isolux.js` |
| Ortak BVH | Dalga 3'te yapıldı | `src/geom/bvh.js`, `bvhworker.js`, `bvhservice.js` |
| Manifold katı çekirdeği (VSOLID), ağ HLR, kesit, FLATSHOT | Dalga 3'te yapıldı. B-rep bunun yanına isteğe bağlı kesin katman olarak eklenir. | `src/kernel3d/*`, `src/hlr.js`, `src/section3d.js` |
| IFC içe/dışa aktarma, Part 21 okuyucu/yazıcı | Dalga 3'te yapıldı. STEP için sözdizimi bilgisi hazır. | `src/ifc/step.js`, `src/ifc/stepwrite.js`, `src/ifc/collect.js` |
| ACIS SAT okuma → ağ | Dalga 3'te yapıldı. B-rep'e çevrilmez (§4). | `src/acis/*`, `src/ext/acis3d.js` |
| PWA kabuğu, service worker, `launchQueue` | Var. SW Electron'da zaten kaydedilmiyor (`!desktop`). Mobil birimleri bunu katmanlı önbellek ve güncelleme bildirimiyle güçlendirir. | `public/manifest.webmanifest`, `vite.config.js` `serviceWorker()`, `src/main.js:2046`, `src/main.js:2051` |
| İki parmakla yakınlaştırma/kaydırma, dokunmatik araç deseni, dar ekran çekmecesi | Kısmen var. Uzun bas, çift dokunma, büyüteç ve kalem yok. | `src/editor.js:120–240`, `src/style.css:142–178` |
| Kısıt çözücü (planegcs) | Dalga 2'de yapıldı | `src/gcs-adapter.js`, `src/constraints.js` |

Not: `src/ext/*.js` modülleri `src/main.js:36` içinde `import.meta.glob('./ext/*.js', { eager: true })` ile otomatik yüklenir. Yeni komutlar bu yüzden `src/main.js`'e dokunmadan eklenir.

### 0.1 Ön koşul hattı (P0): kullanıcı isteğinin 1. maddesi

Kullanıcı isteğinin 1. maddesi bu dalgadan önce, ayrı bir hat olarak yürütülür: macOS/Linux paketleri, Windows/macOS/Ubuntu CI matrisi, testlerden `/tmp` ve `pdfinfo` bağımlılığının kaldırılması. Dalga 4 eforuna (474 g) dahil değildir. **P0 birleşmeden 4A açılmaz.** Bunun iki nedeni var. egress-gate `electron/main.cjs`'e dokunduğu için Electron yükseltmesiyle çakışır. Bütün kabul ölçütleri de üç işletim sisteminde yeşil CI varsayar.

| Anahtar | İş | Dosyalar | Efor | Not |
|---|---|---|---|---|
| p0-tests-portable | `/tmp` ve `pdfinfo` bağımlılığını kaldırma | `tests/dimdxf.test.js`, `tests/dxf2004.test.js`, `tests/electrical.test.js`, `tests/elreport.test.js`, `tests/integration.test.js`, `tests/load.test.js`, `tests/output.test.js`, `tests/titleblock.test.js` | 2 | `os.tmpdir()` + `mkdtempSync`. PDF sayfa sayısı `pdfdoc.js` çıktısından ya da `/Type /Page` sayımıyla okunur. `pdfinfo` gereken denetim yoksa `skip` olur. |
| p0-ci-matrix | PR'da Windows/macOS/Ubuntu `npm test` + `vite build` | yeni `.github/workflows/ci.yml` (`pull_request` + `push`; `windows-latest`, `macos-latest` (arm64), `ubuntu-latest`; Node 22) | 2 | Bugün `windows.yml` yalnız `v*` etiketinde çalışıyor, PR'da hiç CI yok. CI'da `tests/` altında `/tmp` araması yapılır. |
| p0-electron-upgrade | Electron 39 → desteklenen ana sürüm (2026-12'de npm `latest` 45.7.0) | `package.json`, `electron/main.cjs`, `electron/preload.cjs` (yalnız kırılan API'ler) | 3 | Electron 39 destek dışı (yalnız son üç ana sürüm desteklenir). safeStorage, `net.fetch`, ESM ana süreç desteği bu sürümle yeniden doğrulanır. **Durum (2026-12-14): yapıldı, dal `electron-45-impl`.** Electron ^45.7.0 + electron-builder ^26.18.1. Kırılan tek davranış (Electron 43: pencereler İndirilenler'de açılıyor) son klasör hatırlanarak giderildi. mac `minimumSystemVersion` 13.0, `ELECTRON_SKIP_BINARY_DOWNLOAD` kaldırıldı. Windows'ta paket derlenip açıldı; macOS / Linux denenmedi (CI kapalı). Ayrıntı: `docs/features/platforms.md` → *Electron 45 notları*. Not: Electron 46'da senkron safeStorage kalkıyor, agent-keys-privacy asenkron API'yi kullanmalı. |
| p0-mac-linux-pack | macOS (x64 + arm64, dmg/zip) ve Linux (AppImage, deb) paketleri | `package.json` `build.mac`/`build.linux`, yeni `.github/workflows/release.yml` (`windows.yml`'in yerine üç işletim sistemi), `build/entitlements.mac.plist` | 4 | Apple Developer kimliği yoksa imzasız paket Gatekeeper uyarısı verir, notarization ürün kararıdır. `build.files` içindeki `"!node_modules/**/*"` kuralı yüzünden ana süreçte npm paketi kullanılamaz. P0'da bunun yerine `electron/` için küçük bir esbuild/vite paketleme adımı ya da dar bir `files` istisnası kararlaştırılır (4E collab-lan-host buna bağlıdır). macOS `extendInfo.NSLocalNetworkUsageDescription` buraya eklenir. |

P0 toplamı ≈ 11 g.

---

## 1. Kapsam

### 1.1 Dalga 4'e alınanlar (76 birim, ≈ 474 iş günü; 6 kademe, 4A–4F)

| Tema | Birim | Efor | Bu dalgada teslim edilen |
|---|---|---|---|
| Ortak altyapı | 1 | 6 g | Çizim verisi çıkış kapısı (egress) + açık rıza + Electron IPC kayıt düzeni |
| **Yol aydınlatması** (EN 13201 / TEDAŞ) | 13 | 61 g | En kesit ve düzen modeli, r-tabloları (kullanıcı verisi), parıltı ve aydınlık düzeyi, fTI/REI, sınıflar, enerji (D_P, D_E, W/km), optimizasyon, YOLHESAP arayüzü, rapor, besleme hattı, kavşak, doğrulama |
| **Gün ışığı** *(D3P'den devralındı, kullanıcı listesinde yok)* | 11 | 74 g | CIE gök modelleri, iklimden aydınlık düzeyi, DF (bölünmüş akı), gölgeleme, gök kaynaklı radyozite, DC matrisi, yıllık metrikler (sDA/ASE/UDI), EN 17037, LENI FD, arayüz, doğrulama |
| **Yapay zekâ ajanı + MCP** | 9 | 55 g | Sağlayıcıdan bağımsız ajan döngüsü, Claude/OpenAI-uyumlu/Ollama, anahtar kasası ve KVKK rızası, CAD ve elektrik araçları, panel, MCP sunucusu, değerlendirme seti, yardım araması |
| **Gerçek zamanlı ortak çalışma** (A kademesi) | 10 | 74 g | CRDT modeli, belge bağlama, uçtan uca şifreli aktarım, varlık bilgisi, seçici geri al, tutarlılık, oturum arayüzü, çevrimdışı/üç yönlü birleştirme, LAN aktarıcısı, benzetici |
| **Eklenti mağazası** | 9 | 49 g | Katalog biçimi, TUF-lite güven zinciri, yayımcı araçları, katalog CI'ı, istemci, Electron ve web uyarlaması, arayüz, korumalı alan sertleştirmesi |
| **Render** (bulut en az kapsamla) | 7 | 46 g | Sahne modeli, malzemeler, fotometrik ışık dönüştürücü, "Gerçekçi" raster stil, GLB + Blender paketi, yerel Blender, isteğe bağlı kendi barındırılan düğüm |
| **B-rep** (aşamalı) | 7 | 53 g | OCCT WASM çalışma zamanı, VSOLID'e B-rep alanı, kesin boolean, topoloji seçimi, fillet/pah/kabuk/loft/sweep, STEP AP203/214/242, kesin HLR görünüşleri |
| **Mobil** | 9 | 56 g | Katmanlı PWA önbelleği, dosya katmanı, dokunmatik düzen, jestler ve büyüteç, komut paleti, salt okunur inceleme modu, yorum ve BCF, bellek bütçesi, mobil e2e |
| **Toplam** | **76** | **474 g** | (render-selfhost-runner 12 g isteğe bağlıdır, §6 K-R1'e bağlı) |

**İsteğin karşılanma derecesi, açıkça:**

- **"Tam B-rep" bu dalgada tam değildir.** Kesin çekirdek, boolean, fillet/kabuk/loft/sweep, STEP ve kesin görünüşler gelir. Parametrik özellik ağacı ve topolojik adlandırma Dalga 5'e kalır (§1.2, §4).
- **"Bulutta render"** yalnız kullanıcının kendi barındırdığı düğüm olarak gelir (K-R1). VoltCAD'in işlettiği bir bulut hizmeti yoktur.
- **"Gerçek zamanlı ortak çalışma"** bu dalgada aynı makine ve yerel ağla (Electron) sınırlıdır. İnternet üzerinden P2P ve web istemcisi Dalga 5'tedir.
- **"Mobil"** görüntüleme, ölçme ve yorum içindir. Tam düzenleme ve mağaza uygulaması kapsam dışıdır.

Bu sayı Dalga 3'ün ≈ 302 gününden büyüktür. Ortak çalışma (74 g), gün ışığı (74 g) ve yol (61 g) temalarının her biri tek başına bir ürün özelliğidir. Eforu kısmak gerekirse ilk kesilecekler §7'de sıralıdır.

### 1.2 Dalga 5'e taşınanlar (gerekçeli; ≈ 135 g)

| İş | Tema | Efor | Gerekçe |
|---|---|---|---|
| Hafif özellik ağacı çekirdeği + paneli (feature-tree-core, feature-tree-ui) | B-rep | 15 g | Kenar referanslı özellikler topolojik adlandırmaya bağlıdır. TNP, FreeCAD 1.0 ve Onshape'te bile tam çözülmüş değildir (GEN §5). Önce çekirdek, STEP ve kesin görünüş kullanımda oturmalı. |
| Topolojik adlandırma (topo-naming) | B-rep | 8 g | Özellik ağacıyla birlikte gelir, tek başına değeri yoktur. |
| B-rep → IFC süpürme gövdesi / IfcAdvancedBrep (ifc-brep-bridge) | B-rep | 6 g | Özellik ağacına bağlıdır. IfcAdvancedBrep alıcı desteği değişkendir. Reference View'un hangi gövde türlerine izin verdiği **doğrulanmalı**. |
| WebRTC P2P aktarım (collab-webrtc) | Ortak çalışma | 9 g | y-webrtc ve simple-peer 2023'ten beri yayımlanmıyor, kendi sağlayıcımız gerekir. İnternet üzerinden çoğu durumda TURN sunucusu ister (ürün kararı). |
| Roller, imzalı güncellemeler, anahtar döndürme (collab-permissions) | Ortak çalışma | 10 g | P2P'de yalnız dürüst istemcilerde etkilidir (§4). İlk sürümde "oda anahtarını bilen düzenleyicidir" modeli önerilir (§6 K-C6). |
| Kendi barındırılan aktarıcı + şifreli kalıcılık sunucusu (collab-server) | Ortak çalışma | 12 g | Sunucu işletimi tek geliştiricinin kapasitesini aşar. P2P ve yetkiden sonra anlamlıdır. |
| Yerel WebGPU yol izleyici (render-local-pt) | Render | 10 g | three-gpu-pathtracer (npm 0.0.31) React/R3F eş bağımlılığı bildiriyor ve `three >= 0.187` istiyor. 0.0.29'da WebGL yolunun kaldırıldığı ve WebGPU yolunun "henüz kararlı değil" olduğu bilgisi **doğrulanmalı**. Linux'ta WebGPU'nun varsayılan olarak kapalı olduğu da **doğrulanmalı**. |
| Güneş etüdü kare dizisi GUNESETUDU | Render | ≈ 2 g | Gök modeli `dl-sky`'ye katıldı. Görsel etüt hesap değeri taşımıyor. |
| Toplu render + kontakt sayfası (render-batch-report) | Render | 4 g | Yerel yol izleyiciye bağlı. Blender'la tek tek render yeterli. |
| Yol izleme ↔ radyozite çapraz doğrulama (render-photometric-crosscheck) | Render | 6 g | Deneysel. CIE 171 metni ücretli. Önce `dl-validation` oturmalı. |
| Çevrimdışı/kurumsal katalog paketi `.vcstore` (store-offline) | Mağaza | 4 g | Katalog önce çevrimiçi ve küçük ölçekte denenmeli. |
| Eklenti geliştirici kiti, PLUGINDEV (plugin-sdk-template) | Mağaza | 4 g | Katalog politikası (§6 K-S2/S3) netleşmeden şablon erken olur. |
| iframe HTML panelleri (`ui-html` izni) + QuickJS spike | Mağaza | ≈ 2 g | Electron `app://` kökeninde iframe yalıtımı **doğrulanmalı**. Sahte arayüz riski var. Ürün kararı. |
| Eklentilerin tembel yüklenmesi, 6 MB ana paketi bölme (mobil-hafif-yukleme) | Mobil | 10 g | `src/main.js` ve `ext-api.js`'e dokunur, bütün temalarla çakışır. Kancaları yükleme anında kaydeden modüller tembel yüklenirse veri kaybı riski yüksektir. Dalga 4 bitince "sessiz pencere"de ilk iş olarak yapılmalı. |
| Hafif görüntüleme paketi `.vcadview` | Mobil | 8 g | Yeni dosya biçiminin bakım yükü var (§6 K-M5). Önce bellek bütçesi ölçümleri gelmeli. |
| Capacitor sarmalayıcısı (Android) | Mobil | 10 g | FSF'ye göre App Store koşulları GPL ile bağdaşmaz (2011 VLC örneği). Google Play hesabı ürün kararı. Saf PWA ana yol olarak kalır. |
| EN 13201-4 saha ölçümü (road-measure) | Yol | 5 g | Belirsizlik yöntemi metne sıkı bağlı (**doğrulanmalı**). TEDAŞ 2024 ölçüm usulü ayrıca incelenmeli. |
| Gerçek DGP (HDR parıltı görüntüsü + evalglare benzeri) | Gün ışığı | ≈ 10 g | Bu dalgada yalnız basitleştirilmiş DGPs var. Tam EN 17037 kamaşma ölçütü Dalga 5'e kalır. |
| Islak yol (W tabloları, MEW/Uow), tünel aydınlatması (CIE 88), virajda/kavşakta parıltı | Yol | — | Standart düzensiz geometride parıltı yöntemi tanımlamıyor. W tabloları da telifli. |
| VoltCAD adına işletilen bulut render / ajan hizmeti, ödeme, kullanıcı yorumları | Render, AI, Mağaza | — | Sunucu, fatura, KVKK veri sorumluluğu (VERBİS) ve destek yükü getirir. "Dosya makinede kalır" ilkesiyle çelişir. Önerilmez. |

---

## 2. Kademeler ve iş birimleri

### 2.0 Çakışmayı önleme kuralı

1. **Kademe kuralı (D3P §3 ile aynı).** Bir kademedeki birimler birbirinden ve sonraki kademelerden bağımsızdır. Yalnız önceki kademelere bağımlıdırlar. Bir kademedeki iki birim aynı dosyayı yazmaz. Tek istisna 3. ve 6. maddelerdeki ekle-çık blokları ile `package.json` satırlarıdır.
2. **Yeni kod yeni dosyaya yazılır.** Arayüz ve komutlar `src/ext/*.js` ext modüllerinde durur (otomatik yüklenir). Mantık şu yeni saf modüllerde durur: `src/road/`, `src/daylight/`, `src/agent/`, `src/collab/`, `src/store/`, `src/render/`, `src/brep/`, `src/touch/`, `src/review/`, `src/mobile/`, `src/pwa/`, `src/platform/`, `src/privacy/`. Saf modüller DOM'suzdur ve doğrudan `node --test` ile sınanır.
3. **`src/ext-api.js` yalnız ekle-çık biçiminde (append-only) değişir.** Her yeni kanca dosya sonunda kendi bloğunda durur (`// --- Dalga 4: <anahtar> ---`). Mevcut satırlar düzenlenmez. Dalga 4'te eklenen kancalar: `registerEgressTarget` (egress-gate), `registerAgentTool` (agent-core), `registerCollabField` (collab-model), `registerPointerFilter` (dokunmatik-jest). Aynı kademede birden çok birimin blok eklemesine izin vardır. Birleştirme yalnız sıralamadır.
4. **Electron ana süreç tek seferde açılır.** `egress-gate` 4A'da `electron/main.cjs`'e bir IPC kayıt düzeni ekler. Bu düzen `electron/ipc/*.cjs` modüllerini yükler (dizin bugün yok, egress-gate oluşturur). Her modül `{ns, register(ipcMain, ctx)}` verir. Mevcut düz kanallar (`open-file`, `lock-*`, `plugins-*` …) değişmez. `preload.cjs`'e dar, ad alanlı bir köprü eklenir: `desktop.call(ns, yöntem, yük)` / `desktop.on(ns, olay, cb)`. Ana süreç yalnız kayıtlı ad alanlarını ve her yöntemin girdi şemasını kabul eder. Sonraki birimler `main.cjs` ve `preload.cjs`'e **dokunmaz**, yalnız yeni `electron/ipc/<ad>.cjs` dosyası ekler. Bu birimler: ajan, anahtar kasası, MCP, mağaza, LAN aktarıcısı, yerel Blender. Ana süreçteki npm bağımlılıkları P0'da kararlaştırılan paketleme yoluyla gelir (§0.1).
5. **CSP tek seferde değişir.** Bugünkü CSP `connect-src 'self' https: data: blob:` biçimindedir. `egress-gate` 4A'da Dalga 4'ün öngörülen bütün ağ kökenlerini `index.html` CSP'sine ve Electron başlık politikasına yazar. Bunlar §6 kararlarına göre şunlardır: Ollama `http://127.0.0.1:11434`, Electron'da özel ağ `ws:`, mağaza kökeni, bulut LLM kökenleri. Sonraki birimler CSP'ye dokunmaz, hedeflerini çalışma zamanında `registerEgressTarget` ile bildirir. Electron'da `session.webRequest` izin listesi dışındaki çıkışı keser.
6. **`package.json` istisnası (D3P ile aynı).** Bağımlılık eklemesi tek satırdır ve aynı kademede birden çok birim yapabilir. Birleştirmede `npm install` çalıştırılıp kilit dosyası yeniden üretilir. Sürümler tam sabitlenir (`^` yok). LICENSE açılıp NOTICE'a eklenir. `build` bölümünü yalnız tabloda adı geçen birim değiştirir.
7. **Sıcak dosyalar** (tablolarda **kalın**) her kademede en fazla bir birim tarafından yazılır. Özet tablo §2.7'dedir.
8. **README** satırları ve `docs/features/` dosyaları birim başınadır. README tablosu birleştirmede sıralanır.

Tablolarda "Kütüphane/lisans" sütunu yeni dış bağımlılığı gösterir. "—" yeni bağımlılık olmadığı ve mevcut modüllerin kullanıldığı anlamına gelir.

### 2.1 4A — Altyapı ve bağımsız çekirdekler (11 birim, 66 g; P0'dan sonra)

| Anahtar | Birim | Dosyalar | Kütüphane/lisans | Standart | Efor | Bağımlılık |
|---|---|---|---|---|---|---|
| egress-gate | Çizim verisi çıkış kapısı + açık rıza + Electron IPC kayıt düzeni | yeni `src/privacy/egress.js` (saf: rıza durumu, izin listesi, azaltma dönüşümleri: katman adı/metin silme, orijine taşıma, üst veri ve yazar adı çıkarma, yalnız seçim), `src/privacy/auditlog.js` (yerel denetim kaydı, saklama süresi, silme), `src/ext/privacy.js` (ayar sekmesi, rıza diyaloğu, denetim görünümü), `electron/ipc/` düzeni; **`electron/main.cjs`** (ipc yükleyici + `webRequest` filtresi), **`electron/preload.cjs`** (ad alanlı köprü), **`index.html`** (CSP), **`src/ext-api.js`** (`registerEgressTarget`, ekle-çık), **`src/ext/pluginhost.js`** (284. satırdaki ağ vekilini kapıdan geçirme, tek çağrı), `docs/features/privacy.md`, `tests/egress.test.js`, `tests/ipc-hub.test.js` | — (WebCrypto SHA-256) | KVKK 6698 md. 4, 5, 7, 9, 10, 11, 12; GDPR md. 5(1)(c), 25; RFC 6454 | 6 | P0 |
| agent-core | Ajan çekirdeği: sağlayıcıdan bağımsız döngü, araç kaydı, öneri modeli | yeni `src/agent/{loop,registry,schema,proposals,context,prompt-tr}.js`; **`src/ext-api.js`** (`registerAgentTool`, ekle-çık), **`src/plugin-host.js`** (`agent-tools` izin adı, tek satır), `tests/agent-core.test.js` | — (mini JSON Schema doğrulayıcı, ajv yok) | — | 8 | — |
| collab-model | Ortak çalışma veri modeli ve CRDT adaptörü | yeni `src/collab/{crdt-adapter,model,fracindex,blobs}.js`; **`src/ext-api.js`** (`registerCollabField`, ekle-çık), `package.json` (yjs), `tests/collab-model.test.js` | yjs 13.6.33 MIT, lib0 0.2.121 MIT (npm'de doğrulandı); kesirli indeks: kendi ~80 satır (alternatif fractional-indexing 4.0.0 CC0-1.0, doğrulandı) | RFC 8259; FIPS 180-4 (SHA-256) | 9 | — |
| road-model | Yol en kesiti ve armatür düzeni modeli | yeni `src/road/model.js`, `tests/road-model.test.js` | — (`src/light/illum.js` `prepareScene`, `aimPose`, `poseMatrix`) | EN 13201-3:2015 / prEN 13201-3:2026 §6.2–6.4; TEDAŞ Usul ve Esaslar 2022 md. 12, Ek-2 | 4 | — |
| road-rtable | r-tablosu veri modeli, içe aktarma, enterpolasyon | yeni `src/road/rtable.js`, `src/road/rtable-schema.json` (yalnız şema), `tests/road-rtable.test.js` | — | prEN 13201-3:2026 §5.3, §5.3.2, Ek A; CIE 144:2001; CIE 140:2019 | 4 | — |
| road-rules | EN 13201-2 sınıf şablonu, CEN/TR 13201-1 sihirbazı, TEDAŞ profili | yeni `src/rules/en13201-2.json` (null şablon), `src/rules/tedas-yol-2022.json` (§6 K-Y2'ye bağlı), `src/road/classes.js`, `tests/road-classes.test.js` | — | EN 13201-2:2015 / prEN 13201-2:2026; CEN/TR 13201-1:2014; TEDAŞ 2022 md. 7–11, 15, Ek-1 | 4 | — |
| dl-sky | Gök modelleri: CIE 15 genel gök, kapalı/açık gök, Perez tüm-hava, Tregenza/Reinhart bölütleme | yeni `src/daylight/sky.js`, `src/daylight/skypatches.js`, `src/rules/cie-sky-types.json` (§6 K-G1), `docs/features/daylight-sky.md`, `tests/daylight-sky.test.js` | — (Perez ε/Δ `src/pv/transpose.js`'ten) | ISO 15469:2004 / CIE S 011/E:2003; CIE 110-1994; Perez 1993; Tregenza 1987 | 6 | — |
| render-scene-model | Render sahne tanımı `vcrender/1` (saf, motordan bağımsız) | yeni `src/render/scene.js`, `src/render/camera.js`, `src/ext/renderscene.js` (RSAHNE/RENDERSCENE, `.vcad` kancası), `docs/features/renderscene.md`, `tests/renderscene.test.js` | — | glTF 2.0 kamera modeli (ISO/IEC 12113:2022); ISO 12232 (EV kavramı) | 5 | — |
| store-catalog-format | Katalog biçimi v1 + semver | yeni `src/store/catalog.js`, `src/store/semver.js`, `docs/schemas/catalog-v1.schema.json`, `docs/features/eklenti-magazasi.md` (biçim), `tests/store-catalog.test.js` | — (`plugin-host.js` `canonicalJson`, `sha256Hex`, `validateManifest` okunur) | SemVer 2.0.0 §11; RFC 3339; SPDX 3.x; RFC 8259 (RFC 8785 JCS farkı belgelenir) | 5 | — |
| occt-runtime | OCCT WASM çalışma zamanı: tembel yükleme, işçi, lisans, paketleme | yeni `src/brep/{runtime,worker,caps,errors}.js`, `tools/occt-kopyala.mjs`, `public/wasm/occt/*` (+ `.SOURCE.txt`, LGPL ve OCCT istisna metinleri), `public/wasm/README.md`, `docs/features/brep-runtime.md`, `tests/brep-runtime.test.js`; `package.json` (bağımlılık + `build.asarUnpack: ["dist/wasm/occt/**"]`), **`vite.config.js`** (SW önbelleğinden `wasm/occt/**` hariç) | occt-wasm 5.27.0: npm lisans alanı `(MIT OR Apache-2.0) AND LGPL-2.1-only WITH OCCT-exception-1.0` (doğrulandı) | LGPL-2.1 §6; WASM SIMD / tail-call / EH önerileri | 7 | — |
| dokunmatik-kabuk | Dokunmatik arayüz düzeni (alt sayfa, çekmeceler, güvenli alan) | yeni `src/touch/touch.css`, `src/touch/sheet.js`, `src/ext/touchui.js`, **`src/style.css`** (900/560 px blokları taşınır), `tests/touch-sheet.test.js` | — | WCAG 2.2: 2.5.8, 2.5.5, 2.5.7, 1.3.4; Apple HIG 44 pt; Material 48 dp | 8 | — |

Sıcak dosyalar:

- `ext-api.js`: üç ekle-çık blok (egress-gate, agent-core, collab-model).
- Birer birim tarafından yazılanlar: `plugin-host.js` (agent-core); `main.cjs`, `preload.cjs`, `index.html` ve `src/ext/pluginhost.js` (egress-gate); `vite.config.js` (occt-runtime); `style.css` (dokunmatik-kabuk).
- `package.json`: collab-model ve occt-runtime birer satır ekler.

### 2.2 4B — Birinci hesap katmanı, sağlayıcılar, belge bağlama (16 birim, 95 g)

| Anahtar | Birim | Dosyalar | Kütüphane/lisans | Standart | Efor | Bağımlılık |
|---|---|---|---|---|---|---|
| road-luminance | EN 13201-3 parıltı: hesap alanı, noktalar, gözlemciler, L̄ / Uo / Ul | yeni `src/road/en13201-3.js`, `tests/road-luminance.test.js` | — (`illum.js` `intensityC`, `localAngles`) | prEN 13201-3:2026 §7.1.2–7.1.6, §8.2–8.4; CIE 140:2019 | 7 | road-model, road-rtable |
| road-illum | Aydınlık düzeyi sınıfları C, P, HS, SC, EV | yeni `src/road/en13201-3-illum.js`, `tests/road-illum.test.js` | — (`illum.js`, `src/light/calcsurf.js`) | prEN 13201-3:2026 §7.2.2–7.2.9; EN 13201-2; TEDAŞ 2022 md. 8, Çizelge 5–6 | 4 | road-model |
| dl-climate | İklim verisinden gün ışığı: Perez ışık etkinliği, EPW aydınlık alanları, kullanım takvimi, Ev,d,med | yeni `src/daylight/{efficacy,epwillum,schedule}.js`, `src/rules/perez-efficacy.json`, `tests/daylight-climate.test.js` | — (`weather.js`'e dokunulmaz, §6 K-G6) | Perez ve ark. 1990; EPW veri sözlüğü; IES LM-83-23; EN 17037:2018+A1:2021 Ek A | 4 | dl-sky |
| dl-df-splitflux | Gün ışığı faktörü: pencere integraliyle SC, ERC, BRE bölünmüş akı IRC, ortalama DF | yeni `src/daylight/df.js`, `src/daylight/df.worker.js`, `docs/features/daylight-df.md`, `tests/daylight-df.test.js` | — (`src/geom/bvh.js`) | CIE geleneksel kapalı gök; BRE Digest 309/310, BR 209 (formül yapısı); EN 17037 Ek A/B | 8 | dl-sky |
| agent-providers | Sağlayıcılar: Anthropic Claude, OpenAI-uyumlu, Ollama + Electron köprüsü. Bütün bulut çağrıları `egress-gate` üzerinden yapılır. | yeni `src/agent/providers/{anthropic,openai-compat,ollama,mock,index}.js`, `electron/ipc/agent.cjs`, `package.json`, `tests/agent-providers.test.js` | @anthropic-ai/sdk 1.20.0 Apache-2.0 (doğrulandı; eş bağımlılık `zod ^3.25 \|\| ^4`). Alternatif: SDK'sız `fetch` (OpenAI/Ollama ile aynı yol, önerilen). | Anthropic Messages API (tool use, streaming, refusal); OpenAI Chat Completions `tool_calls` | 7 | agent-core, egress-gate |
| agent-tools-cad | Dar CAD araçları: oku, bul, öner (dryRun), korumalı LISP, metraj, görünüm | yeni `src/agent/tools/{cad-read,cad-propose,cad-lisp,cad-boq,cad-view}.js`, `src/ext/agent-tools-cad.js`, `tests/agent-tools-cad.test.js` | — (`ops.js`, `lisp.js`, `boq.js`) | — | 6 | agent-core, egress-gate (`render_view` görüntü çıkışı) |
| agent-docs-help | Yerel yardım araması `search_help` | yeni `tools/build-help-index.mjs`, `src/agent/tools/help.js`, `src/agent/help-index.json` (üretilen), `tests/agent-help.test.js` | — | — | 3 | agent-core |
| collab-binding | Belge ↔ CRDT çift yönlü bağlama | yeni `src/collab/binding.js`; **`src/document.js`** (`commit(…, {remote:true})` seçeneği), **`src/journal.js`** (`kind:'remote'`), `tests/collab-binding.test.js` | yjs (collab-model üzerinden) | — | 10 | collab-model |
| collab-transport-core | Aktarım soyutlaması, uçtan uca şifreleme, BroadcastChannel | yeni `src/collab/{transport,transport-bc,crypto,protocol}.js`, `tests/collab-transport.test.js`, `tests/collab-crypto.test.js` | WebCrypto (yerleşik); y-protocols 1.0.7 MIT isteğe bağlı (doğrulandı) | NIST SP 800-38D; RFC 8018; OWASP Password Storage (tur sayısı **doğrulanmalı**); HTML BroadcastChannel | 6 | collab-model |
| store-trust | Katalog güven zinciri (TUF-lite): kök anahtarlar, eşik, süre, geri sarma, iptal | yeni `src/store/trust.js`, `src/store/root-keys.js`; **`src/plugin-host.js`** (`decideLoad`'a `revoked`), `tests/store-trust.test.js` | @noble/ed25519 3.3.0 MIT, yalnız yedek doğrulayıcı (doğrulandı); tuf-js önerilmez | TUF 1.0.x §5.3–5.4; RFC 8032; FIPS 180-4 | 6 | store-catalog-format |
| render-materials | PBR malzeme ve ışık kütüphanesi (elektrik tesisine özgü) | yeni `src/render/materials.js`, `data/render/materials.json`, `src/ext/materials.js` (MALZEME/RMAT), `docs/features/materials.md`, `tests/materials.test.js` | — (dokular kullanıcıdan; ambientCG/Poly Haven CC0 **doğrulanmalı**) | glTF 2.0 metallic-roughness + KHR_materials_*; CIE 15:2018; EN 12464-1:2021 yansıtma aralıkları | 6 | render-scene-model |
| render-photolights | Fotometrik armatür → render ışığı (IES/LDT, L3D), LDT → IES yazıcı | yeni `src/render/photolights.js`, `src/light/ieswrite.js`, `tests/photolights.test.js`, `tests/ieswrite.test.js` | — (`src/light/l3d.js`, `phfile.js` okunur) | ANSI/IES LM-63-2019; EULUMDAT; CIE 121:1996; KHR_lights_punctual | 5 | render-scene-model |
| brep-solid-model | VSOLID'e kesin B-rep alanı: saklama, görüntü önbelleği, `.vcad`, MASSPROP | yeni `src/brep/entity.js`, `src/brep/massprop.js`, `docs/features/brep-model.md`, `tests/brep-entity.test.js`; **`src/vcadfile.js`** (`brep/<n>.brep` girdisi), **`src/kernel3d/api.js`** (`solidInfo` dalı), **`src/ext/solid3d.js`** (MASSPROP, brep düşürme uyarısı) | occt-wasm (occt-runtime); fflate (three ile gelen, MIT) | OCCT BRep biçimi (V8 ikili uyumu **doğrulanmalı**) | 6 | occt-runtime |
| pwa-kabuk | PWA kabuğunu güçlendirme: kurulabilirlik, güncelleme bildirimi, katmanlı önbellek | yeni `src/pwa/plan.js`, `src/ext/pwa.js`, `public/icons/*`; **`vite.config.js`**, **`public/manifest.webmanifest`**, **`index.html`** (apple-touch-icon, `viewport-fit=cover`), `tests/pwa-plan.test.js` | — (mevcut `serviceWorker()` eklentisi genişletilir; vite-plugin-pwa 2.0.0 vite 8'i destekliyor ama workbox bağımlılığı ve mevcut SW'yi yeniden yazma maliyeti yüzünden önerilmez) | W3C Web App Manifest; Service Workers; WHATWG Storage | 5 | egress-gate (CSP), occt-runtime (SW istisnası) |
| dokunmatik-jest | Jest tanıyıcı: uzun bas, çift dokunma, büyüteç, kalem | yeni `src/touch/gestures.js`, `src/touch/loupe.js`, `src/ext/touchgest.js`; **`src/editor.js`** (asgari işaretçi süzgeci çağrısı), **`src/ext-api.js`** (`registerPointerFilter`, ekle-çık), `tests/touch-gestures.test.js` | — (Hammer.js reddedildi) | W3C Pointer Events 3; WCAG 2.2 2.5.1, 2.5.2 | 7 | dokunmatik-kabuk |
| dokunmatik-palet | Dokunmatik komut paleti ve seçenek çipleri | yeni `src/touch/palette.js`, `src/ext/touchpalette.js`, `tests/touch-palette.test.js` | — | WCAG 2.2 2.1.1, 4.1.2; WAI-ARIA APG combobox | 5 | dokunmatik-kabuk |

### 2.3 4C — İkinci hesap katmanı, güvenlik, B-rep işlemleri, dosya katmanı (21 birim, 128 g)

| Anahtar | Birim | Dosyalar | Kütüphane/lisans | Standart | Efor | Bağımlılık |
|---|---|---|---|---|---|---|
| road-ti-rei | Eşik artışı fTI (M ve C/P) ve kenar oranı REI | yeni `src/road/ti.js`, `src/road/rei.js`, `tests/road-ti-rei.test.js` (göz aydınlık düzeyi yardımcısı yeni dosyada, `outdoor.js` değişmez) | — | prEN 13201-3:2026 §8.5.1–8.5.3, §8.6; CIE 140:2019 | 4 | road-model, road-luminance |
| road-energy | EN 13201-5 göstergeleri (D_P, D_E), dimleme, TEDAŞ W/km ve tesis kodu | yeni `src/road/en13201-5.js`, `tests/road-energy.test.js` | — (`light/energy.js`, `pv/sun.js`) | EN 13201-5:2015; TEDAŞ 2022 md. 13–15 | 3 | road-illum |
| road-junction | Kavşak, meydan ve viraj: çizimdeki direklerle C/P değerlendirmesi | yeni `src/road/junction.js`, `src/ext/road-junction.js`, `tests/road-junction.test.js` | — | prEN 13201-3:2026 §7.2.9, §8.5.3; TEDAŞ 2022 md. 7(3) | 4 | road-illum, road-rules |
| dl-shading | Gölgeleme elemanları ve jaluzi/perde durumları | yeni `src/daylight/shading.js`, `src/ext/daylightshade.js`, `tests/daylight-shading.test.js` | — (`pv/rowshade.js` `profileAngle`) | ISO 52022-1/-3 (kavram, **doğrulanmalı**); EN 14501 | 6 | dl-df-splitflux |
| dl-skyrad | Gök kaynaklı radyozite (Radyozite Aşama B) | yeni `src/daylight/skyrad.js`, `src/daylight/skyrad.worker.js`, `docs/features/daylight-radiosity.md`, `tests/daylight-skyrad.test.js` (`radiosity.js`'e dokunulmaz) | — | CIE 171:2006 (veri kopyalanmaz); CIE 15 gök tipleri | 10 | dl-sky (arayüze ve gölgeleme engellerine 4D'de dl-dc bağlar) |
| dl-ui | GUNISIGI eklentisi: komut, panel, yanlış renk / eş-DF, rapor, kalıcılık. Motor seçimi için bir kayıt noktası sunar. | yeni `src/ext/daylight.js`, `src/ext/daylightreport.js`, `docs/features/daylight.md`, `tests/daylight-ext.test.js` | — (`src/light/falsecolor.js`, `src/light/isolux.js`, `src/progress/`) | Raporda yalnız atıf | 6 | dl-df-splitflux, dl-sky |
| agent-keys-privacy | Anahtar kasası (safeStorage) ve ajan için KVKK rızası: gönderilecek verinin önizlemesi, gizleme | yeni `electron/ipc/secrets.cjs`, `src/agent/{consent,redact}.js`, `src/ext/agent-settings.js`, `tests/agent-redact.test.js`, `tests/agent-consent.test.js` (denetim kaydı egress-gate'teki `src/privacy/auditlog.js`) | Electron safeStorage (P0 sonrası sürümde senkron ve asenkron API varlığı **doğrulanmalı**) | KVKK md. 5, 6, 9 (2024 değişikliği, hukukçuyla **doğrulanmalı**); GDPR md. 44+ | 5 | agent-providers |
| agent-tools-elec | Elektrik araçları: kesit, pano çizelgesi, otomatik devre, aydınlatma yerleşimi, denetim, kısa devre | yeni `src/agent/tools/{elec-size,elec-panel,elec-autocircuit,elec-light,elec-audit,elec-sc}.js`, `src/ext/agent-tools-elec.js`, `tests/agent-tools-elec.test.js` | — (`ampacity.js`, `calc.js`, `panel.js`, `autocircuit.js`, `light/autolayout.js`, `sc60909.js`…) | IEC 60364-5-52, -4-41; IEC 60909-0; IEC 61439-1/-2; EN 12464-1:2021; EN 1838 / EN 50172 | 8 | agent-core, agent-tools-cad |
| collab-presence | Varlık bilgisi: imleç, seçim, etkin komut, görünüm takibi, yumuşak kilit | yeni `src/collab/presence.js`, `src/ext/collabview.js`, `tests/collab-presence.test.js` | y-protocols/awareness 1.0.7 MIT ya da ~150 satır kendi kodumuz | KVKK md. 4 (görünen ad yalnız oturum içinde, kalıcı değil) | 6 | collab-transport-core |
| collab-undo | Çok kullanıcılı seçici geri al / yinele | yeni `src/collab/undo.js`, `tests/collab-undo.test.js` (U/REDO sarması `src/ext/collab.js`'e 4D'de bağlanır) | — (Y.UndoManager bilinçli olarak kullanılmaz) | — | 7 | collab-binding |
| collab-invariants | Kısıt, ilişkili nesne ve hesap tutarlılığı (yazar çözer, tek onarım kiracısı) | yeni `src/collab/invariants.js`, `src/collab/repair.js`, `tests/collab-invariants.test.js` | planegcs (mevcut; npm lisans alanı LGPL-2.0-or-later) | — | 8 | collab-binding |
| store-publisher-tools | Yayımcı ve katalog CLI: deterministik paketleme, katalog imzalama, kök döndürme | yeni `tools/eklenti-paketle.mjs`, `tools/katalog.mjs`, `tools/eklenti-imzala.mjs` (`yayinla-taslak` eki), `tests/store-tools.test.js` | Node crypto; fflate `zipSync` (three ile gelen, MIT) | PKWARE APPNOTE 6.3.x; Reproducible Builds; RFC 8032 | 4 | store-catalog-format, store-trust |
| store-client-core | Mağaza istemcisi: çözümleme, indirme, doğrulama, güncelleme ve geri alma planı | yeni `src/store/client.js`, `src/store/history.js`, `tests/store-client.test.js` | — | RFC 9110, RFC 9111; TUF istemci iş akışı §5 | 6 | store-catalog-format, store-trust, egress-gate |
| render-realistic-raster | "Gerçekçi" raster görsel stil (WebGL; WebGPU yoksa yedek) | yeni `src/ext/realistic.js`, `src/render/raster-setup.js`; **`src/model3d.js`** (`VISUAL_STYLES`'a tek anahtar), `docs/features/realistic.md`, `tests/realistic.test.js` | three 0.187 examples/jsm: RoomEnvironment, PMREMGenerator, GTAOPass, OutputPass (MIT, mevcut) | — | 4 | render-materials, render-scene-model |
| kernel3d-occt-backend | kernel3d'de `occt` arka ucu: kesin boolean, ağ ↔ B-rep köprüsü, kesin yay/daire | yeni `src/brep/ops-basic.js`, `tests/brep-boolean.test.js`; **`src/kernel3d/manifold-backend.js`** (engine dalı), **`src/kernel3d/profile.js`** (bulge bilgisi korunur), **`src/ext/solid3d.js`** (`VCSOLIDKERNEL=occt`, `VCSOLIDEXACT`) | occt-wasm | — | 5 | occt-runtime, brep-solid-model |
| brep-pick | 3B'de yüz/kenar/köşe seçimi (topoloji farkında) | yeni `src/brep/topomap.js`, `src/brep/pick.js`, `src/ext/brep-pick.js`, `tests/brep-pick.test.js` | occt-wasm `tessellate` faceGroups (hangi çağrıda dolu geldiği **doğrulanmalı**); three (mevcut) | — | 5 | occt-runtime, brep-solid-model |
| step-io | STEP içe/dışa aktarma (AP203/AP214/AP242), montaj, renk, birim | yeni `src/brep/step.js`, `src/ext/stepio.js` (STEPIN/STEPAC, STEPOUT/STEPDISAKTAR), `docs/features/stepio.md`, `tests/step-io.test.js`, `tests/fixtures/step/*.stp` (kendi ürettiğimiz) | occt-wasm XCAF | ISO 10303-21 ed.3:2016; ISO 10303-203/-214/-242 (AP242 güncel baskısı **doğrulanmalı**); CAx-IF önerileri | 8 | brep-solid-model |
| brep-drawing-views | Kesin HLR ile teknik resim görünüşleri ve kesin kesit (VIEWBASE-lite) | yeni `src/brep/hlr.js`, `src/brep/views.js`, `src/ext/brep-views.js` (GÖRÜNÜŞ/VIEWBASE, GORUNUSGUNCELLE, FLATSHOT kesin kipi), `docs/features/brep-views.md`, `tests/brep-hlr.test.js`; **`src/ext/section3d.js`** (en fazla bir kanca, tercihen hiç) | occt-wasm `projectEdges`, `sectionPlane`, `getNurbsCurveData` (adları **doğrulanmalı**) | ISO 128-1/-2/-3 (güncel baskılar **doğrulanmalı**); ISO 5456-2:1996 | 10 | brep-solid-model |
| pwa-dosya | Platform dosya katmanı: File System Access, geri dönüşler, Web Share, share_target | yeni `src/platform/files.js`, `src/ext/pwafiles.js`; **`src/main.js`** (`openFile`/`download` çağrı yerleri), **`public/manifest.webmanifest`** (share_target), **`vite.config.js`** (SW şablonunda POST alıcı), `tests/platform-files.test.js` | — (~200 satır kendi kodumuz; browser-fs-access 0.39.0 Apache-2.0 isteğe bağlı) | WICG File System Access; WHATWG File System (OPFS); Web Share 2; Web Share Target | 6 | pwa-kabuk |
| mobil-bellek | Mobil bellek/başarım bütçesi ve büyük dosya koruması | yeni `src/mobile/budget.js`, `src/ext/mobilperf.js`, **`src/parser.worker.js`** (ayrıştırma sonrası sonlandırma), `docs/features/mobil.md`, `tests/mobile-budget.test.js` | — | W3C Device Memory API | 6 | pwa-kabuk |
| inceleme-modu | Salt okunur inceleme modu (katman, ölçüm, pafta, 3B gezinme) | yeni `src/review/mode.js`, `src/ext/review.js`, `tests/review-mode.test.js` | — | — | 7 | dokunmatik-kabuk, dokunmatik-jest |

### 2.4 4D — Kullanıcıya açılan arayüzler ve bütünleştirme (19 birim, 127 g)

| Anahtar | Birim | Dosyalar | Kütüphane/lisans | Standart | Efor | Bağımlılık |
|---|---|---|---|---|---|---|
| road-ext | Yol aydınlatması arayüzü: YOLHESAP, YOLDUZEN, YOLKESIT, YOLKURAL, RTABLO, YOLOPT | yeni `src/ext/road.js`, `docs/features/road.md`, `tests/road-ext.test.js` | — (`lightcalc` `_internal.buildScene` salt okunur) | Alt birimlerde | 8 | road-model, road-rtable, road-luminance, road-ti-rei, road-illum, road-rules |
| road-optimize | Direk düzeni optimizasyonu (H, sarkma, eğim, düzen, en büyük S) + işçi | yeni `src/road/optimize.js`, `src/road/optimize.worker.js`, `tests/road-optimize.test.js` | — | TEDAŞ Ek-1 kısıtları; değerlendirme EN 13201-3 | 6 | road-luminance, road-ti-rei, road-illum, road-rules, road-energy |
| road-validation | Yol hesabı doğrulama paketi: analitik durumlar, CIE 140 koşucusu | yeni `tests/road-validation.test.js`, `tests/road-fixtures.js`, `tools/yol-dogrula.mjs`, `docs/features/road-validation.md` | — (CIE 140:2019 test verisi ücretli, depoya girmez) | CIE 140:2019; prEN 13201-3:2026 | 4 | road-luminance, road-ti-rei, road-illum |
| dl-dc | Gün ışığı katsayıları matrisi (iki fazlı yöntem), güneş katsayıları, önbellek; dl-skyrad'ı GUNISIGI arayüzüne motor olarak bağlama | yeni `src/daylight/{dc,dc.worker,dccache}.js`, `tests/daylight-dc.test.js`; **`src/ext/daylight.js`** (motor seçimi kaydı: hızlı DF / radyoziteli DF / DC) | — | Tregenza & Waters 1983; Reinhart & Walkenhorst 2001; IES LM-83-23 | 8 | dl-skyrad, dl-shading, dl-ui |
| dl-en17037 | EN 17037 denetimi: Yöntem 1 sağlama, görüş, güneşlenme süresi, DGPs | yeni `src/daylight/{en17037,sunhours,view}.js`, `src/ext/en17037.js` (EN17037 komutu, panel), `src/rules/en17037-defaults.json`, `docs/features/en17037.md`, `tests/daylight-en17037.test.js` (Yöntem 2 satırı dl-annual'da eklenir) | — | EN 17037:2018+A1:2021 §5.1–5.4, Ek A–D (madde no. **doğrulanmalı**); prEN 17037 rev; Wienold 2009 | 8 | dl-df-splitflux, dl-climate |
| dl-validation | Gün ışığı doğrulama: analitik durumlar, CIE 171 şablonu, isteğe bağlı Radiance karşılaştırması | yeni `tests/daylight-validation.test.js`, `tests/fixtures/daylight/*.json`, `tools/radiance-karsilastir.mjs`, `docs/features/daylight-validation.md` | Radiance 6.x yalnız harici süreç (Radiance Software License v2.0) | CIE 171:2006; CIE 15 | 5 | dl-df-splitflux, dl-skyrad |
| agent-ui | Ajan paneli: sohbet, akış, öneri kartı (fark + vurgu + Uygula/Reddet), maliyet sayacı | yeni `src/ext/agent.js` (AJAN/AI/ASISTAN), `src/ui/agent-panel.js`, `src/ui/agent-proposal.js`, `docs/features/agent.md`, `tests/agent-ui-logic.test.js` | — | — | 6 | agent-core, agent-providers, agent-keys-privacy |
| agent-eval | Değerlendirme düzeneği: Türkçe görev seti, kayıt/yeniden oynatma, canlı koşu | yeni `tests/agent-eval/*`, `tests/agent-eval.test.js`, `tools/agent-eval.mjs`, `docs/features/agent-eval.md` | — | — | 6 | agent-core, agent-providers, agent-tools-cad, agent-tools-elec |
| mcp-server | MCP sunucusu: 127.0.0.1 + belirteç, dış ajanlar için VoltCAD araçları. Açılması egress-gate rızası ister, her araç çağrısı denetim kaydına düşer. | yeni `electron/ipc/mcp.cjs`, `src/agent/mcp-bridge.js`, `src/ext/mcp.js` (MCPSUNUCU), `tools/voltcad-mcp-stdio.mjs`, `docs/features/mcp.md`, `tests/mcp-protocol.test.js` | Elle JSON-RPC, bağımlılık yok (önerilen). Alternatif @modelcontextprotocol/sdk 1.32.2 MIT (doğrulandı; eş bağımlılık zod ve @cfworker/json-schema). | MCP spesifikasyonu 2026-07-28 (güncel kararlı revizyon, doğrulandı; durumsuz istek modeli, Streamable HTTP); JSON-RPC 2.0; RFC 6750 | 6 | agent-core, agent-tools-cad, agent-tools-elec, egress-gate |
| collab-session-ui | Oturum arayüzü, KVKK açık rıza diyaloğu, davet akışı (ORTAKCALIS) | yeni `src/ext/collab.js` (U/REDO sarması dahil), `docs/features/collab.md`, `tests/collab-ui.test.js` | qrcode-generator 2.0.4 MIT, isteğe bağlı (doğrulandı) | KVKK md. 5, 9, 10, 12; GDPR md. 25 | 6 | collab-binding, collab-presence, collab-undo |
| collab-offline-merge | Çevrimdışı düzenleme, yeniden bağlanınca birleştirme, ağsız BIRLESTIR/VCMERGE | yeni `src/collab/persist.js`, `src/merge3.js`, `src/ext/merge3.js`; **`src/histstore.js`** (`collab` deposu, DB sürüm 2 göçü), `tests/collab-offline.test.js`, `tests/merge3.test.js` | — (y-indexeddb kullanılmaz) | — | 9 | collab-binding, collab-invariants |
| collab-sim-tests | Çok eşli deterministik benzetici ve başarım tezgâhı | yeni `tests/collab-sim.test.js`, `tests/helpers/collab-sim.js`, `tools/collab-bench.mjs` | — | — | 5 | collab-binding, collab-undo, collab-invariants |
| store-electron | Masaüstü mağaza köprüsü (ana süreçte bağımsız doğrulama) | yeni `electron/ipc/store.cjs`, `tests/store-electron.test.js` (mevcut `plugins-*` IPC'leri değişmez) | Electron `net.fetch`; Node crypto (ana süreçte ESM `import()` P0 sürümüyle **doğrulanmalı**) | Electron Security Checklist; OWASP ASVS V12 | 5 | store-client-core |
| store-catalog-ci | Katalog deposu şablonu ve gönderim doğrulama CI'ı | yeni `templates/eklenti-katalog/**`, `tools/validate/plugin-lint.mjs`, `tools/validate/plugin-smoke.mjs`, `tools/validate/fake-worker.mjs` (yeni yardımcı; mevcut `tests/pluginhost-protocol.test.js` değişmez) | GitHub Actions; `actions/attest` (sürüm **doğrulanmalı**) | SLSA v1.0 Build L2; OpenSSF Scorecard; `pull_request_target` kullanılmaz | 8 | store-catalog-format, store-trust, store-publisher-tools |
| plugin-sandbox-hardening | Korumalı alan sertleştirmesi ve manifest v2 (iframe ve QuickJS hariç) | yeni `src/plugin/sandbox-policy.js`; **`src/plugin-host.js`** (v2 alanları, nabız), **`src/ext/pluginhost.js`** (ağ günlüğü, bekçi), `tests/plugin-sandbox.test.js` | — | WHATWG Worker; CSP Level 3; Electron Security Checklist; KVKK md. 10 | 5 | — (`plugin-host.js` 4A/4B'de yazıldığı için 4D'de) |
| render-gltf-blender-bundle | Zengin glTF + "Blender render paketi" (GLB + IES + job.json + Cycles betiği) | yeni `src/render/gltf-render.js`, `src/render/bundle.js`, `tools/blender/voltcad_render.py`, `src/ext/renderbundle.js` (RENDERPAKET), `docs/features/renderbundle.md`, `tests/renderbundle.test.js`, `tests/blender/test_voltcad_render.py` (elle tetiklenen CI işi); **`src/export3d.js`** (`toGltf`'e `extensions`/`cameras`) | fflate (three ile gelen); Blender 5.2 LTS GPL-2.0-or-later, kullanıcının kurduğu dış program (doğrulandı: çıkış 2026-07-14, destek 2028-07) | glTF 2.0 + KHR_lights_punctual, KHR_materials_*; LM-63-2019; OpenEXR 3.x | 8 | render-scene-model, render-materials, render-photolights, dl-sky |
| brep-modeling-ops | Kesin modelleme: FILLET3B, PAH3B, KABUK, LOFT, SWEEP3B, KALINLASTIR, EGIM, KESINEXTRUDE | yeni `src/brep/ops-feature.js`, `src/ext/brep3d.js`, `docs/features/brep3d.md`, `tests/brep-ops.test.js` | occt-wasm | — (geçerlilik denetimi `isValid`, adı **doğrulanmalı**) | 12 | kernel3d-occt-backend, brep-pick |
| inceleme-yorum | Yorum ve işaretleme katmanı (pin, serbest çizim, durum), `.vcadnote`, BCF 3.0 dışa aktarma | yeni `src/review/notes.js`, `src/ext/reviewnotes.js` (YORUM, YORUMLISTE, YORUMPAKET, BCFOUT), `tests/review-notes.test.js` | — (`zipsafe.js`, `xlsx.js` zip) | buildingSMART BCF-XML 3.0; ISO 16739 GUID; KVKK md. 4 (yazar adı) | 8 | inceleme-modu |
| mobil-e2e | Mobil emülasyon uçtan uca testleri (CI'ye bağlı) | yeni `tests/e2e/mobile/*.spec.js`, `playwright.config.js`; `package.json`; **`.github/workflows/ci.yml`** (P0 matrisine iş eklenir) | @playwright/test 1.66.0 Apache-2.0 (doğrulandı; yalnız geliştirme) | — | 4 | pwa-kabuk, dokunmatik-jest, inceleme-modu |

### 2.5 4E — Ağ aktarımı, mağaza arayüzü, raporlar, yıllık metrikler (6 birim, 37 g)

| Anahtar | Birim | Dosyalar | Kütüphane/lisans | Standart | Efor | Bağımlılık |
|---|---|---|---|---|---|---|
| road-report | Yol raporu: AYDRAPOR sayfası, elektrik raporu bölümü, değer ızgaraları | yeni `src/road/report.js`, `tests/road-report.test.js`; `src/ext/road.js` içinde kayıt satırları (road-ext 4D'de bitti) | — (`pdfdoc.js`, `light/lightreport.js`, `light/falsecolor.js`) | prEN 13201-3:2026 §9 (yardımcı veriler, **doğrulanmalı**), §4.2–4.3 | 5 | road-ext, road-energy |
| road-feeder | Besleme hattı: dağıtılmış yükte gerilim düşümü, kesit, faz dengesi, metraj | yeni `src/road/feeder.js`, `src/ext/road-feeder.js`, `tests/road-feeder.test.js` | — (`calc.js`, `light/energy.js` `normInrushCfg`) | IEC 60364-5-52 gerilim düşümü ilkesi; sınır kaynağı §6 K-Y7 | 4 | road-ext |
| dl-annual | İklime dayalı yıllık metrikler: sDA300/50%, ASE1000,250h, UDI, DA/cDA, EN 17037 Yöntem 2 | yeni `src/daylight/annual.js`, `src/daylight/metrics.js`, `src/rules/daylight-metrics.json`, `tests/daylight-annual.test.js`; `src/ext/en17037.js` (Yöntem 2 satırı, 4D'de bitti) | — | IES LM-83-23 (2012'ye göre farkları **doğrulanmalı**); EN 17037 Ek A Yöntem 2; Nabil & Mardaljevic 2005 | 7 | dl-dc, dl-climate, dl-shading, dl-en17037 |
| collab-lan-host | Electron LAN aktarıcısı (yerel ağda sunucusuz ekip) | yeni `electron/ipc/collabhost.cjs`, `src/collab/transport-ws.js`, `tests/collab-lanhost.test.js` (CSP 4A'da açıldı; macOS Yerel Ağ izni metni P0'da eklendi) | ws 8.23.2 MIT (doğrulandı); bonjour-service 1.4.4 MIT, isteğe bağlı mDNS (doğrulandı; Linux'ta avahi ile 5353/UDP paylaşımı **doğrulanmalı**). Ana süreçte paketleme P0'a göre yapılır. | RFC 6455; RFC 6762/6763; RFC 1918 | 8 | collab-transport-core, collab-session-ui, P0 (ana süreç paketlemesi) |
| store-ui | Eklenti Mağazası arayüzü (MAGAZA, EKLENTIGUNCELLE) | yeni `src/ext/store.js` (masaüstü/web adaptörü için seçim noktası dahil), `docs/features/eklenti-magazasi.md` (kullanıcı bölümü), `tests/store-ext.test.js`; **`src/ext/pluginhost.js`** ("Mağaza" rozeti, güncelleme düğmesi kancası) | — | WCAG 2.2 AA; KVKK md. 5, 9 | 7 | store-client-core, store-electron |
| render-local-blender | Yerel Blender iş çalıştırıcı (yalnız Electron) | yeni `electron/ipc/render-runner.cjs`, `src/render/progress-parse.js`, `src/ext/renderjobs.js`, `docs/features/renderjobs.md`, `tests/progress-parse.test.js`, `tests/render-runner.test.js` | Node `child_process.execFile`; Blender 5.2 LTS (dış program). Yol keşfi: Windows kayıt defteri ve `Program Files`, macOS `/Applications/Blender.app/Contents/MacOS/Blender`, Linux `PATH`, snap ve `flatpak run org.blender.Blender`. | — | 6 | render-gltf-blender-bundle |

### 2.6 4F — Bağımlılık zincirinin sonu (3 birim, 21 g; biri isteğe bağlı)

| Anahtar | Birim | Dosyalar | Kütüphane/lisans | Standart | Efor | Bağımlılık |
|---|---|---|---|---|---|---|
| dl-control-leni | Gün ışığına bağlı yapay ışık kontrolü ve LENI FD bağlantısı | yeni `src/daylight/control.js`, `src/daylight/fds.js`, `src/rules/en15193-fds.json`, `src/ext/daylightenergy.js`, `tests/daylight-control.test.js` (`energy.js`'e dokunulmaz; `registerLightEnergySource` kullanılır) | — | EN 15193-1:2017 (FD,S/FD,C, A_D; tablolar **doğrulanmalı**); IEC 62386 (kavram) | 6 | dl-annual, dl-df-splitflux |
| store-web | Web derlemesi için mağaza uyarlaması | yeni `src/store/web-adapter.js`, `tests/store-web.test.js`; `src/ext/store.js` (adaptör seçim satırı; dosya 4E'de bitti) | @noble/ed25519 3.3.0 yalnız WebCrypto Ed25519 yoksa | Fetch (CORS); W3C WebCrypto Secure Curves; CSP 3 | 3 | store-ui, store-client-core, store-catalog-ci |
| render-selfhost-runner *(isteğe bağlı, §6 K-R1)* | Kullanıcının kendi barındırdığı render düğümü ("bulut"; VoltCAD sunucusu yok) | yeni `tools/render-runner/{server.mjs,queue.mjs,auth.mjs,Dockerfile,README.md}` (kendi `package.json`'u, bağımlılıksız), `src/render/remote-client.js`, `src/ext/renderjobs.js` (uzak hedef seçeneği; 4E'de oluştu), `docs/features/render-remote.md`, `tests/render-runner-server.test.js`, `tests/remote-client.test.js` | Node `http`/`https`/`crypto`; Blender 5.2 LTS'yi sunucuya kullanıcı kurar; Caddy (Apache-2.0) yalnız belgede örnek | RFC 8446; RFC 6750; KVKK md. 9, 12; OWASP ASVS 4.0.3 V2/V9 | 12 | render-gltf-blender-bundle, render-local-blender, egress-gate |

### 2.7 Sıcak dosya özeti (kademe başına yazan birim)

| Dosya | 4A | 4B | 4C | 4D | 4E | 4F |
|---|---|---|---|---|---|---|
| `src/ext-api.js` (ekle-çık blok) | egress-gate, agent-core, collab-model | dokunmatik-jest | — | — | — | — |
| `electron/main.cjs`, `electron/preload.cjs` | egress-gate | — | — | — | — | — |
| `index.html` | egress-gate (CSP) | pwa-kabuk (ikon, viewport) | — | — | — | — |
| `vite.config.js` | occt-runtime | pwa-kabuk | pwa-dosya | — | — | — |
| `public/manifest.webmanifest` | — | pwa-kabuk | pwa-dosya | — | — | — |
| `src/plugin-host.js` | agent-core | store-trust | — | plugin-sandbox-hardening | — | — |
| `src/ext/pluginhost.js` | egress-gate (ağ vekili) | — | — | plugin-sandbox-hardening | store-ui | — |
| `src/document.js`, `src/journal.js` | — | collab-binding | — | — | — | — |
| `src/histstore.js` | — | — | — | collab-offline-merge | — | — |
| `src/vcadfile.js`, `src/kernel3d/api.js` | — | brep-solid-model | — | — | — | — |
| `src/ext/solid3d.js` | — | brep-solid-model | kernel3d-occt-backend | — | — | — |
| `src/kernel3d/manifold-backend.js`, `profile.js` | — | — | kernel3d-occt-backend | — | — | — |
| `src/ext/section3d.js` | — | — | brep-drawing-views (en fazla bir kanca) | — | — | — |
| `src/model3d.js` | — | — | render-realistic-raster | — | — | — |
| `src/export3d.js` | — | — | — | render-gltf-blender-bundle | — | — |
| `src/editor.js` | — | dokunmatik-jest | — | — | — | — |
| `src/style.css` | dokunmatik-kabuk | — | — | — | — | — |
| `src/main.js` | — | — | pwa-dosya | — | — | — |
| `src/parser.worker.js` | — | — | mobil-bellek | — | — | — |
| `.github/workflows/ci.yml` | — (P0 oluşturur) | — | — | mobil-e2e | — | — |
| `src/ext/daylight.js` (birim dosyası) | — | — | dl-ui (oluşturur) | dl-dc (motor seçimi) | — | — |
| `src/ext/en17037.js` (birim dosyası) | — | — | — | dl-en17037 (oluşturur) | dl-annual (Yöntem 2) | — |
| `src/ext/road.js` (birim dosyası) | — | — | — | road-ext (oluşturur) | road-report (kayıt satırı) | — |
| `src/ext/store.js` (birim dosyası) | — | — | — | — | store-ui (oluşturur) | store-web (adaptör satırı) |
| `src/ext/renderjobs.js` (birim dosyası) | — | — | — | — | render-local-blender (oluşturur) | render-selfhost-runner |
| `package.json` | collab-model, occt-runtime (`asarUnpack`) | agent-providers | — | mobil-e2e | — | — |

Dokunulmayan dosyalar: `src/light/radiosity.js`, `src/light/outdoor.js`, `src/light/energy.js`, `src/pv/weather.js`, `src/light/room.js`, `src/view3d.js`, `src/dxf2004.js`, `src/ifc/collect.js`. Bu dosyalar yalnız okunur ya da şu mevcut kancalarla kullanılır: `registerRoomProvider`, `registerView3dProvider`, `registerWeatherSource`, `registerReportSection`, `registerLightReportPart`, `registerLightEnergySource`, `registerNativeHook`, `registerFileImporter`, `registerExportItem`, `registerBoqSection`. Hepsi `src/ext-api.js`'te mevcuttur.

### 2.8 Ara teslimler (kullanılabilir ilk sürüm anları)

| An | Kullanıcının eline geçen |
|---|---|
| P0 sonu | macOS (x64/arm64) ve Linux (AppImage/deb) paketleri; üç işletim sisteminde PR CI'ı; güncel Electron |
| 4C sonu | Gün ışığı faktörü (GUNISIGI, yalnız hızlı bölünmüş akı DF); STEP içe/dışa aktarma ve kesin görünüşler; mobil inceleme modu; Electron'da güvenli anahtar kasası |
| 4D sonu | **Yol aydınlatması asgari paketi** (YOLHESAP, YOLDUZEN, optimizasyon); radyoziteli DF; EN 17037 Yöntem 1; **AI ajanı paneli + MCP sunucusu**; fillet/kabuk/loft; aynı makinede ortak oturum ve ağsız üç yönlü birleştirme; GLB + Blender paketi; mobil yorumlar ve BCF |
| 4E sonu | Yol raporu ve besleme hattı; yıllık gün ışığı metrikleri; LAN ortak çalışma; eklenti mağazası (masaüstü); yerel Blender render |
| 4F sonu | LENI FD hesabı; web derlemesinde mağaza; isteğe bağlı kendi barındırılan render düğümü |

---

## 3. Birim başına kabul ölçütleri ve testler

Bütün birimler için ortak koşullar şunlar:

- `npm test` (`node --test tests/*.test.js`) Windows, macOS ve Ubuntu'da yeşil olmalı.
- Mevcut testlerde gerileme olmamalı.
- Test dosyalarında `/tmp` geçmemeli (CI'da arama denetimi).
- Değişiklik yapan her komut tek geri alma adımı olmalı.
- Türkçe arayüz metni olmalı.
- `docs/features/<anahtar>.md` belgesi ve README satırı yazılmış olmalı.
- Ağ kullanan her birimde sahte ağ katmanıyla "rıza yokken 0 çağrı" testi bulunmalı.

### 3.1 Ortak altyapı

**egress-gate**
- Kabul:
  - Rıza yokken hiçbir hedefe çizim içeriği gönderilmez.
  - Her gönderimde önizleme penceresi çıkar ve gidecek veriyi, hedefi ve boyutu gösterir.
  - Azaltma seçenekleri uygulanmış glTF/JSON'da katman adı, metin ve yazar adı bulunmaz, koordinatlar orijine taşınmış olur.
  - Her gönderim yerel denetim kaydına düşer (zaman, hedef, SHA-256 özet, boyut; içerik saklanmaz). Kaydın saklama süresi ayarlanabilir (varsayılan 90 gün) ve kayıt tek düğmeyle silinebilir.
  - Electron'da izin listesi dışındaki istek `webRequest` filtresinde kesilir.
  - IPC düzeninde kayıtsız ad alanına yapılan çağrı reddedilir. Mevcut düz IPC kanalları değişmeden çalışır.
  - Eklenti ağ vekili (`src/ext/pluginhost.js:284`) kapıdan geçer.
- Test: `tests/egress.test.js` şunları sınar:
  - izin listesi eşlemesi (alt alan, port, `http` reddi; `127.0.0.1` istisnası);
  - azaltma dönüşümleri;
  - rıza yokken sahte ağ katmanında 0 çağrı;
  - denetim kaydı ve saklama süresi.

  `tests/ipc-hub.test.js` sahte `ipcMain` ile şema dışı yükün reddini sınar.
- Ön çalışma: CSP daraltılmadan önce bugün `https:`'e çıkan özelliklerin envanteri çıkarılır (§6 K-P2). Bilinenler: eklenti ağ vekili ve `src/main.js:562` `?file=` ile uzaktan çizim yükleme. Bu ikincisi içeri veri alır ama CSP'den etkilenir.

### 3.2 Yol aydınlatması

**road-model**
- Kabul: Her düzende armatür konumları elle hesaplanmış beklenen değerlerle 1e-9 içinde tutar:
  - kaydırılmış düzende S/2 faz farkı;
  - karşılıklı düzende y simetrisi;
  - refüjden çift konsolda iki yöne bakış.

  C/γ dönüşümü üç denetimden geçer: eğimsiz armatürün nadirinde γ = 0; 10° konsol eğiminde bilinen noktanın γ değeri elle türetilen değere eşit; C0 yol boyunca. Çoğaltılan armatür sayısı parametreye uyar.
- Test: `tests/road-model.test.js`.

**road-rtable**
- Kabul:
  - Lambert tablosu r = (ρ/π)·cos³γ·10⁴ ile q0 = ρ/π verir (%0,5).
  - Enterpolasyon düğümlerde birebir, iki düğüm arasında doğrusaldır.
  - Bozuk CSV reddedilir (eksik satır, metin hücre, negatif değer).
  - tanγ > son eksen kuralı sınanır.
  - Kullanıcı lisanslı R3 tablosunu yerelde verirse q0/S1/S2, TEDAŞ Çizelge 7 ile karşılaştırılır. Tablo yoksa bu test `skip` olur.
- Test: `tests/road-rtable.test.js`.

**road-rules**
- Kabul:
  - Şema doğrulama çalışır (geçersiz sınıf, eksik alan, sürüm uyuşmazlığı).
  - `null` sınırda denetim '–' ve uyarı verir.
  - Kavşak kuralında M1…M5 girişleri C0…C4 sonucunu verir (TEDAŞ Çizelge 2).
  - Sihirbazda TEDAŞ Çizelge 2 satırları doğru sınıfa eşlenir.
  - `dogrulandi:false` olduğunda sonuçta uyarı çıkar.
- Test: `tests/road-classes.test.js`.

**road-luminance**
- Kabul:
  1. Lambert değişmezi: her noktada L = ρ·Eh/π (%0,5).
  2. I = 1000 cd, H = 10 m, sabit r = 0,1 iken nadirde L = 1,0 cd/m².
  3. β'ya bağlı yapay tabloda gözlemci yer değiştirince L beklenen yönde değişir.
  4. Izgara: S = 25 m → N = 10; S = 36 m → N = 12; S = 40 m → N = 14. Şerit başına 3 nokta, d/2 konumunda.
  5. Uo ve Ul küçük el ızgarasıyla sınanır.

  Sonuç nesnesi standart baskısını (`2015` | `prEN2026`) taşır.
- Test: `tests/road-luminance.test.js`.

**road-illum**
- Kabul:
  - İzotrop armatür altında Eh = I/H².
  - Esc = I·sinε·(1+cosα)/(πd²) ve Ehs = I·(1+cosε)/(4d²), %0,5 içinde.
  - 3,5 m genişlikte 3 nokta, 7 m'de 5 nokta.
  - Ē > 1,5× sınıf değeri ise aşırı aydınlatma bayrağı kalkar.
- Test: `tests/road-illum.test.js`.

**road-ti-rei**
- Kabul:
  - Tek armatürde (I = 500 cd, H = 10 m, x = 40 m) Lv ve fTI elle hesapla %0,5 içinde.
  - θ < 1,5° kırpılır, θ > 60° dışlanır, 20° perdeleme sınırı uygulanır.
  - L̄ = 5 sınırında formül sürekliliği uyarısı çıkar.
  - REI düzgün alanda 1, karanlık dış şeritte 0.
  - Şerit genişliği kuralı üç farklı yol genişliğinde sınanır.
- Test: `tests/road-ti-rei.test.js`.

**road-energy**
- Kabul:
  - P = 60 W, S = 40 m, tek taraflı, 7 m yol, Ē = 15 lx için D_P = 0,01429 W/(lx·m²) ve 1500 W/km.
  - Kaydırılmış ve karşılıklı düzen çarpanları doğru.
  - %50 dimlemede 4 dilimin toplamı doğru.
  - Tesis kodu biçimi "S3-12-1 / S2-10-0".
- Test: `tests/road-energy.test.js`.

**road-junction**
- Kabul:
  - Kare alan ortasındaki tek izotrop armatürde Ē ve Emin, `illum.js evalGrid` ile bağımsız hesapla eşleşir.
  - Gelen yollar M2 + M3 ise kavşak sınıfı C1 olur.
  - Alan dışı armatürlerin katkısı hesaba girer, alan dışı noktalar girmez.
  - Arayüzde "parıltı hesaplanmaz" notu görünür.
- Test: `tests/road-junction.test.js`.

**road-ext**
- Kabul:
  - Komutlar ve Türkçe takma adlar kayıtlıdır (İ/I sorunu dahil).
  - Diyalog sonucu `extData('road')` içine yazılır ve `.vcad` gidiş-dönüşünde aynı kalır.
  - YOLDUZEN polyline boyunca beklenen INSERT konumlarını üretir, birim dönüşümü `toM` ile yapılır, işlem tek geri alma adımıdır.
  - r-tablosu yokken M sınıfı seçilirse açık hata mesajı çıkar. C/P sınıfları yine çalışır.
- Test: `tests/road-ext.test.js` (`outdoor-ext.test.js` deseninde).

**road-optimize**
- Kabul:
  - Sentetik izotrop/Lambert senaryosunda bulunan en büyük S, kaba kuvvet taramasıyla 1 cm içinde eşleşir.
  - Tekdüze olmayan yapay ölçütte ikili arama yanlış S vermez (kaba tarama koruması).
  - TEDAŞ en küçük açıklık kısıtı uygulanır.
  - İşçi iptal edilebilir.
  - Sıralama belirlenimcidir.
- Test: `tests/road-optimize.test.js`.

**road-validation**
- Kabul: Analitik durumların hepsi CI'da her zaman çalışır. CIE 140 testleri ortam değişkeni ya da yerel klasör yoksa `skip` olur. Doğrulama belgesinde "doğrulandı" dili kullanılır, "sertifikalı" kullanılmaz.
- Test: `tests/road-validation.test.js`.

**road-report**
- Kabul:
  - Rapor satırları modelden doğru biçimle üretilir (sayı biçimi, ✓/✗).
  - PDF hatasız çıkar. Sayfa sayısı `pdfdoc.js` nesne modelinden okunur, `pdfinfo` kullanılmaz.
  - Veri yokken sayfa açılmaz.
  - Ondalık kuralı kural dosyasından gelir.
  - "Sertifikalı değildir" notu zorunludur.
- Test: `tests/road-report.test.js`.

**road-feeder**
- Kabul:
  - Eşit aralıklı n yükte toplam ΔU = I·R·S·n(n+1)/2 kapalı formu ile segment toplamı eşleşir.
  - 3 fazlı dönüşümlü dağıtımda faz akımları dengelidir.
  - `minSection` sınırda doğru kesiti seçer.
  - Metraj satırları `registerBoqSection` ile eklenir.
- Test: `tests/road-feeder.test.js`.

### 3.3 Gün ışığı

**dl-sky**
- Kabul:
  - Kapalı gökte zenit/ufuk oranı 3:1.
  - Eh = (7π/9)·Lz bölüt toplamıyla MF1'de %1, MF4'te %0,2 içinde.
  - 15 tipin her biri 1'e normalize.
  - Açık gökte en büyük parıltı güneş çevresinde.
  - Perez modelinde ε = 1 uç durumu kararlı.
- Test: `tests/daylight-sky.test.js`.

**dl-climate**
- Kabul:
  - Aydınlık alanları dolu sentetik EPW'de modelin ve dosyanın yıllık toplamı ±%5 içinde.
  - Gece saatleri 0.
  - Saat etiketi yarım saat kaydırılır (`weather.js` kuralı).
  - DST'de kayma yok.
  - Ev,d,med kullanıcının EPW'sinden hesaplanır.
- Test: `tests/daylight-climate.test.js`.

**dl-df-splitflux**
- Kabul:
  - Engelsiz yatay sonsuz açıklıkta DF = %100.
  - Sonsuz düşey cephede denizlik kotunda DF ≈ %39,6.
  - Dikdörtgen pencerede SC, BRE çizelgesiyle ±%0,2 DF (çizelge değerleri **doğrulanmalı**).
  - τ = 0 iken DF = 0.
  - Ortalama DF formülü nokta ortalamasıyla uyumlu.
  - Simetri korunur.
- Test: `tests/daylight-df.test.js`.

**dl-shading**
- Kabul: Profil açısı eşiğinin üstünde pencere tam gölgededir (rowshade ile çapraz denetim). Jaluzi kapalıyken DF τ_kapalı oranında düşer. `.vcad` gidiş-dönüşü korunur.
- Test: `tests/daylight-shading.test.js`.

**dl-skyrad**
- Kabul:
  - ρ = 0 kutuda skyrad DF, dl-df SC ile ±%1 içinde.
  - Düzgün ρ'lu kutuda BRE ortalama DF ile ±%15 (yöntem farkı belgelenir).
  - Enerji dengesi tutar: giren akı = yutulan akı + kaçan akı.
  - Bölüt doğrusallığı tutar.
  - `radiosity.js` değişmez.
- Test: `tests/daylight-skyrad.test.js`.

**dl-ui**
- Kabul:
  - GUNISIGI/DAYLIGHT kayıtlıdır ve panel oluşur.
  - Motor kayıt noktası çalışır (sahte motorla sınanır).
  - `.vcad` gidiş-dönüşünde ayarlar korunur (DC matrisi saklanmaz).
  - İklim verisi yokken açık hata verir.
  - Boş veriyle rapor çökmez.
  - Web yapısında işçi yüklenir (vite build duman testi).
- Test: `tests/daylight-ext.test.js`.

**dl-dc**
- Kabul:
  - DC·S(kapalı gök), dl-skyrad doğrudan sonucuna makine hassasiyetinde eşittir.
  - MF1 ile MF4 arasındaki fark yıllık sDA'da 2 yüzde puanının altındadır.
  - Oda değişince önbellek geçersizleşir.
  - 2000 nokta × 2306 bölüt ≈ 18 MB sınırına uyulur.
  - GUNISIGI panelinde "radyoziteli DF" motoru seçilebilir.
- Test: `tests/daylight-dc.test.js`.

**dl-en17037**
- Kabul:
  - Ev,d,med = 20 000 lx iken D_T(300 lx) = %1,5.
  - Engelsiz güneye bakan pencerede 21 Mart'ta güneşlenme ≈ gün boyu.
  - 36° enleminde güneyde 30° yüksekliğinde engel varken 0 saat.
  - Görüş açısı geometrisi doğru.
  - JSON şeması doğrulanır.
  - `kullanici_dogruladi` bayrağı rapora yansır.
  - DGPs'nin doğrudan güneşte geçersiz olduğu raporda yazar.
- Test: `tests/daylight-en17037.test.js`.

**dl-validation**
- Kabul: Analitik durumlar ±%1 içinde. Radiance kuruluysa `-ab 5` ile ortalama DF ±%10 ve nokta RMS ±%20 (§6 K-G9); kurulu değilse test `skip` olur. CIE 171 verisi olmadan "CIE 171 ile doğrulandı" denmez.
- Test: `tests/daylight-validation.test.js`.

**dl-annual**
- Kabul:
  - Sabit 400 lx'te sDA %100, 200 lx'te %0.
  - ASE'de 251 saat sayılır, 250 saat sayılmaz.
  - Jaluzi kuralı %2 eşiğinde geçiş yapar.
  - UDI bantlarının toplamı %100.
  - DST etkisizdir.
  - EN 17037 Yöntem 2 satırı dl-en17037 raporuna eklenir.
- Test: `tests/daylight-annual.test.js`.

**dl-control-leni**
- Kabul:
  - Gün ışığı yokken FD = 1.
  - Her saat hedefin üstündeyse sürekli karartmada FD → p0 oranı (bekleme gücüyle).
  - Basit ve ayrıntılı yöntem farkı raporlanır.
  - FD, lightenergy bölgesine `src:'günışığı'` etiketiyle yazılır (§6 K-G8'e göre öneri ya da otomatik).
- Test: `tests/daylight-control.test.js`.

### 3.4 Yapay zekâ ajanı ve MCP

**agent-core**
- Kabul:
  - Sahte sağlayıcıyla döngü tur sınırında durur. İptal çalışır.
  - Geçersiz JSON ya da şema dışı girdi `is_error:true` olarak modele döner.
  - `propose` araçları belgeyi değiştirmez: `doc.items` karması ve geri al yığını sabit kalır.
  - Onaylı uygulama tam bir geri alma adımı ekler. Geri aldıktan sonra belge karması başlangıçla aynıdır.
  - Ajanın çağırabileceği bir "apply" aracı yoktur.
- Test: `tests/agent-core.test.js`.

**agent-providers**
- Kabul:
  - Kayıtlı SSE/JSON akışlarından olaylar normalize edilir.
  - Bölünmüş `tool_call` argümanları birleşir.
  - `refusal` ve `max_tokens` dalları ele alınır.
  - 429/401 hataları eşlenir.
  - Claude için `tool_choice` ve `strict` kullanımı güncel API belgesine göre seçilir. Bazı modellerde zorlanmış `tool_choice`'un hata verdiği bilgisi **doğrulanmalı**.
  - Model listesi koda gömülmez, Models API'den çekilir.
  - Bulut çağrıları yalnız egress-gate onayından sonra yapılır (sahte ağda 0 çağrı).
  - Electron'da anahtar renderer olaylarında hiç görünmez (IPC sözleşme testi).
- Test: `tests/agent-providers.test.js` (ağsız). Canlı testler yalnız elle çalışır.

**agent-tools-cad**
- Kabul:
  - Fikstür DXF'lerde `find_entities` doğru UID kümesini döndürür.
  - `propose_changes` geçersiz UID'de atomik olarak reddeder.
  - `propose_lisp` belgeyi değiştirmez, sonsuz döngü süre sınırında kesilir.
  - Çıktılar token bütçesini aşmaz.
  - `render_view` ayrı egress-gate rızası olmadan çalışmaz.
- Test: `tests/agent-tools-cad.test.js`.

**agent-docs-help**
- Kabul: "armatür yerleştir" ve "kablo kesiti" sorguları doğru belgeyi ilk 3 sonuçta döndürür. Dizin üretimi belirlenimcidir.
- Test: `tests/agent-help.test.js`.

**agent-keys-privacy**
- Kabul:
  - Gizleme örnek antetlerde ad, telefon ve TCKN desenlerini maskeler, geometriyi bozmaz.
  - Rıza yokken bulut sağlayıcıya istek atılmaz (sahte ağda 0 çağrı).
  - Linux'ta safeStorage `basic_text` dalına düşerse anahtar diske yazılmaz ve kullanıcı uyarılır (oturumluk bellek).
  - Denetim kaydındaki bayt sayısı istek gövdesine eşittir.
  - Telemetri yoktur.
- Test: `tests/agent-redact.test.js`, `tests/agent-consent.test.js`.

**agent-tools-elec**
- Kabul:
  - Her araç mevcut modül testleriyle aynı sayıları üretir (`ampacity`, `panel`, `autolayout` altın örnekleri).
  - Şema dışı birim reddedilir.
  - Öneri araçları belgeyi değiştirmez.
  - Her çıktıda `varsayımlar`, `uyarılar`, `kaynak madde` ve `motor` alanları vardır.
  - "Ön tasarım yardımıdır" uyarısı bulunur.
- Test: `tests/agent-tools-elec.test.js`.

**agent-ui**
- Kabul:
  - Durum makinesi akış → araç → öneri → uygula/reddet → geri al yolunu izler.
  - Uygula sonrası journal girdisi `cmd='AGENT'` ile oluşur.
  - İptal yarım öneri bırakmaz.
  - Reddedilen öneri modele gerekçesiyle döner.
  - Ücret tablosu koda gömülmez.
  - Electron ve web'de elle duman testi yapılır.
- Test: `tests/agent-ui-logic.test.js`.

**agent-eval**
- Kabul:
  - 50–80 Türkçe görevden oluşan bir set vardır.
  - Bilinen iyi cassette %100 geçer. Bozuk cassette (yanlış UID) yakalanır.
  - Sayı halüsinasyonu denetimi çalışır: metindeki her sayı bir araç çıktısında bulunmalıdır.
  - Fikstürlerde gerçek müşteri çizimi yoktur.
- Test: `tests/agent-eval.test.js` (CI'da cassette ile, ağsız).

**mcp-server**
- Kabul:
  - Belirteçsiz istek 401, yanlış Origin 403 alır.
  - Sunucu yalnız 127.0.0.1'e bağlanır (0.0.0.0 değil).
  - Varsayılan kapalıdır. Açarken egress-gate rıza diyaloğu çıkar. Diyalog, verinin dış ajanın kendi sağlayıcısına gidebileceğini açıkça yazar.
  - Her araç çağrısı denetim kaydına düşer.
  - `tools/list` şemaları kayıtla aynıdır.
  - propose → pending → (taklit onay) → applied akışı çalışır.
  - İstekler 2026-07-28 revizyonunun durumsuz modeline uyar.
  - Web derlemesinde komut görünmez.
- Test: `tests/mcp-protocol.test.js`. Claude Code ile elle uçtan uca deneme yapılır.

### 3.5 Ortak çalışma

**collab-model**
- Kabul:
  - `samples/` altındaki DXF'ler (`example_2000.dxf`, `test3d.dxf`, `layout_test.dxf`) ve `tests/fixtures` önce `.vcad`'e, sonra CRDT'ye çevrilir. Geri alındığında CadDocument aynı kalır (UID, katman, blok, kısıt, sıra). Depoda `.vcad` örneği olmadığı için çevrim testte yapılır.
  - 2–3 sanal eş rastgele işlem dizisinden sonra yakınsar.
  - Alan grubu kuralı tutar: iki eş aynı polyline'ın farklı köşelerini değiştirince geometri bir eşinkine eşit olur, asla karışmaz.
  - 100 bin varlıkta kodlama süresi ve bayt bütçesi ölçülüp belgeye yazılır.
- Test: `tests/collab-model.test.js`.

**collab-binding**
- Kabul:
  - A'da LINE ekleme/taşıma/silme işlemleri B'de aynı UID ve içerikle görünür. B'nin geri al yığını boş kalır.
  - Eşzamanlı düzenlemede kazanan belirlenimcidir.
  - TRIM ve PEDIT gibi UID devreden işlemler doğru aktarılır.
  - 1000 işlemlik fuzz sonunda eşler yakınsar. Yansıma döngüsü olmaz.
  - `ops.test.js` ve `journal.test.js` gerilemez.
- Test: `tests/collab-binding.test.js`.

**collab-transport-core**
- Kabul:
  - Şifreleme gidiş-dönüşü çalışır.
  - Yanlış anahtar, değiştirilmiş şifreli metin ve yeniden oynatılan IV reddedilir.
  - BroadcastChannel ile iki CadDocument yakınsar.
  - 1 MB'ı aşan güncellemeler parçalanır.
  - Anahtar yalnız URL'nin `#` parçasında taşınır. URL sorgu dizesine ve günlüğe yazılmaz.
- Test: `tests/collab-transport.test.js`, `tests/collab-crypto.test.js`.

**collab-presence**
- Kabul:
  - Zaman aşımında eş düşer.
  - Yayın 10–20 Hz ile sınırlanır.
  - Yumuşak kilit tablosu doğru tutulur.
  - Binlerce UID seçiminde yalnız sınırlayıcı kutu gönderilir.
  - Awareness verisi (görünen ad dahil) kalıcı tutulmaz. Görünen ad varsayılan olarak takma addır.
- Test: `tests/collab-presence.test.js`. Ayrıca iki pencere ekran görüntüsüyle elle denetim.

**collab-undo**
- Kabul:
  - A taşır, B renk değiştirir, A geri alır: konum geri döner, renk B'de kalır.
  - A ve B aynı nesneyi taşır, A geri alır: geri alma atlanır ve bildirim çıkar.
  - Silmenin geri alınması UID'yi korur.
  - Oturum dışında tek kullanıcı davranışı birebir aynıdır.
- Test: `tests/collab-undo.test.js`.

**collab-invariants**
- Kabul:
  - Uzunluk kısıtı ve uç noktası sürükleme yarışında iki eş aynı son duruma varır ve tam olarak bir onarım commit'i oluşur.
  - Başvurulan nesne silinince kısıt iki eşte de kalkar.
  - planegcs belirlenimcilik testi yapılır. Sonuç farklı çıksa bile "yazar çözer" kuralı zorunludur.
- Test: `tests/collab-invariants.test.js`.

**collab-session-ui**
- Kabul:
  - Durum makinesi kapalı → rıza → bağlanıyor → bağlı → ayrıldı yolunu izler.
  - Rıza verilmeden aktarım açılmaz (sahte ağ).
  - Rıza journal'a `note` girdisi olarak düşer.
  - Senkronize edilmeyen eklenti verisi listede görünür.
  - Davet bağlantısında anahtar `#` parçasındadır.
- Test: `tests/collab-ui.test.js`.

**collab-offline-merge**
- Kabul:
  - A ve B 50'şer çevrimdışı işlem yapar. Birleşince yakınsarlar ve onarım tek kez çalışır.
  - merge3 çakışmasız ekleme/silmeleri otomatik uygular, aynı alan grubundaki farklı değişiklikleri çatışma olarak listeler.
  - IndexedDB 1→2 göçünde `oplog`/`versions` verisi korunur.
  - Açık diğer sekmelerde `blocked` olayı işlenir.
- Test: `tests/collab-offline.test.js`, `tests/merge3.test.js`.

**collab-sim-tests**
- Kabul: Kısa tohum seti 30 saniyenin altında biter. Her adımda üç değişmez tutar:
  - kanonik JSON özeti bütün eşlerde eşit;
  - geri al yığınlarında yalnız yerel adımlar;
  - onarım en fazla bir kez.

  10k/100k/300k varlık ölçümleri `docs/features/collab.md` dosyasına "ölçülen sınırlar" tablosu olarak yazılır.
- Test: `tests/collab-sim.test.js`.

**collab-lan-host**
- Kabul:
  - Testte 127.0.0.1'de gerçek bir `ws` sunucusu ve üç istemci çalışır. Yakınsama şifreli trafikle olur.
  - Yanlış eşleştirme kodu reddedilir.
  - Büyük çerçeve sınırı uygulanır.
  - Sahip ayrılınca istemciler "çevrimdışı" durumuna düşer.
  - Aktarıcı düz metin görmez (bayt araması).
  - Sunucu yalnız özel ağ adreslerinden bağlantı kabul eder.
  - Paketlenmiş uygulamada (AppImage, dmg, NSIS) `ws` ana süreçte yüklenir (duman testi).
  - Windows güvenlik duvarı ve macOS Yerel Ağ istemleri belgede ekran görüntüsüyle anlatılır.
  - Test Windows/macOS/Ubuntu matrisinde geçer.
- Test: `tests/collab-lanhost.test.js`.

### 3.6 Eklenti mağazası

**store-catalog-format**
- Kabul:
  - Geçerli ve geçersiz katalog örnekleri doğru sınıflanır.
  - SemVer §11 öncelik tablosu tutar.
  - Uyumlu sürüm seçilir (minAppVersion, apiVersion).
  - Yayımcı önek ihlali reddedilir.
  - Manifest ile girdi arasında izin uyuşmazlığı reddedilir.
  - Kanonik ileti altın dosyayla eşleşir.
  - Kayan noktalı sayı katalogda yasaktır.
- Test: `tests/store-catalog.test.js`.

**store-trust**
- Kabul:
  - Eşik altı imza reddedilir.
  - Süresi geçmiş katalog ya da timestamp kabul edilmez.
  - catalogVersion geri sarması reddedilir.
  - Kök döndürme zinciri geçerli ve geçersiz atlamalarda doğru karar verir.
  - İptal edilen sürüm ve anahtar için `decideLoad` `revoked` döner.
  - WebCrypto, Node ve noble çapraz testleri geçer.
- Test: `tests/store-trust.test.js`.

**store-publisher-tools**
- Kabul:
  - Aynı klasörden iki paketleme bayt bayt aynı çıktıyı verir. Bu Windows ve Unix'te de geçerlidir: yol ayırıcı ve CRLF normalize edilir.
  - İmzala → doğrula → kurcala → reddet zinciri çalışır.
  - Kök döndürme, store-trust doğrulayıcısıyla uçtan uca geçer.
  - `.key.pem` için `.gitignore` denetimi yapılır.
- Test: `tests/store-tools.test.js`.

**store-client-core**
- Kabul: Sahte `fetch` ile şunlar sınanır:
  - 304 yanıtı;
  - boyut aşımı;
  - SHA uyuşmazlığı;
  - bozuk imza;
  - yayımcı değişikliğinin ayrı onay istemesi;
  - izin farkı hesabı;
  - kur → güncelle → geri al zinciri;
  - iptal edilmiş sürüme geri dönüşün reddi;
  - eski katalogla yeni kurulumun engellenmesi;
  - rıza yokken 0 istek.
- Test: `tests/store-client.test.js`.

**store-electron**
- Kabul: Bellek içi fs ve sahte `net` ile kurulum, güncelleme, geri alma ve yarım kurulum temizliği çalışır. Renderer'dan URL ya da yol enjeksiyonu reddedilir (yalnız `id@sürüm` kabul edilir). Ana süreç root.json'a göre doğrulamayı yeniden yapar.
- Test: `tests/store-electron.test.js`.

**store-catalog-ci**
- Kabul:
  - Şablon deposundaki örnek PR'lar doğru sonuçlanır: geçerli olan geçer. Kurcalanmış SHA, yanlış yayımcı, izin uyuşmazlığı, `eval` içeren ve sonsuz döngüye giren reddedilir.
  - read-drawing + network birleşimi "insan incelemesi zorunlu" etiketi alır.
  - Duman testi tokensız ve ağsız çalışır.
  - publish akışının dry-run kipi vardır.
  - `tests/pluginhost-protocol.test.js` değişmez.
- Test: `tools/validate/*` için yerel `node --test`.

**plugin-sandbox-hardening**
- Kabul: Nabız kesilince eklenti uyarıyla durdurulur. Ağ günlüğü kaydı tutulur. "Her seferinde sor" akışı çalışır. Manifest v2 alanları doğrulanır, apiVersion 1 geriye uyumu korunur.
- Test: `tests/plugin-sandbox.test.js` (vm içinde sahte Worker; birimin kendi yardımcısıyla).

**store-ui**
- Kabul:
  - Komutlar kayıtlıdır.
  - Rıza kapalıyken hiç ağ isteği yapılmaz (sahte `fetch` sayacı).
  - Katalog metinleri yalnız `textContent` ile basılır (HTML yok).
  - "VoltCAD tarafından denetlenmemiştir" uyarısı kalıcı olarak görünür.
  - Otomatik güncelleme yoktur.
  - Gerçek Chromium'da kur → çalıştır → geri al duman testi yapılır.
- Test: `tests/store-ext.test.js`.

**store-web**
- Kabul: CORS hatası yolu ele alınır. noble yedeğine düşülür. Doğrulama yapılamıyorsa mağazadan kurulum engellenir. `vite preview` üzerinde gerçek Chromium ile katalog çekilip kurulum yapılır.
- Test: `tests/store-web.test.js`.

### 3.7 Render

**render-scene-model**
- Kabul:
  - Şema doğrulama ve v0→v1 göçü çalışır.
  - Kamera gidiş-dönüşü (view3d → vcrender → view3d) 1e-9 içinde kalır.
  - mm, m ve inç birim ölçekleri doğru.
  - `.vcad` kaydet/aç sonrası JSON eşittir.
  - Işık sahnesinde %50 kısma şiddete yansır.
- Test: `tests/renderscene.test.js`.

**render-materials**
- Kabul:
  - Atama önceliği: nesne > blok > katman deseni > varsayılan.
  - Difüz malzemede ρ ↔ baseColor gidiş-dönüşü 1e-6 içinde.
  - CCT 2700/4000/6500 K referansla 0,01 içinde.
  - EN 12464-1 aralık uyarıları çıkar.
  - `tests/radiosity*.test.js` değişmeden geçer.
- Test: `tests/materials.test.js`.

**render-photolights**
- Kabul:
  - LDT → IES → `parseIes` gidiş-dönüşünde `intensity` 1e-6, `luminousFlux` %0,5 içinde.
  - 1000 lm izotrop kaynak 79,58 cd verir.
  - %50 kısma şiddeti yarıya indirir.
  - Spot yaklaşığının yarı açısı bilinen örneklerle tutar.
- Test: `tests/photolights.test.js`, `tests/ieswrite.test.js`.

**render-realistic-raster**
- Kabul: Işık seçimi (en yakın N) doğrudur. Güneş vektörü `sun.js` ile tutarlıdır. Stil kapatılınca orijinal Lambert malzemeler geri gelir. `view3d.js`'e dokunulmaz.
- Test: `tests/realistic.test.js`. Ayrıca `tools/perf-pixdiff.py` ile elle piksel karşılaştırması.

**render-gltf-blender-bundle**
- Kabul:
  - glTF'te `extensionsUsed`, ışık birimleri (cd) ve kamera sayısı doğrudur.
  - three `GLTFLoader` ile geri okumada ışık ve kamera sayıları tutar.
  - ZIP içeriği ve `job.json` şeması doğrudur.
  - Paket egress-gate'in azaltma seçeneklerini sunar.
  - `voltcad_render.py` ağ erişimi yapmaz.
  - Elle tetiklenen CI işinde Ubuntu'da Blender 5.2 ile 64×64 boyutunda, 4 örnekli bir PNG üretilir ve dosya boş değildir.
  - glTF içe aktarıcının KHR desteği ve 5.2 düğüm adları bu işte doğrulanır.
- Test: `tests/renderbundle.test.js`, isteğe bağlı `tests/blender/test_voltcad_render.py`.

**render-local-blender**
- Kabul:
  - Gerçek Blender 5.2 çıktısından alınan fikstür satırları ilerlemeye doğru ayrıştırılır.
  - Sahte "blender" betiğiyle başlatma, ilerleme, iptalde süreç ağacının sonlanması (Windows'ta `taskkill /T`) ve geçici dizinin (`os.tmpdir()`) silinmesi çalışır.
  - IPC'den gelen keyfî yürütülebilir yol reddedilir.
  - Blender `--disable-autoexec` ile çalışır.
  - Yol keşfi (kayıt defteri, `.app`, snap, flatpak) Windows/macOS/Ubuntu matrisinde sahte dizinle sınanır.
- Test: `tests/progress-parse.test.js`, `tests/render-runner.test.js`.

**render-selfhost-runner** (isteğe bağlı)
- Kabul:
  - Kimliksiz istek ve yanlış belirteç 401 alır (sabit zamanlı karşılaştırma).
  - Boyut sınırında 413 döner.
  - İş yaşam döngüsü çalışır, sonuç indirilince dosyalar silinir.
  - localhost dışında TLS'siz bağlantı reddedilir.
  - İstemci rıza yokken göndermez.
  - Azaltılmış GLB'de katman adı ve metin bulunmaz.
  - TLS parmak izi uyuşmazsa bağlantı reddedilir.
- Test: `tests/render-runner-server.test.js`, `tests/remote-client.test.js`.

### 3.8 B-rep

**occt-runtime**
- Kabul:
  - Node'da gerçek WASM ile kutu hacmi 8000.
  - STEP gidiş-dönüşünde hacim 1e-9 göreli içinde.
  - Yetenek denetimi (SIMD/tail-call/EH) başarısızsa ağ yoluna düşülür ve Türkçe ileti gösterilir.
  - İşçi çökerse satır içi yedek devreye girer. `terminate` sonrası yeni istek kabul edilir.
  - 1000 işlem sonunda handle sayısı sabittir.
  - SW manifestinde `wasm/occt` yoktur.
  - LGPL kaynak dosyaları pakettedir. Paketlenmiş uygulamada WASM `app.asar.unpacked` altından yüklenir.
- Test: `tests/brep-runtime.test.js` (üç işletim sisteminde, yükleme süresi raporlanır).

**brep-solid-model**
- Kabul:
  - brep'li VSOLID `.vcad` gidiş-dönüşünde hacim bit düzeyinde aynı kalır.
  - OCCT yüklenmeden açıldığında ağ görüntülenir, uyarı çıkmaz.
  - TAŞI/DÖNDÜR/AYNALA sonrası brep hacmi ağ hacmine 1e-6 içinde eşittir.
  - Manifold boolean sonrası brep alanı düşer ve ileti gösterilir.
  - Eski `.vcad` fikstürleri değişmeden açılır.
- Test: `tests/brep-entity.test.js`.

**kernel3d-occt-backend**
- Kabul:
  - `tests/kernel3d.test.js` vakaları `engine='occt'` ile de geçer: V(A∪B)+V(A∩B)=V(A)+V(B) ve 0,875 m³.
  - Silindir hacmi πr²h ile 1e-9 göreli içinde.
  - `BooleanFailed` durumunda ağ yoluna düşülür ve bildirim çıkar.
  - X = 500000'de hacim hassasiyeti korunur.
- Test: `tests/brep-boolean.test.js`.

**brep-pick**
- Kabul:
  - Kutu ağında ışın doğru yüz indeksine çarpar.
  - Kenar seçimi ekran mesafesine göre doğru çalışır.
  - Fillet'li kutuda teğet zinciri seçilir.
  - Hash eşlemesi yeniden tessellation sonrası kararlıdır.
- Test: `tests/brep-pick.test.js`.

**brep-modeling-ops**
- Kabul: Analitik sonuçlar tutar:
  - 20³ kutuda 4 kenar r = 2 fillet: 8000 − 4·(4−π)·20 (1e-6);
  - açık yüzlü kutuda kabuk hacmi;
  - iki daireden LOFT ile kesik koni: πh(R²+Rr+r²)/3;
  - doğrusal SWEEP: alan × boy.

  Yarıçap kenardan büyükse fillet başarısız olur ve faultyEdges vurgulanır. Her sonuç su geçirmez ve geçerlidir. Her işlem tek geri alma adımıdır. İşçi zaman aşımı vardır.
- Test: `tests/brep-ops.test.js`.

**step-io**
- Kabul:
  - Kutu + silindir montajı STEP'e yazılıp geri okunduğunda ad, renk (1/255), yerleşim ve hacim (1e-9) aynıdır.
  - mm STEP m çizime 1000 kat ölçekle gelir.
  - Türkçe ürün adı `\X2\` gidiş-dönüşünden sağlam çıkar.
  - Bozuk dosyada Türkçe hata verilir.
  - FILE_SCHEMA doğrudur.
  - İptal sonrası çizim değişmez.
  - Ağ bağlantısı yapılmaz.
- Test: `tests/step-io.test.js`.

**brep-drawing-views**
- Kabul:
  - Silindirin ön görünüşünde 2 görünür çizgi + 2 siluet çıkar.
  - Üst görünüşte tek bir CIRCLE vardır (çokgen değil), yarıçapı 1e-9 içinde.
  - Delik kenarları HIDDEN katmanındadır.
  - 1. açı yerleşiminde üst görünüş önün altındadır.
  - Model değişmemişken GORUNUSGUNCELLE çizimde fark üretmez.
  - Kaynak silinince görünüş "kopuk" diye işaretlenir.
  - Kesin kesitte ARC çıkar ve tarama alanı πr² (1e-6).
  - Yalnız-ağ katılarda `src/hlr.js` kullanılır.
- Test: `tests/brep-hlr.test.js`.

### 3.9 Mobil

**pwa-kabuk**
- Kabul:
  - Varlıklar çekirdek/isteğe bağlı diye doğru sınıflanır.
  - İlk ziyarette indirilen ≈ 8 MB'ı geçmez (bugün ≈ 20 MB; ölçüm yöntemi belgede).
  - Güncelleme "Yeni sürüm hazır — yenile" bildirimiyle gelir, sessiz `skipWaiting` yoktur.
  - Manifestte `.vcad` file_handler vardır.
  - Electron SW kaydetmez (mevcut `!desktop` koşulu korunur).
- Test: `tests/pwa-plan.test.js`. Ayrıca Playwright'ta ilk ziyaretten sonra çevrimdışı açılış.

**pwa-dosya**
- Kabul:
  - Yetenek matrisine göre doğru arka uç seçilir (Electron / FSA / input+download / Web Share).
  - Chromium'da FSA "Kaydet" aynı dosyaya yazar.
  - iOS'ta Share sheet kullanılır.
  - Son dosyaların yerel kopyası yalnız rızayla tutulur (§6 K-M8).
- Test: `tests/platform-files.test.js`. Ayrıca iPhone ve Android'de elle Share denemesi.

**dokunmatik-kabuk**
- Kabul:
  - Alt sayfa durum makinesi 3 tutunma noktasıyla çalışır.
  - Dokunma hedefleri ≥ 44 px.
  - `env(safe-area-inset-*)` uygulanır.
  - VisualViewport ile klavye komut satırını örtmez.
  - Masaüstü ekran görüntüleri değişmez.
- Test: `tests/touch-sheet.test.js`. Ayrıca Playwright cihaz emülasyonu ekran görüntüleri.

**dokunmatik-jest**
- Kabul:
  - Sentetik işaretçi dizileriyle şunlar tanınır: tek dokunma, çift dokunma, uzun bas (500 ms, < 8 px), pinch, iptal ve kalem-parmak ayrımı.
  - Büyüteç parmağı kaldırınca yakalanan noktayı koyar.
  - Tek işaretçili alternatifler vardır (WCAG 2.5.1).
  - Mevcut editör testleri yeşil kalır.
- Test: `tests/touch-gestures.test.js`.

**dokunmatik-palet**
- Kabul: Türkçe normalizasyon (İ/ı, aksan) doğru çalışır. Sıralama tutarlıdır. İnceleme modunda yasak komutlar süzülür.
- Test: `tests/touch-palette.test.js`.

**mobil-bellek**
- Kabul:
  - Karar tablosu dosya boyutu, nesne tahmini ve cihaz bilgisinden üç kademeli uyarı ve düşük bellek profili üretir.
  - Ayrıştırma sonrası işçi sonlandırılır.
  - Gerçek iPhone ve orta sınıf Android ölçümleri `docs/features/mobil.md` dosyasına yazılır.
- Test: `tests/mobile-budget.test.js`.

**inceleme-modu**
- Kabul: Her komut izinli/yasak diye sınıflanmıştır, sınıflanmamış komut testi kırar. Engellenen commit belgeyi değiştirmez. Telefonda dosya açılınca mod kendiliğinden başlar.
- Test: `tests/review-mode.test.js`.

**inceleme-yorum**
- Kabul:
  - `.vcadnote` gidiş-dönüşü çalışır.
  - Birleştirme çatışmasında son yazan kazanır ve uyarı çıkar.
  - BCF 3.0 zorunlu alanları ve GUID doğrudur (başvuru aracıyla elle doğrulama).
  - Yazar adı yerelde kalır. Paket ya da BCF dışa aktarılırken "yazar adlarını kaldır" seçeneği sunulur ve dışa aktarma egress uyarısı gösterir.
- Test: `tests/review-notes.test.js`.

**mobil-e2e**
- Kabul:
  - Chromium Pixel projesi her PR'da çalışır. WebKit iPhone projesi gece koşar.
  - Senaryolar: manifest, çevrimdışı açılış, DXF açma, jestler, inceleme modunda ölçüm, yorum paketi dışa aktarma.
  - Fikstürler `os.tmpdir()` kullanır.
- Test: `tests/e2e/mobile/*.spec.js`.

---

## 4. Dürüst sınırlar ("kusursuz" yapılamayacak olanlar)

| Madde | Neden | Bunun yerine |
|---|---|---|
| **"Kusursuz" gerçek zamanlı ortak çalışma** | CRDT yalnız yakınsamayı garanti eder, anlamsal doğruluğu değil. Aynı polyline'ı, kısıt zincirini ya da pano yükünü eşzamanlı değiştiren iki kişiden birinin değişikliği ezilir (alan grubu LWW) ya da geçerli ama anlamsız bir sonuç çıkar. planegcs (kayan noktalı WASM) eşler arasında bit düzeyinde belirlenimci değildir. | Hedef şu: eşler yakınsar, veri kaybolmaz (ezilen değişiklik günlükte ve çatışma listesinde durur), çatışma gösterilir, yumuşak kilitle azaltılır. Seçilen model "yazar çözer" ve tek onarım kiracısıdır. Elektrik hesaplarında anlamsal birleşim (iki kişi aynı panoya yük ekler) yalnız uyarıyla yakalanır. |
| Ortak çalışmada ağ ve ölçek | GitHub Pages (HTTPS) web yapısı karışık içerik kuralı yüzünden `ws://` LAN aktarıcısına bağlanamaz. WebRTC Dalga 5'te. Kurumsal ağlarda istemci yalıtımı LAN modunu engeller. macOS Yerel Ağ izni ve Windows güvenlik duvarı istemleri kaçınılmaz. Linux'ta mDNS avahi ile çakışabilir (**doğrulanmalı**), elle IP girişi yedek yoldur. 100k+ varlıkta bellek ölçülmeden söz verilmez. 300k nesnelik çizim ortak oturumda pratikte açılmayabilir. 30 eklentinin `.vcad` docExt verisi `registerCollabField` ile katılmadıkça ayrışır. | Dalga 4: aynı makine + LAN (Electron). Web istemcisi Dalga 5'te WebRTC ile gelir. Ölçülen sınırlar `docs/features/collab.md`'de. Senkronize edilmeyen eklenti verisi arayüzde listelenir. AutoCAD kullanıcıları oturuma katılamaz. |
| Ortak çalışmada geri al | Geri al çok kullanıcılıda tek kullanıcılıdaki gibi davranmaz. Başkasının sonradan değiştirdiği nesnede geri alma atlanır. | "Yalnız kendi adımlarım" modeli ve açık bildirim (§6 K-C5). |
| AI ajanı sonuçları | Olasılıksaldır. Ajan yanlış nesne kümesi seçebilir, yanlış açıklayabilir. ≤ 14B yerel modellerde araç çağırma ve Türkçe kalite düşüktür. Electron'a model gömmek gerçekçi değil. | Otomatik uygulama yok. Önizleme, vurgu, onay ve tek geri alma adımı zorunlu. Mühendislik sayıları yalnız VoltCAD hesap modüllerinden gelir. Ajan çıktısı onaylı proje yerine geçmez. |
| AI ve gizlilik | Bulut sağlayıcıda veri makineden çıkar ve büyük olasılıkla yurt dışına gider (KVKK md. 9). Gizleme desen tabanlıdır, kaçırma olur. ZDR varsayılan değildir. Web'de anahtar tarayıcı belleğinde durur (XSS riski). Linux'ta safeStorage `basic_text`'e düşebilir. MCP'deki dış ajanın verisi o ajanın sağlayıcısına gider, VoltCAD bunu denetleyemez, yalnız rıza ister ve kaydeder. | Varsayılan kapalı. Rıza sağlayıcı + proje başına. "Gönderilecek veri" önizlemesi zorunlu. Yerel Ollama gizlilik dostu yol olarak sunulur. KVKK metnini hukukçu yazmalı. |
| Model ve protokol bakımı | Model kimlikleri, API kuralları ve MCP spesifikasyonu hızla değişir. MCP için mart/eylül döngüsü var, sıradaki hedef 2027-03-30. 2026-07-28 revizyonu oturum modelini değiştirdi. Cassette'ler eskir. | Model listesi çalışma anında çekilir. Ücretler koda gömülmez. MCP yüzeyi küçük tutulur. |
| Eklenti mağazası güvenliği | İmza yalnız "bu anahtarın sahibi yayımladı, sonradan değişmedi" der, zararsızlığı söylemez. Statik tarama gizli kötü niyeti yakalayamaz. Worker'da gerçek CPU/bellek kotası yoktur. read-drawing + network izni olan eklenti izinli kökene veri gönderebilir. Web'de güvenin kökü sitenin kendisidir. İptal bilgisi çevrimiçi denetim ister ve denetim varsayılan olarak kapalıdır. | İnsan incelemesi şart. Tek geliştirici için bu darboğaz bilinçli olarak yavaş büyüme demektir. Uyarı, ağ günlüğü ve "her seferinde sor" var. Ödeme, yorum ve puan yok. Kök anahtar 2/3 eşik ve donanım anahtarı ister (§6 K-S6). |
| "Bulut render" ile "dosya makinede kalır" ilkesi | Render eden makine düz geometriyi görmek zorundadır, uçtan uca şifreli render yoktur. Çok kiracılı VoltCAD render hizmeti sunucu, maliyet, VERBİS ve destek yükü getirir. Kullanıcının "bulutta render" isteği bu dalgada yalnız kendi düğümü olarak karşılanır. | Yerel Blender + paket. "Bulut" yalnız kullanıcının sahip olduğu düğümdür, açık rıza ve veri azaltma ile kullanılır. Blender bpy API'si sürümler arasında değişir. Yalnız 5.2 LTS resmî olarak desteklenir (destek 2028-07'ye kadar). |
| Render hesap değildir | Görseller EN 12464-1 uygunluğunu kanıtlamaz. IES dağılımı motorlarda yaklaşık kalabilir. Mimari altlık çoğu zaman 2B olduğu için "güzel render" ancak 3B modellenmiş projelerde anlamlıdır. | "Görselleştirme — fotometrik hesap değildir" etiketi. Hesap değerleri `photometry`/`radiosity`/`dl-*` motorlarından gelir. |
| Tam B-rep | Kullanıcının istediği "tam B-rep" bu dalgada parametrik özellik ağacı olmadan gelir. Topolojik adlandırma çözülmüş bir problem değil, özellik ağacı bu yüzden Dalga 5'e kaldı. Ek sınırlar: <ul><li>Fillet/offset/kabuk hataları OCCT'nin kendi sınırıdır.</li><li>DWG'ye kesin katı yazılamaz (açık kaynak ACIS SAT yazıcısı yok). DWG içi ACIS B-rep'e çevrilemez.</li><li>IGES occt-wasm'da yok.</li><li>wasm32 bellek sınırı (~2–4 GB, tarayıcıya bağlı) yüzlerce MB'lık montajları açtırmayabilir.</li><li>occt-wasm'ın arkasında tek bir geliştirici var.</li><li>Web'de ilk kullanımda ≈ 4,5 MB brotli iner (gzip boyutu **doğrulanmalı**).</li><li>Safari 17.2'den eskiler açamaz (**doğrulanmalı**).</li></ul> | İnce adaptör (`src/brep/runtime.js`) ve sabit sürüm. Plan B replicad-opencascadejs. AutoCAD'e POLYFACE ağ gider, kayıpsız saklama `.vcad` ve STEP'te. Hata olursa kenar vurgusu ve küçük yarıçap önerisi. Sınıf-A yüzey, montaj kısıtı ve sac açınımı kapsam dışı. |
| Yol aydınlatması | Paket sertifikalı değildir ve DIALux/Relux eşdeğeri değildir. EN 13201 ve CIE 140/144 metinleri telifli. Şu bağıntı ayrıntıları **doğrulanmalı**: gözlemci adımları, fTI 20° perdeleme ve akı/MF kuralı, REI genişliği, enine aralık, hesaba katılan armatür sayısı, r-tablosu sınır dışı kuralı. prEN 13201-2/-3:2026 henüz son EN değil. r-tabloları dağıtılamaz, kullanıcı vermezse M sınıfı hesaplanamaz. Hesap yalnız kuru yol ve doğrudan bileşen içindir. Kamuya açık ücretsiz bir çözülmüş örnek bulunamadı. KGM'nin kamuya açık şartnamesi de bulunamadı (**doğrulanmalı**). | Analitik değişmezler (Lambert L = ρEh/π vb.). CIE 140 koşucusu kullanıcı verisiyle çalışır. Sonuçta baskı/sürüm alanı ve "tasarım yardımıdır, TEDAŞ onayı ya da kabul ölçümü yerine geçmez" notu yer alır. |
| Gün ışığı | Yöntem Lambert yüzey + radyozite + DC'dir. Aynasal yansıma, BSDF, lamel açısal geçirgenliği ve spektral/melanopik hesap yok. Gerçek DGP yok (Dalga 5), EN 17037 kamaşma ölçütü tam karşılanamaz. CIE 171 verisi depoda yok. EN 15193-1 FD,S tabloları ve EN 17037 eşikleri birincil kaynaktan doğrulanmadı. EN 17037 revizyonu hazırlanıyor. LM-83 metrikleri 35°–55° enlemleri için geliştirildi. Web'de büyük katlarda yıllık hesap dakikalar sürer. | `kullanici_dogruladi:false` kalıbı sürdürülür. Rapora "tahmini hesap, EN 17037 belgelendirmesi yerine geçmez" notu konur. Nokta ve bölüt üst sınırları uygulanır. Radiance yalnız isteğe bağlı karşılaştırma aracıdır. |
| Mobil | Telefonda tam düzenleme kapsam dışı: hassas çizim, DWG yazma, katı işlemleri, radyozite, ağ hesabı, worker eklentileri. iOS'ta File System Access, file_handlers, share_target ve beforeinstallprompt yok, dosya her zaman kopya olarak açılır. iOS'ta bellek sınırı sabit değil, sistem süreci sonlandırır. 300k nesnelik çizim telefonda açılmayabilir. Çevrimdışı kullanım ilk çevrimiçi ziyaretten sonra mümkündür. CI'daki WebKit gerçek iPhone'un yerini tutmaz. App Store dağıtımı GPL açısından risklidir. | Telefon görüntüleme, ölçme ve yorum içindir. Büyük dosyada uyarı verilir ve masaüstü önerilir. `.vcadview` ve tembel yükleme Dalga 5'te. Gerçek cihaz testi yapılır (§6 K-M7). |
| Platformlar arası paketleme | İmzasız macOS paketi Gatekeeper uyarısı verir. Notarization için ücretli Apple Developer hesabı gerekir. Linux'ta safeStorage, WebGPU ve mDNS davranışı dağıtıma göre değişir. AppImage'da `asarUnpack` yolları ve flatpak Blender'ı ayrıca sınanmalı. | P0'da imza kararı (ürün kararı). Üç işletim sisteminde CI ve paketlenmiş uygulamada duman testleri. |
| Hukuki metinler | KVKK aydınlatma/rıza metinleri (ortak çalışma, AI, MCP, mağaza, render) geliştirici ya da AI tarafından geçerli biçimde yazılamaz. | Şablon metin yazılır, hukukçu gözden geçirir (§6 K-P3). |

---

## 5. Lisans notları

Genel kural (GEN §6): GPL-3.0-or-later ile uyumlu olmayan kod gömülmez. Şunlar kullanılmaz:

- AGPL: xeokit, Chili3D, PrusaSlicer, Ladybug/honeybee-radiance, Rust `eulumdat` 0.7+;
- yalnız GPL-2: LibreCAD, CalculiX gömülü;
- tescilli üretici verisi.

Her yeni bağımlılık `package.json`'da tam sabitlenir. LICENSE dosyası açılıp NOTICE/THIRD_PARTY'ye eklenir. "Doğrulandı" işaretli sürüm ve lisanslar 2026-12-13'te npm kayıt API'sinden okundu.

| Bileşen | Sürüm (2026-12-13) | Lisans | GPL-3 ile | Not |
|---|---|---|---|---|
| yjs / lib0 | 13.6.33 / 0.2.121 | MIT | Uyumlu | Doğrulandı. Yjs 14 (`@y/y`) RC aşamasında. v13↔v14 güncelleme biçimi uyumu tek kaynaklı (**doğrulanmalı**). Adaptörün arkasında tutulur. |
| y-protocols | 1.0.7 | MIT | Uyumlu | İsteğe bağlı. Doğrulandı (eş bağımlılık `yjs ^13`). |
| ws | 8.23.2 | MIT | Uyumlu | Doğrulandı. Ana süreçte kullanılır, paketleme P0'a bağlı. |
| bonjour-service | 1.4.4 | MIT | Uyumlu | İsteğe bağlı mDNS. Doğrulandı. |
| qrcode-generator | 2.0.4 | MIT | Uyumlu | İsteğe bağlı. Doğrulandı. |
| fractional-indexing | 4.0.0 | CC0-1.0 | Uyumlu | Alternatif. Doğrulandı. |
| y-webrtc, simple-peer, y-indexeddb | 10.3.0 / 9.11.1 / 9.0.12 | MIT | Uyumlu | 2023'ten beri yayımlanmıyor. Kullanılmaz. |
| @hocuspocus/server, @y/websocket-server | 4.10.0 / 0.1.5 | MIT | Uyumlu | Uçtan uca şifrelemeyle bağdaşmıyor ya da Yjs 14 ön sürümüne bağlı. Kullanılmaz. |
| @anthropic-ai/sdk | 1.20.0 | Apache-2.0 | Tek yönlü uyumlu (GPL-3 içine alınabilir) | Doğrulandı. Eş bağımlılık zod. NOTICE korunur. Tarayıcıdan doğrudan erişim (CORS) davranışı **doğrulanmalı**. SDK'sız `fetch` alternatifi önerilir. |
| @modelcontextprotocol/sdk | 1.32.2 | MIT | Uyumlu | Doğrulandı. Önerilmez (zod, @cfworker/json-schema ve HTTP çatısı getirir). Elle JSON-RPC yazılır (§6 K-A7). |
| occt-wasm | 5.27.0 | `(MIT OR Apache-2.0) AND LGPL-2.1-only WITH OCCT-exception-1.0` | Uyumlu (LGPL-2.1 §3 ile GPL-2-or-later'a, dolayısıyla GPL-3'e dönüştürülebilir) | Doğrulandı. WASM ayrı ve değiştirilebilir dosya olarak `public/wasm/occt/`'te durur, Electron'da `asarUnpack` yapılır (LGPL §6). Paketteki SOURCE.txt + LGPL metni + yeniden derleme talimatı korunur. comlink 4.4.2 (Apache-2.0) bağımlılık olarak kurulur ama kullanılmaz. Lisans dosyası **doğrulanmalı**. |
| replicad-opencascadejs (Plan B) | 1.2.1 | LGPL-2.1-only | Uyumlu | Doğrulandı. Pakette kaynak teklifi dosyası görülmedi (**doğrulanmalı**). |
| occt-import-js (yalnız IGES gerekirse) | 0.0.23 | LGPL-2.1 | Uyumlu | Son sürümü 2024-12. Bu dalgada kullanılmaz. |
| opencascade.js | 1.1.1 / 2.0.0-beta | LGPL-2.1 | — | 2023'ten beri durgun. Aday değil. |
| planegcs (`@salusoft89/planegcs`) | 1.3.0 (mevcut) | npm alanı: LGPL-2.0-or-later | Uyumlu | Doğrulandı. GEN §6'daki 2.0+/2.1 tutarsızlığı npm alanıyla netleşti. Depodaki LICENSE dosyasıyla eşleşmesi **doğrulanmalı**. |
| @noble/ed25519 | 3.3.0 | MIT | Uyumlu | Doğrulandı. Yalnız WebCrypto Ed25519 yoksa yedek doğrulayıcı. |
| tuf-js | 4.x/5.x | MIT | Uyumlu | Kullanılmaz (Node odaklı). Sürüm **doğrulanmalı**. |
| three (+ examples/jsm) | 0.187.0 (mevcut) | MIT | Uyumlu | RoomEnvironment, PMREMGenerator, GTAOPass, GLTFLoader, EXRLoader, Sky. |
| fflate | three ile gelen `examples/jsm/libs/fflate.module.js` (mevcut) | MIT | Uyumlu | Zip yazma/okuma (`src/export3d.js`, `src/catalog-import.js`). |
| Electron | 39.x (mevcut) → P0'da desteklenen sürüm (npm `latest` 45.7.0) | MIT | Uyumlu | 39 destek dışı. P0 yükseltmesi zorunlu. |
| vite-plugin-pwa | 2.0.0 | MIT | Uyumlu | Doğrulandı, vite 8'i destekliyor. Kullanılmaz (mevcut SW korunur). |
| Blender | 5.2 LTS (2026-07-14; destek 2028-07) | GPL-2.0-or-later | Dış program, gömülmez | Doğrulandı. `voltcad_render.py` GPL-3.0-or-later. bpy ile birlikte çalışması "GPL-2-or-later" sayesinde uyumlu. Dockerfile Blender'ı resmî arşivden indirir ve SHA-256 doğrular. VoltCAD Blender dağıtmaz. glTF içe aktarıcının KHR desteği ve 5.2 düğüm adları **doğrulanmalı**. |
| Radiance | 6.x (6.0 Temmuz 2025, **doğrulanmalı**) | Radiance Software License v2.0 (BSD benzeri + ad/onay maddesi + geliştirmeleri lisanslama maddesi) | Yalnız harici süreç olarak çağrılır | Gömülmez, bağlanmaz, dağıtılmaz. Kod kopyalanmaz. gendaylit/genskyvec yalnız kavram ve karşılaştırma içindir. |
| three-gpu-pathtracer / three-mesh-bvh | 0.0.31 / 0.10.1 | MIT | Uyumlu | Dalga 5'e taşındı (§1.2). Eş bağımlılıklar react ve @react-three/fiber (npm bildirimi; isteğe bağlı olup olmadığı **doğrulanmalı**). |
| @playwright/test | 1.66.0 | Apache-2.0 | Uyumlu (yalnız geliştirme) | Doğrulandı. Pakete girmez. |
| browser-fs-access | 0.39.0 | Apache-2.0 | Uyumlu | Doğrulandı. İsteğe bağlı, kendi ~200 satırımız önerilir. |
| Caddy | sürüm **doğrulanmalı** | Apache-2.0 | — | Yalnız belgede örnek. |

Veri ve standart metinleri:

- **Telifli tablo ve metinler.** CIE r-tabloları (R1–R4, C1–C2, N1–N4), CIE 140:2019 test verisi, CIE 171:2006 test durumları ve EN 13201 / EN 17037 / EN 15193-1 / ISO 15469 tablo ve metinleri telifli. Depoya yalnız şema, `null` şablon ya da kullanıcı doğrulamalı sayı (`dogrulandi:false`) girer. ISO 15469 gök katsayılarının dağıtımı §6 K-G1'e bağlı.
- **TEDAŞ Usul ve Esaslar (Ağustos 2022)** bir kamu şirketi düzenlemesidir. Resmî Gazete'de yayımlanmadığı için FSEK md. 31 kapsamında olup olmadığı **doğrulanmalı**. Gönderim §6 K-Y2'ye bağlı.
- **BRE yayınları** (Digest 309/310, BR 209): yalnız formül yapısı kullanılır, çizelgeler kopyalanmaz.
- **İklim verisi** (EPW, TurTMY, PVGIS) ve **doku kütüphaneleri** (ambientCG / Poly Haven CC0, koşullar **doğrulanmalı**) dağıtılmaz, kullanıcı getirir.
- **RAL renkleri:** resmî veri lisanslı olabilir. Yalnız "yaklaşık" etiketli sRGB değeri kullanılır.
- **buildingSMART BCF XSD:** yalnız test başvurusu olarak kullanılır (lisans **doğrulanmalı**). IDS şeması (CC BY-ND) değiştirilmez.
- **Eklentiler:** worker/postMessage ayrımı, eklentinin GPL "türetilmiş eser" sayılıp sayılmadığını kesinleştirmez (FSF eklenti SSS'i gri alan bırakır). Katalog politikası GPL uyumlu açık kaynak lisanslarla sınırlanmalı (§6 K-S3). Lisans anahtarı ya da DRM GPL-3 §3 ruhuna ters düşer, eklenmez.
- **App Store:** FSF'ye göre App Store koşulları GPL ile bağdaşmaz. libredwg gibi üçüncü taraf GPL kodunu yeniden lisanslayamayız. iOS'ta dağıtım yalnız PWA olarak yapılır.

---

## 6. Kullanıcıdan beklenen kararlar

Her maddede önerilen seçenek **kalın** yazılı. Kararı bekleyen birimler parantez içinde.

### Platform (P0)

- **K-X1 macOS imzalama ve notarization.** Apple Developer hesabı alınacak mı, yoksa ilk sürümler imzasız mı dağıtılacak (Gatekeeper uyarısıyla)? (p0-mac-linux-pack)
- **K-X2 Ana süreç bağımlılıkları.** `electron/` için paketleme adımı mı (**önerilen**), yoksa `build.files` içinde dar bir `node_modules` istisnası mı? (p0-mac-linux-pack, collab-lan-host, store-electron)
- **K-X3 Electron hedef sürümü ve yükseltme sıklığı.** **Desteklenen en yeni ana sürüm; her dalga başında yükseltme.**

### Gizlilik ve genel

- **K-P1 Ürün ilkesinin genişletilmesi.** "Dosyalar makinede kalır" ilkesi, hedef başına açık rıza + önizleme + uçtan uca şifreleme şartıyla şunlara genişletilsin mi: LAN/P2P paylaşımı, bulut LLM, MCP, katalog isteği ve kendi barındırılan render düğümü? **Evet, ama hepsi varsayılan kapalı ve tek çıkış kapısından geçsin.** (egress-gate ve ağ kullanan bütün birimler)
- **K-P2 CSP daraltma.** `connect-src https:` yerine adlı izin listesine geçilsin mi? Geçilirse bugün çıkış yapan özelliklerin envanteri onaylanmalı: eklenti ağ vekili, `?file=` uzaktan yükleme ve olası diğerleri. **Evet, önce envanter. `?file=` yalnız aynı köken ya da kullanıcı onayıyla.** (egress-gate)
- **K-P3 Hukuki gözden geçirme.** KVKK aydınlatma/rıza metinlerini kim yazıp onaylayacak? Kendi sunucusunu işleten kurumlar için "veri sorumlusu" rehberi eklensin mi? **Şablonu geliştirici yazsın, hukukçu onaylasın, rehber eklensin.** (collab-session-ui, agent-keys-privacy, mcp-server, store-ui, render-selfhost-runner)
- **K-P4 Denetim kaydının saklama süresi.** **90 gün, kullanıcı değiştirebilir ve silebilir.** (egress-gate)

### Yol aydınlatması

- **K-Y1 r-tabloları.** (a) Yalnız kullanıcı içe aktarır. (b) Lisansla dağıtılır. (c) Tablo yoksa yalnız C/P sınıfları çalışır. **a + c.** (road-rtable, road-ext)
- **K-Y2 TEDAŞ 2022 profili.** Kaynak gösterilerek `dogrulandi:false` ile programla birlikte mi gelsin, yoksa boş şablon mu kalsın? Hukuki görüş gerekebilir. (road-rules)
- **K-Y3 Hedef standart baskısı.** 2015 mi, prEN 2026 mı, ikisi birden mi? **İkisi birden, sürüm alanıyla.**
- **K-Y4 CIE 140:2019 test verisi satın alınsın mı?** Parıltı yöntemi için tek ciddi kıyas kaynağı bu (fiyat ve lisans **doğrulanmalı**). (road-validation)
- **K-Y5 Öncelik ve kapsam.** TEDAŞ/belediye/OSB projeleri hedef pazar mı? Bu planda tam paket var (61 g). Asgari paketle (≈ 35 g: model, rtable, luminance, ti-rei, illum, rules, ext) yetinilsin mi?
- **K-Y6 Kapsam dışı onayı.** Islak yol, tünel, virajda/kavşakta parıltı, uyarlanabilir aydınlatma ve EN 13201-4 ölçümü Dalga 5'e bırakılsın mı? **Evet.**
- **K-Y7 Besleme gerilim düşümü sınırının kaynağı.** TEDAŞ şartnamesi mi, Elektrik İç Tesisleri Yönetmeliği mi, proje kabulü mü? (road-feeder)

### Gün ışığı

- **K-G0 Tema bu dalgada kalsın mı?** Kullanıcının listesinde yok, D3P'den devralındı. **Kalsın, ama efor kısılırken ilk kesilsin (§7).**
- **K-G1 Sayısal tablolar.** ISO 15469 gök katsayıları, EN 15193-1 FD,S ve EN 17037 eşikleri JSON olarak "doğrulanmalı" bayrağıyla mı gelsin, yoksa yalnız kullanıcının yüklediği tabloyla mı çalışılsın? (dl-sky, dl-en17037, dl-control-leni)
- **K-G2 Ev,d,med kaynağı.** Yalnız kullanıcının EPW'si mi, yoksa 81 il için ABMYO 2023 değerleri atıfla elle mi girilsin (lisans **doğrulanmalı**)? **Önerilen: EPW, il değeri elle girilebilir.**
- **K-G3 Varsayılan bölütleme.** **MF1 (145 parça, web/mobil); MF2 isteğe bağlı.** Güneş için MF4 güneş bölütleri mi, saatlik tam güneş ışını mı?
- **K-G4 Birinci sınıf metrikler ve adlandırma.** LM-83 sDA/ASE için "LEED uyumlu" iddiası yapılacak mı? **Önerilen: hayır, "LM-83 yöntemiyle".** UDI eşikleri 100/300/3000 mü, 100/2000 mi?
- **K-G5 Kamaşma.** DGPs ile yetinilip gerçek DGP Dalga 5'e mi bırakılsın? **Evet.**
- **K-G6 EPW aydınlık alanları.** `src/pv/weather.js`'e küçük ek mi yapılsın, ayrı okuyucu `src/daylight/epwillum.js` mi yazılsın? **Ayrı okuyucu.**
- **K-G7 Dış engel kaynağı.** Yalnız ufuk profili + 2½B bloklar mı, kernel3d katıları ve IFC kütleleri de mi (+3–5 g)?
- **K-G8 FD aktarımı.** Hesaplanan FD lightenergy bölgesine otomatik mi yazılsın, öneri olarak mı aktarılsın? **Öneri + onay.**
- **K-G9 Radiance karşılaştırma betiği ve toleranslar.** Ortalama DF ±%10, nokta RMS ±%20 kabul edilsin mi? Sorumluluk notunun metni ne olsun?

### Yapay zekâ

- **K-A1 Bulut LLM izni ve rıza kapsamı.** **Varsayılan kapalı. Rıza sağlayıcı + proje başına. Kullanıcı kendi anahtarını getirir. Yerel Ollama rızasız.**
- **K-A2 Varsayılan sağlayıcı/model.** Varsayılan sabit bir model mi olsun (ör. `claude-opus-5-5`, daha ucuz bir Sonnet/Haiku), yoksa seçim Models API listesinden kullanıcıya mı bırakılsın? Model kimlikleri ve fiyatlar koda gömülmez. Effort düzeyi ne olsun?
- **K-A3 Web derlemesinde ajan.** Anahtar tarayıcıda durur, CSP'ye localhost Ollama eklenir. Yoksa ajan yalnız masaüstünde mi olsun?
- **K-A4 `render_view`.** Görünüm görüntüsü modele gönderilebilsin mi? **Ayrı rızayla, varsayılan kapalı.**
- **K-A5 `propose_lisp`.** Korumalı LISP üretimi açılsın mı, yalnız tipli İşlem API araçları mı kalsın?
- **K-A6 MCP yazma araçları.** Yalnız okuma mı, onaylı öneri de mi? Taşıma yalnız HTTP mi, HTTP + stdio köprüsü mü?
- **K-A7 MCP uygulaması.** SDK mı, bağımlılıksız elle JSON-RPC mi? **Elle JSON-RPC.**
- **K-A8 Gizleme kurallarının varsayılan listesi** ve KVKK metninin onayı (K-P3 ile birlikte).
- **K-A9 Eklentiler ajan aracı ekleyebilsin mi?** Yeni `agent-tools` izni yalnız imzalı eklentilere mi açık olsun? (K-S kararlarıyla birlikte)
- **K-A10 Bütçe.** Oturum başına token/TL sınırı zorunlu mu? Ücret tablosunun kaynağı ne olacak?

### Ortak çalışma

- **K-C1 Kendi barındırılan sunucu (Dalga 5) yapılacak mı, yoksa yalnız LAN/P2P ile mi sınırlı kalınacak?**
- **K-C2 Varsayılan ağ yapılandırması.** STUN/TURN/sinyal sunucusu olmadan mı gelsin (**önerilen**), yoksa genel bir STUN isteğe bağlı listede mi sunulsun?
- **K-C3 Çakışma politikası.** **Alan grubu LWW + yumuşak kilit.** Pano ve devre nesneleri için sert kilit istenir mi?
- **K-C4 CRDT kütüphanesi.** **Yjs 13**, ya da Loro. Yjs 14'e geçiş zamanlaması ne olsun?
- **K-C5 Geri al semantiği.** "Yalnız kendi adımlarım" kabul edilebilir mi? **Evet.**
- **K-C6 Yetki modeli.** İlk sürümde "oda anahtarını bilen düzenleyicidir" yeterli mi? **Evet; roller Dalga 5'te.**
- **K-C7 İlk sürümde senkronize edilecek eklenti verileri.** 30 docExt kullanıcısından öncelikliler hangileri: devre/pano, BOQ, aydınlatma hesap ayarları?
- **K-C8 Web/mobil istemci rolü.** Tam düzenleyici mi, izleyici/yorumcu mu (Dalga 5 WebRTC ile)?
- **K-C9 Görünen ad.** **Varsayılan takma ad; gerçek ad isteğe bağlı.**

### Eklenti mağazası

- **K-S1 Katalog deposunun sahibi, adı, alan adı.** Pages mi, özel alan adı mı?
- **K-S2 Gönderim politikası.** Herkese açık PR mı, davetli yayımcı mı? İnsan incelemesi her zaman mı, yalnız yüksek riskte mi? **Davetli yayımcı + her zaman inceleme.**
- **K-S3 Lisans politikası.** **Yalnız GPL uyumlu ve kaynak deposu herkese açık.** Kapalı kaynaklı ücretsiz eklenti olabilir mi?
- **K-S4 `network` izni.** read-drawing + network birleşimi için kural ne olsun: yasak mı, gerekçe + inceleme mi, her seferinde sor mu?
- **K-S5 Çevrimiçi katalog denetimi.** **Varsayılan kapalı. Otomatik güncelleme yok, yalnız bildirim.**
- **K-S6 Kök anahtar saklama.** Donanım anahtarı alınacak mı? Eşik 1/1 mi, 2/3 mü? Yedeği kim tutacak?
- **K-S7 Web derlemesinde mağaza.** Açık mı olsun? CSP mağaza kökeniyle daraltılsın mı?
- **K-S8 Diğer konular.** iframe paneller (Dalga 5), kurumsal katalog kökü, "funding" bağlantısı, doğrulanmış yayımcı rozeti.

### Render

- **K-R1 "Bulut render"ın tanımı.** **(A) Yerel Blender + kullanıcının kendi barındırdığı düğüm, VoltCAD sunucusu yok.** (B) Yalnız paket, ağ yok. (C) VoltCAD'in işlettiği hizmet; önerilmez. render-selfhost-runner (12 g) yalnız (A) seçilirse yapılır.
- **K-R2 Desteklenecek Blender sürümleri.** Yalnız 5.2 LTS mi? Blender'lı ayrı CI işi (≈ 300 MB indirme, elle tetik) kabul edilir mi?
- **K-R3 Varsayılan malzeme kütüphanesi.** Dokusuz mu kalsın, birkaç MB'lık CC0 doku seti mi eklensin? RAL "yaklaşık" etiketiyle sunulabilir mi?
- **K-R4 Render görselleri aydınlatma raporuna girsin mi?** (Dalga 5 toplu render ile)
- **K-R5 three r188 / WebGPU yol izleyici.** Dalga 5'te ne zaman ele alınsın? Linux'ta `--enable-unsafe-webgpu` denensin mi?

### B-rep

- **K-B1 Arka uç.** **occt-wasm 5.27.0** mı, replicad-opencascadejs 1.2.1 mi?
- **K-B2 Dağıtım.** OCCT WASM kuruluma gömülsün mü (+≈ 21,5 MB ham), yoksa imzalı isteğe bağlı eklenti olarak ilk kullanımda onayla mı indirilsin?
- **K-B3 Web'de B-rep.** "≈ 5 MB modül indirilecek" onayıyla etkin olsun mu?
- **K-B4 VSOLID modeli.** **Mevcut VSOLID'e isteğe bağlı `brep` alanı** mı, ayrı `VBREP` türü mü?
- **K-B5 STEP varsayılanları.** Şema AP214 mü, AP242 mi? Birim mm mi, m mi? Üretici modelleri blok + INSERT mi, düz katı mı?
- **K-B6 Karışık boolean politikası.** B-rep düşürülsün mü (**önerilen, bildirimle**), yoksa ağ yüzlü B-rep'e mi çevrilsin?
- **K-B7 Teknik resim.** **1. açı (ISO E).** Kesin HLR varsayılan mı olsun, isteğe bağlı mı?
- **K-B8 Özellik ağacı (Dalga 5) kapsamı ve TNP politikası.** **Doğrusal ağaç; belirsiz eşleşmeyi her zaman "kopuk" işaretle.**

### Mobil

- **K-M1 Telefon her zaman salt okunur inceleme modunda mı açılsın?** Tablette "düzenlemeye geç" düğmesi olsun mu?
- **K-M2 Jestler.** İki parmakla dokunma "geri al" olsun mu? Çift dokunma yakınlaştırsın mı, sığdırsın mı?
- **K-M3 Capacitor (Dalga 5).** Hiç yapılmasın mı, yalnız Android mi, iOS da mı (hukuki risk)? Ayrı depo mu? Mağaza hesap ücretleri kabul mü?
- **K-M4 BCF 3.0 ilk sürümde olsun mu, `.vcadnote` yeterli mi?** **İkisi birden (birim zaten içeriyor).**
- **K-M5 `.vcadview` biçimi (Dalga 5) benimsensin mi?**
- **K-M6 Tembel yükleme (Dalga 5) için "sessiz pencere" ne zaman açılsın?**
- **K-M7 Gerçek cihaz testi.** Ücretli cihaz bulutu mu, kendi telefonlarla elle mi?
- **K-M8 Son dosyaların yerel kopyası.** **Yalnız açık rızayla (KVKK).**

---


### Kullanıcının verdiği kararlar (2026-12-13)

- **K-A1/K-A2 Yapay zekâ sağlayıcısı:** Claude **ve** OpenAI uyumlu uç noktalar (ör. Azure, yerel sunucular) desteklenir; yerel Ollama da. Model kimlikleri koda gömülmez, kullanıcı listeden seçer. Kullanıcı kendi anahtarını getirir; bulut kullanımı varsayılan kapalı, sağlayıcı + proje başına rızayla açılır.
- **K-C1 Ortak çalışma:** Bu dalgada aynı makine ve LAN; kendi barındırılan GPL sunucu Dalga 5'te değerlendirilir.
- **K-R1 Bulutta render:** (A) Yerel Blender + kullanıcının kendi barındırdığı render düğümü; VoltCAD'in işlettiği hizmet yok. render-selfhost-runner yapılır.
- **K-B2 B-rep dağıtımı:** OCCT WASM kuruluma gömülmez; ilk kullanımda onayla indirilen imzalı modül (web'de de aynı).
- Diğer kararlarda bu belgedeki **kalın** önerilen seçenekler uygulanır; kullanıcı aksini söylerse değiştirilir.

---

## 7. Toplam efor

| Tema | 4A | 4B | 4C | 4D | 4E | 4F | Toplam | Önceki tahmin |
|---|---|---|---|---|---|---|---|---|
| Ortak altyapı (egress-gate) | 6 | — | — | — | — | — | **6** | — |
| Yol aydınlatması | 12 | 11 | 11 | 18 | 9 | — | **61** | 20 g (DR 2f, D3P) |
| Gün ışığı | 6 | 12 | 22 | 21 | 7 | 6 | **74** | ≈ 70 g (D3P §1.2) |
| AI ajanı + MCP | 8 | 16 | 13 | 18 | — | — | **55** | 10 + 4 g (GEN D3/D4) |
| Ortak çalışma (A kademesi) | 9 | 16 | 21 | 20 | 8 | — | **74** | 25 g (GEN D5-2, yalnız çekirdek) |
| Eklenti mağazası | 5 | 6 | 10 | 18 | 7 | 3 | **49** | 15 g (GEN D5-4) |
| Render | 5 | 11 | 4 | 8 | 6 | 12* | **46** | 5 + 7 + 15 g (GEN D4, D5-5) |
| B-rep | 7 | 6 | 28 | 12 | — | — | **53** | 20 + 8 g (GEN D4) |
| Mobil | 8 | 17 | 19 | 12 | — | — | **56** | 8 + 8 g (GEN D4) |
| **Kademe toplamı** | **66** | **95** | **128** | **127** | **37** | **21** | **474** | |
| Birim sayısı | 11 | 16 | 21 | 19 | 6 | 3 | **76** | |

\* render-selfhost-runner isteğe bağlıdır (§6 K-R1). K-R1 "B" seçilirse toplam 462 g olur.

P0 ön koşul hattı (≈ 11 g, §0.1) bu toplama dahil değildir ve 4A'dan önce biter.

**Takvim.** Kademeler sırayla açılır. Her kademenin süresi en uzun biriminin süresidir. Kritik yol:

| Kademe | En uzun birim | Süre |
|---|---|---|
| P0 | p0-mac-linux-pack | 4 g |
| 4A | collab-model | 9 g |
| 4B | collab-binding | 10 g |
| 4C | dl-skyrad, brep-drawing-views | 10 g |
| 4D | brep-modeling-ops | 12 g |
| 4E | collab-lan-host | 8 g |
| 4F | render-selfhost-runner (o olmadan dl-control-leni, 6 g) | 12 g |
| **Toplam** | | **≈ 65 iş günü (o olmadan ≈ 59)** |

Kritik yol, sınırsız paralellik varsayan alt sınırdır. Pratikte tek geliştirici + 5–6 paralel AI ajanıyla süre ≈ (474 + 11) / 5,5 ≈ 88 iş günüdür (≈ 18–20 takvim haftası). Darboğaz, birleştirme ve gözden geçirmenin tek kişide toplanmasıdır. Buna gerçek cihaz/GPU elle testleri ve üç işletim sisteminde paketlenmiş uygulama duman testleri de eklenir. Bu yüzden takvim tahmini **doğrulanmalı** sayılmalı ve 4B sonunda gerçekleşen hıza göre yenilenmelidir. En uzun bağımlılık zinciri gün ışığındadır: dl-sky → dl-df-splitflux → dl-ui/dl-shading → dl-dc → dl-annual → dl-control-leni (6 kademe).

**Dalga 5'e taşınanlar:** ≈ 135 g (§1.2). Toplam araştırma kapsamı ≈ 609 g, bunun ≈ %78'i bu dalgada.

**Efor kısılacaksa önerilen kesme sırası** (her satır öncekilere eklenir). İlke: önce kullanıcının istemediği iş, sonra istenen temaların çevre birimleri kesilir. İstenen yedi temanın çekirdeği korunur.

| Sıra | Kesilen | Gün | Kalan toplam |
|---|---|---|---|
| 1 | render-selfhost-runner (K-R1 "B"). Not: "bulutta render" isteği o zaman yalnız paket olarak karşılanır, kullanıcıya bildirilmeli. | −12 | 462 |
| 2 | Gün ışığı yıllık zinciri: dl-dc, dl-annual, dl-control-leni. DF + EN 17037 Yöntem 1 kalır. dl-dc gidince radyoziteli DF'nin arayüz bağlantısı dl-validation'a geçer (+0,5 g, ihmal edildi). | −21 | 441 |
| 3 | Yol tam paketinden asgari pakete inme: road-optimize, road-report, road-feeder, road-junction, road-energy, road-validation | −26 | 415 |
| 4 | Mağaza: store-web, plugin-sandbox-hardening | −8 | 407 |
| 5 | Gün ışığının geri kalanını Dalga 5'e taşıma: dl-climate, dl-df-splitflux, dl-shading, dl-skyrad, dl-ui, dl-en17037, dl-validation. dl-sky kalır, çünkü render-gltf-blender-bundle ona bağlı. | −47 | 360 |

Kesme listesinin dışında tutulması gerekenler, kullanıcının önceliklerine göre şunlardır:

- yol hesap çekirdeği (asgari paket);
- AI ajanı ve MCP;
- ortak çalışmanın LAN dahil A kademesi;
- mağazanın masaüstü çekirdeği;
- B-rep çekirdeği + STEP + kesin görünüş;
- mobil inceleme modu;
- egress-gate.

LAN aktarıcısının kesilmesi önerilmez: o olmadan "gerçek zamanlı ortak çalışma" yalnız aynı makinede kalır ve istek karşılanmamış olur.

Kaynaklar (web doğrulaması, 2026-12-13): npm kayıt API'si (`registry.npmjs.org/<paket>/latest`); [MCP 2026-07-28 spesifikasyonu](https://modelcontextprotocol.io/specification/2026-07-28/index.md), [MCP blog 2026-07-28](https://blog.modelcontextprotocol.io/posts/2026-07-28/), [Microsoft MCP güvenlik rehberi – yenilikler](https://microsoft.github.io/mcp-azure-security-guide/whats-new/); [Blender 5.2 LTS](https://www.blender.org/releases/5-2/), [Phoronix: Blender 5.2 LTS](https://www.phoronix.com/news/Blender-5.2-Released).