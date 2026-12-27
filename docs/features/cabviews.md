# Pano görünüşleri (P9), 3B pano (P10) ve NC delik / kesim DXF'i (P8)

**Ne yapar:** Pano yerleşiminden (PANOYERLESIM<!-- geliştirici -->, `src/cabinet.js` — yalnız okunur<!-- /geliştirici -->) ölçülü 2B imalat görünüşleri (ön, sağdan yan, üstten, kapı dıştan), VSOLID kutulardan oluşan bir 3B pano modeli (ya da çizime nesne eklemeyen 3B önizleme) ve montaj plakası ile kapı için **delik / kesim DXF'i** üretir. DXF'te işlem türü katman adındadır (`NC-KESIM`, `NC-DELIK-Ø`). **G-code / takım yolu üretilmez** — CAM, makine ve insan güvenliği nedeniyle yapılmaz.

Kaynak plan: `docs/arastirma/2026-12-02-dalga-3-plani.md` §2.3 "cabviews"; `docs/arastirma/2026-11-30-simaris-eplan-entegrasyonu.md` §5.3 P8 (plaka ve kapı delik/kesim verisi, DXF katman eşlemesi), P9 (2B pano ön görünüşü, ölçülendirme), P10 (3B pano ve nötr dışa aktarma).

> VoltCAD bir **mühendislik yardımcısıdır.** Standart metni gömülmemiştir; yalnız madde numaraları ve kendi sözlerimizle açıklamalar verilir. Delik aralıkları, varsayılan kesim kuralları ve 3B sac kalınlığı **proje kabulüdür**; imalattan önce üretici montaj talimatıyla **doğrulanmalıdır**. Testlerdeki katalog kayıtları kurgusaldır; hiçbir üreticinin delik şablonu, ölçüsü ya da biçimi dağıtılmaz — gerçek şablonlar kullanıcı tarafından katalog içe aktarmayla girilir.

## Komutlar
| Komut | Diğer adlar | İşlev |
|---|---|---|
| `PANOGORUNUSLER` | `PANOGÖRÜNÜŞLER`, `CABINETVIEWS`, `PGV` | Pano seçimi, izdüşüm yöntemi (1. / 3. açı), görünüş seçimi (yan, üst, kapı), yazı yüksekliği, görünüş aralığı; ölçü tablosu önizlemesi; **Çizime yerleştir** (nokta: ön görünüşün muhafaza sol alt köşesi) ve **Görünüşleri sil** |
| `PANO3B` | `PANO3D`, `CABINET3D` | Gövde duvarları / kapı levhası, sac kalınlığı; kutu özeti; **Katı (VSOLID) olarak ekle** (nokta: muhafaza ön sol alt köşesi), **3B önizleme** (nesne eklemeden; aç/kapat) ve **Katıları sil** |
| `DELIKDXF` | `DELİKDXF`, `NCDXF`, `PANONC` | Parçalar (plaka + kapı / yalnız biri), ray ve kanal tespit delikleri (Ø, en büyük aralık, uç payı), şablonsuz plaka cihazına köşe deliği varsayımı, kapı kesimleri (22 mm seri Ø, köşe yarıçapı), ek delik / kesim satırları; özet + uyarılar; **DXF kaydet**, **Çizime yerleştir**, **NC çizimini sil** |

Elektrik → Pano imalatı menüsünde ve şeritte Elektrik → Pano imalatı panelinde üç komutun da girdisi vardır.

**Ad notu:** `PANOGORUNUS` (`PANOGÖRÜNÜŞ`, `CABINETVIEW`) yalnız ön görünüş bloğunu yerleştirir; çoklu görünüş komutu `PANOGORUNUSLER` / `CABINETVIEWS` adını taşır.

## Model

### Görünüş modeli (`src/cabinet/views.js viewModel`)
- <!-- geliştirici -->Girdi: `analyzeCabinet` sonucu `A`; 2,5B derinlik `src/cabinet/checks.js modelFromAnalysis` ile kurulur (cabcheck ile **aynı** plaka ofseti, ray yüksekliği ve kapı kabulü).<!-- /geliştirici -->
- Ön görünüş koordinatı (mm): muhafaza sol alt köşesi (0, 0), x sağa, y yukarı.
- Derinlik `u`: kapı iç yüzünden (u = 0) arka duvara (u = D). Plaka yüzeyi `u_p = D − plaka ofseti`; plakadan z yüksekliğindeki nokta `u = u_p − z`. Böylece cabcheck'teki `z_kapı = D − plaka ofseti` kapı iç yüzü u = 0'a düşer.
- Ray cihazı `z ∈ [h_ray, h_ray + d]`, plaka cihazı `z ∈ [0, d]`, kanal `z ∈ [0, kanal yüksekliği]`, kapı cihazı `u ∈ [0, d]`.
- **Katalogdan** (`mech`): `footprint: {W, H, dx?, dy?}` — ön yüz konturu; `dx, dy` yerleşim kutusunun sol alt köşesinden öteleme, verilmezse kontur kutuda ortalanır. `depth` — toplam derinlik (yoksa yerleşimdeki `d`, o da katalog `D`'den). Kapı cihazında `catalogId` ile aynı alanlar ve `cutout` okunur.
- Kapı boşluğu: `z_kapı − max(z_ön)` (cihaz ve kanallar); en önde olan nesne `gov` alanındadır.

### İzdüşüm ve yerleşim (`cabinetViews`)
- ISO 5456-2 (TS EN ISO 5456-2) izdüşüm yöntemleri: **1. açı (yöntem E, varsayılan; Avrupa / Türkiye uygulaması)** — sağdan görünüş ön görünüşün **soluna**, üstten görünüş **altına**; **3. açı (yöntem A)** — sağdan görünüş **sağa**, üstten görünüş **üste**. Kapı görünüşü sağdan görünüşün karşı yanına konur.
- Görünüş içeriği her iki yöntemde aynıdır: sağdan görünüşte u yatay (kapı solda, arka duvar sağda), üstten görünüşte u düşey (kapı altta).
- Görünüşler arası boşluk = ayar (`gap`, 120 mm) + ölçü bandı (8 + 6·yazı yüksekliği); görünüş sınır kutuları örtüşmez (testle denetlenir).
- Yan ve üst görünüşler **kontur görünüşüdür**: gizli kenarlar kaldırılmaz, aynı kesitteki kutular bir kez çizilir.

### Ölçülendirme
Ölçüler yerel `DIMENSION` nesneleridir (`src/smartdim.js linearDim`; DXF'e gerçek DIMENSION + anonim blok olarak yazılır). Ölçü değeri geometriden okunur — bu yüzden "görünüş ölçüsü = pano modeli" doğrudan denetlenir (`dims[].measured` ↔ `dims[].value`). ISO 129-1 ilkesiyle ölçüler görünüş dışında, zincir + toplam ölçü olarak verilir:

| Görünüş | Ölçüler |
|---|---|
| Ön | plaka sol payı + plaka genişliği + plaka sağ payı (zincir), muhafaza G; plaka alt payı + plaka Y + üst payı (zincir), muhafaza Y; sağda plaka altı → ray eksenleri → plaka üstü zinciri |
| Yan | kapı boşluğu + en derin cihaz önü (plakadan) + plaka ofseti (zincir, toplamı = D), muhafaza D; muhafaza Y |
| Üst | muhafaza G, muhafaza D |
| Kapı | kapı G, kapı Y; ≤ 12 kapı cihazı için her cihazın sol ve alt kenar konumu |

Metre / cm birimli çizimde (k = 1 / birim_mm) ölçü nesnesine `DIMLFAC = 1/k` yazılır; metin mm gösterir.

### 3B kutular (`cabinet3dBoxes`, P10)
WCS: `X = x`, `Y = u` (kapı önde; −Y yönünden bakış ön görünüştür), `Z = y`. Kutular: gövde (5 duvar, sac kalınlığı 1,5 mm tipik; isteğe bağlı kapı levhası), montaj plakası (3 mm tipik), TH35 raylar (35 mm × h_ray), kanallar, **her yerleşen cihaz için bir kutu** ve her kapı cihazı için bir kutu. <!-- geliştirici -->Ağlar `src/kernel3d/mesh.js box` ile su geçirmez üretilir.<!-- /geliştirici -->
- **Katı kipi:** her kutu bir VSOLID; DXF'e çok yüzlü ağ (POLYFACE) olarak yazılır (`src/ext/solid3d.js`), 3B görünüm, kesit ve 3B dışa aktarma (glTF / STL — `export3d.js`) görür. STEP yazılmaz.
- **Önizleme kipi:** <!-- geliştirici -->`registerView3dProvider({scene})` — <!-- /geliştirici -->önizleme listesindeki panoların kutuları yalnız 3B görünümde gösterilir, çizime nesne eklenmez; `E-PANO-3B` katmanı kapalıysa çizilmez.

### NC delik / kesim modeli (`src/cabinet/ncdxf.js ncModel`, P8)
Parça koordinatları (mm): **plaka** montaj yüzünden bakış, plaka sol alt köşesi (0, 0); **kapı** dıştan bakış, kapı sol alt köşesi (0, 0) (ön görünüş koordinatı).

| Kaynak | Kural |
|---|---|
| Ray (`ray`) | TH35 ray ekseninde; uçlardan 25 mm, aralık ≤ 150 mm eşit bölüm: `n = ⌈(L − 2e)/p⌉ + 1`, `L ≤ 2e` ise tek delik ortada; aralık en az Ø + 2 mm (en az et kalınlığı ayarı) alınır ve bir eksende en çok 1000 delik üretilir. Ø ray deliği çapı ayarı |
| Kanal (`kanal`) | Kanal ekseninde aynı kural; uçtan 30 mm, aralık 250 mm, Ø kanal deliği çapı ayarı |
| Katalog (`katalog`) | Katalog kaydındaki delik şablonu: cihazın sol alt köşesinden x, y ve çap (mm); kapı için ayrıca belirtilir. Ray cihazının plaka delikleri yok sayılır |
| Varsayılan (`varsayılan`) | Yalnız "şablonsuz plaka cihazına köşe deliği" ayarı açıkken: köşelerden 10 mm içeride 4 delik; kapalıyken delik üretilmez, `NC.SABLON` uyarısı |
| Kapı kesimi | Katalogdaki kesim ölçüsü; yoksa: kare ve ≤ 32 mm ön yüz → Ø22,3 (22 mm seri kumanda düğmesi / lamba, IEC 60947-5-1 cihaz ailesi; yaygın montaj deliği — doğrulanmalı); ön yüz kenarları IEC 61554 anma ölçüsü (48, 72, 96, 144) → pano kesiti 45, 68, 92, 138 mm; diğer → (G − 4) × (Y − 4) mm ve `NC.VARSAYIM` uyarısı. Kesim merkezi = cihaz merkezi; köşe yarıçapı ayarlanır |
| Elle (`elle`) | Pano durumundaki satırlar: delik `yüz x y Ø`, kesim `yüz x y G Y [r]` (kesimde x, y merkez); yüz `plaka` / `kapi` |

Varsayılan tespit deliği Ø4,2 mm: M5 × 0,8 vida için kılavuz matkabı (ISO 2306; d − P = 5 − 0,8). Aynı konum ve çaptaki delikler birleştirilir.

Uyarılar (kural paketi değildir; DELIKDXF penceresinde ve kayıt iletisinde): `NC.SABLON`, `NC.VARSAYIM`, `NC.DISARI` (delik / kesim parça dışına taşıyor), `NC.CAKISMA` (delik–delik, delik–kesim, kesim–kesim arası et < 2 mm).

### DXF çıktısı (`writeNcDxf`)
AutoCAD R12 (AC1009) ASCII, mm, CRLF — CAM / lazer / zımba yazılımlarının en geniş okuduğu sürüm. Bölümler: HEADER (`$ACADVER`, `$EXTMIN/MAX`, `$MEASUREMENT = 1` metrik), TABLES (LTYPE, LAYER, STYLE), boş BLOCKS, ENTITIES. Varlıklar:

| Katman | Renk (ACI) | Varlık |
|---|---|---|
| `NC-PARCA` | 8 | parça konturu (kapalı POLYLINE; bilgi amaçlı, kesilmez) |
| `NC-KESIM` | 1 | dikdörtgen kesim (kapalı POLYLINE; yuvarlatılmış köşe = 90° yay, bulge tan 22,5°) |
| `NC-DELIK-<Ø>` | 5 | delik / zımba (CIRCLE, yarıçap Ø/2). Ad: en çok 2 ondalık, **nokta** ayırıcı, sondaki sıfırlar atılır (`NC-DELIK-4.2`, `NC-DELIK-5`, `NC-DELIK-22.3`) |
| `NC-BILGI` | 3 | parça adı ve sayımlar (TEXT; ASCII'ye indirgenir) |

Parçalar yan yana dizilir: plaka (0, 0)'da, kapı plaka genişliği + 100 mm (parça aralığı) sağda. Dosyanın başında `999` açıklama satırı "G-code değildir" uyarısını taşır. "Çizime yerleştir" aynı varlıkları (LWPOLYLINE / CIRCLE / TEXT) çizim birimine ölçekleyip ekler.

## Nerede saklanır
- Ayarlar, pano başına elle delik / kesim ve 3B önizleme listesi `.vcad` dosyasında saklanır.
- Çizime eklenen nesneler panoyu taşır: görünüşler `e.cabview`, katılar `e.cab3b = "pano|tür|anahtar"`, NC çizimi `e.cabnc`. `.vcad`'de nesnenin içinde, DXF 2004'te VOLTCAD XDATA alanlarında (`cabview`, `cab3b`, `cabnc`). Yeniden yerleştirmede aynı panonun eski nesneleri **aynı geri alma adımında** silinir.
- Katmanlar: `E-PANO`, `E-PANO-RAY`, `E-PANO-KANAL`, `E-PANO-CIHAZ`, `E-PANO-OLCU`, `E-PANO-LEJANT`<!-- geliştirici --> (cabinet.js ile ortak)<!-- /geliştirici -->, `E-PANO-KAPI`, `E-PANO-GIZLI`, `E-PANO-3B`; NC katmanları yukarıda.

## API (saf modüller)
- `src/cabinet/views.js`: `viewModel(A, {lookup, door, plateT})`, `cabinetViews(A, {k, at, lookup, settings, panel})` → `{entities, dims, views, bbox, VM}`, `frontView / sideView / topView / doorView`, `dimTable(dims)`, `cabinet3dBoxes(VM, {k, origin, shell, shellT, door3d})`, `boxMesh`, `boxTriangles`, `boxSummary`, `mechShape`, `normalizeViewSettings`.
- `src/cabinet/ncdxf.js`: `ncModel(VM, {settings, lookup, extra})`, `writeNcDxf(model)`, `ncEntities(model, {k, at, labels})`, `scanNcDxf(text)` (doğrulama okuyucusu), `holeStations`, `doorCutout`, `drillLayer`, `roundedRect`, `normalizeNcSettings`, `NC_LAYERS`, `IEC61554_CUT`.
- `src/ext/cabviews.js`: `placeViews`, `placeSolids`, `placeNc`, `ncDxfFor`, `saveNcDxf`, `togglePreview`, `view3dScene`, `parseExtra`, `panelState`. Yeni ext-api kancası eklenmemiştir (mevcut `registerView3dProvider`, `registerXdataField`, `extData` kullanılır).

## Varsayımlar ve sınırlar
- Muhafaza ölçüleri PANOYERLESIM'den gelir; kapı = muhafaza ön yüzü (menteşe payı, kapı kenar bükümü ve conta modellenmez). 3B gövde duvarları iç ölçünün dışına eklenir.
- Ön görünüş kapı açık (plaka yerleşimi) çizilir; kapı cihazları ayrı kapı görünüşündedir. Yan / üst görünüşte gizli çizgi kaldırma yoktur.
- Cihaz kutusu eksenlere hizalıdır (döndürülmüş cihaz, kol / tutamak çıkıntısı ve gerçek gövde biçimi yok).
- Plaka cihazı delik şablonu yalnız katalogdan gelir; varsayılan köşe delikleri bir yer tutucudur ve imalat için **kullanılmamalıdır** (varsayılan kapalı).
- Kablo rakoru / flanş delikleri (gövde tavan / taban) otomatik üretilmez; elle satırla plaka / kapıya eklenebilir, gövde yüzleri üretilmez.
- DXF yalnız geometri taşır; takım, ilerleme, kesim sırası, kerf / tolerans telafisi ve sac açınımı (P7) **üretilmez**. 1:1 PDF şablonu (P8'in ikinci yarısı) PDF yazıcısıyla çizimden basılabilir; ayrı şablon yoktur.

## Testler
- `tests/cabviews.test.js`: görünüş ölçüleri = pano modeli (G, Y, plaka konumu, ray zinciri toplamı = plaka Y, D zinciri = kapı boşluğu + en derin önü + plaka ofseti); birim ölçeği (DIMLFAC); ISO 5456-2 yerleşimi ve görünüşlerin örtüşmemesi; katalog footprint / depth; 3B kutu sayısı = cihaz sayısı (+ kapı cihazları), su geçirmez ağ ve hacim; delik istasyonları; kapı kesimi kuralları; NC delik sayısı ve çapları (ray, kanal, katalog şablonu, kapı); R12 DXF katman / yarıçap / yay denetimi ve libredwg ile okunma; seçenekler ve uyarılar.
- `tests/cabviews-ext.test.js`: kayıtlar (mevcut `PANOGORUNUS` değişmedi), tek geri alma adımı ve yeniden yerleştirme, DXF 2004 XDATA, VSOLID katılar, NC çizimi + DXF kaydı + elle satırlar, 3B önizleme sağlayıcısı, yerleştirme aracı ve pencereler.
