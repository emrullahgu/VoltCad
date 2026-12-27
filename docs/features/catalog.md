# Cihaz ve ürün kataloğu (tip kataloğu) v1

**Ne yapar:** Koruma cihazlarını (MCB, RCBO, MCCB, ACB, sigorta, RCCB), kabloları, trafoları ve diğer ürünleri tek bir kayıt biçiminde (`voltcad.catalog/1`) tutar. Kayıtlar "Katalog" sekmesinde aranır ve süzülür. Pano projesine (trafo kaynağı, pano ana şalteri, besleme kablosu, devre koruması/KAK/kablosu) uygulanır ve çizimdeki sembol eklemelerine (INSERT) atanır. Uygulanan değerler katalogdan gelir; katalog kaydı değişince **CATSYNC** ile proje yeniden eşitlenir. Raporda her kullanılan kaydın veri kaynağı yazılır.

Araştırma dayanağı: `docs/arastirma/2026-11-30-simaris-eplan-entegrasyonu.md` §4.2 (kayıt), §5.2 satır 2c-2; `docs/arastirma/2026-11-28-ozellik-bosluk-analizi-ve-acik-kaynak-arastirmasi.md` Dalga 2 "Tip kataloğu". Biçim belgesi: `docs/formats/catalog.md`.

> VoltCAD bir mühendislik yardımcısıdır. Dağıtılan jenerik kütüphane **yalnız standart tanım noktalarını ve açıkça "tipik" diye etiketlenmiş değerleri** içerir; hiçbir üreticinin verisi, sipariş numarası, eğrisi ya da kayıp değeri dağıtılmaz. Gerçek cihaz verisi kullanıcı tarafından içe aktarılır.

## Komutlar

| Komut | Türkçe ad | İşlev |
|---|---|---|
| `CATALOG` | `KATALOG` | Katalog sekmesini açar (arama, süzgeç, ayrıntı, uygulama düğmeleri). |
| `CATIMPORT` | `KATALOGAL`, `KATALOGICEAKTAR` | Dosyadan içe aktarma: CSV/TSV, XLSX, ETIM xChange (JSON), BMEcat (XML), VoltCAD JSON paketi. Tablo dosyalarında sütun eşleme penceresi açılır. |
| `CATEXPORT` | `KATALOGVER`, `KATALOGDISAAKTAR` | Bir katmanı (proje / kullanıcı / jenerik) ya da sekmedeki arama sonucunu JSON paketi veya `;` ayraçlı CSV olarak kaydeder. |
| `CATASSIGN` | `KATALOGATA` | Sekmede seçili kaydı seçili blok eklemelerine atar (`e.catalogId`; tek geri alma adımı). |
| `CATINFO` | `KATALOGBILGI` | Seçili eklemelerin katalog kaydını gösterir. |
| `CATPLACE` | `KATALOGYERLESTIR` | Seçili kaydın türüne ait sembolü yerleştirme aracını başlatır; eklenen her INSERT kaydın kimliğini taşır. Sekmede kayda çift tıklamak da aynı işi yapar. |
| `CATSYNC` | `KATALOGESITLE` | Projedeki tüm katalog başvurularını yeniden uygular; değişen alanları ve katalogda bulunmayan kimlikleri bildirir. |
| `CATCHECK` | `KATALOGDENETLE` | Geçersiz/uyarılı kayıtları ve eksik başvuruları listeler. |

`Elektrik → Ürün kataloğu` menüsünde "Cihaz kataloğu", "Katalog içe aktar" ve "Katalog değerlerini projeye uygula" girdileri vardır. "Katalog içe aktar" `Dosya → İçe aktar` menüsünde de bulunur.

## Katalog sekmesi

- **Arama kutusu** serbest metni yapılandırılmış süzgeçlere çevirir (`parseQuery`):
  - `c16` → eğri C ve In 16 A; `16a` → In 16 A; `3p` → 3 kutup;
  - `30ma` → IΔn 30 mA; `tip a`, `tipb` → KAK tipi;
  - `2,5mm2`, `5x10` → kablo kesiti; `cu` / `al` → iletken;
  - `630kva` → trafo gücü;
  - kalan sözcükler kimlik, parça no, açıklama, ETIM/ECLASS, etiket ve sipariş no içinde aranır (Türkçe harfler katlanır).
- **Tür** ve **kaynak katmanı** süzgeçleri. Liste en çok 150 satır gösterir; sıralama: tam kimlik/parça no eşleşmesi, katman (proje > kullanıcı > jenerik), tür, büyüklük.
- **Ayrıntı:** değerler, sınıf, standart, veri kaynağı ve doğrulama hataları/uyarıları.
- **Uygula:** "Kaynağa (trafo) uygula", pano + devre seçimiyle "Devre koruması" / "Devre kablosu", "Pano besleme kablosu", "Pano ana şalteri"; "Sembolle yerleştir", "Seçili sembollere ata", "Projeye göm", "Kütüphaneye kopyala", "Sil" (jenerik kayıt silinemez).

## Veri modeli

<!-- geliştirici -->Tek kayıt (ayrıntılı alan tablosu `docs/formats/catalog.md`):<!-- /geliştirici -->

```text
{id, kind, manufacturer, partNo, series, description, tags[],
 classification {etim, etimVersion, eclass, irdi[], features[]},
 electrical {In[], poles, Ue, Icn_kA|Icu_kA|Ics_kA, IdN_mA[], rcdType, S_mm2, cores[], mat, R20_ohm_km, X_ohm_km,
             Sr_kVA, uk_pct, Pk_W, P0_W, Ur_lv_V, …},
 trip {kind, params{curve, Ir, Ii_x}, tol, curve_points{unit, lo, hi, hi_InGt32}, i2t, ipeak, tccRef, ref},
 losses {Pv_W_per_pole_at_In | table[[In, W]], Pk_W, P0_W, basis},
 mech {W, H, D, module{count, width}, mountOn[], clearance, drillPatterns[], terminals[], model3d},
 functionTemplates[], accessories[], commercial {orderNo, gtin, price, currency, poz_no}, photometry,
 source {type: generic|user|import, ref, date, version, license, typical}}
```

- Bir kayıt **bir ürün ailesini** temsil edebilir: `In` bir dizidir (örneğin jenerik MCB 6…63 A). Projeye uygularken devrenin mevcut In değeri dizideki tam eşleşmeye, yoksa ondan büyük en küçük değere oturtulur (`pickIn`).
- `source` zorunludur; jenerik kayıtta `source.ref` (dayanak) zorunludur. `source.typical = true` değerlerin tipik olduğunu belirtir ve özet/raporda "tipik değer" olarak yazılır.
- Şema: `RECORD_SCHEMA` / `PACKAGE_SCHEMA` (`src/catalog.js`), dosya kopyaları `data/catalog/catalog-*.schema.json`. Doğrulayıcı JSON Schema 2020-12'nin kullanılan alt kümesini uygular (ek bağımlılık yok) ve anlam denetimleri ekler (`validateRecord`).

### Katmanlar ve kalıcılık

| Katman | Yer | Not |
|---|---|---|
| Proje | `.vcad` içindeki pano projesi eklenti verisi `ext.catalog = {schema, items}` | Bir kayıt projede uygulanınca ya da sembole atanınca buraya kopyalanır (gömülür); `.vcad` başka bilgisayarda kütüphanesiz açılsa da başvurular çözülür. |
| Kullanıcı | IndexedDB `voltcad-catalog` (masaüstünde Electron'un IndexedDB'si) | İçe aktarılan üretici verisi buraya gider; JSON paketi olarak dışa aktarılıp taşınır. |
| Jenerik | <!-- geliştirici -->`data/catalog/generic/*.json` <!-- /geliştirici -->(salt okunur, uygulamayla dağıtılır) | <!-- geliştirici -->`node tools/catalog-generic.mjs` ile üretilir.<!-- /geliştirici -->Değiştirilemez; kopyalayıp kendi kaydınızı oluşturun. |

Aynı kimlik birden çok katmanda varsa öncelik **proje > kullanıcı > jenerik**.

### Akıllı nesneler

| Nesne | Başvuru alanı | Katalogdan yazılan alanlar |
|---|---|---|
| Proje kaynağı (trafo) | `project.source.catalogId` | `Sr` kVA, `uk` %, `Pk` kW (= Pk_W/1000), `P0` kW, `Ur` V → IEC 60909 kısa devre zinciri (`src/sc60909.js`) bu değerlerle çalışır. |
| Pano ana şalteri | `pn.mainCatalogId` | `mainKind` (MCB/MCCB), `mainCurve`; MCCB'de `mainIix = Ii_x` (Ii/In katı) ve yalnız `mainIn` sabitse `mainIi = Ii_x·In`. `mainIn` boşsa (otomatik) sabit Ii yazılmaz; <!-- geliştirici -->`panel.js mainDevice` <!-- /geliştirici -->Ii = `mainIix`·(hesapta kullanılan In) alır (yoksa 10·In). Kayıtta tek bir Ii ayarı yoksa bu alanlar yazılmaz; Ii girilmemiş sayılır ve kabul olarak belirtilir. → seçicilik (`src/selectivity.js`), rapor. |
| Pano besleme kablosu | `pn.feeder.cableCatalogId` | `S`, `mat`, `cable` (ad `NYY 5x25`). |
| Devre koruması | `c.catalogId` | `curve`, `In` (kaydın dizisine oturtulur), `Icn` (bilgi). Yalnız MCB/RCBO/RCCB kaydı uygulanır (devre modeli B/C/D eğrili MCB'dir; MCCB/ACB ana şalter olarak uygulanır, sigorta devreye uygulanmaz). Kutup sayısı devre fazına uymuyorsa (3F devrede < 3, tek faz devrede > 2 kutup) uyarı verilir; CATSYNC uyarıları da raporlar. |
| Devre KAK'ı | `c.rcdCatalogId` | `rcd`, `rcdIdn` (mevcut değer dizideyse korunur, yoksa 30 mA ya da ilk değer), `rcdType`. RCBO hem koruma hem KAK alanlarını yazar. RCBO'nun yerine KAK'sız bir kayıt (MCB) uygulanırsa RCBO'dan gelen KAK kaldırılır (`rcd = false`, `rcdCatalogId` silinir); ayrı RCCB kaydı (`rcdCatalogId ≠ catalogId`) korunur. |
| Devre kablosu | `c.cableCatalogId` | `S`, `mat`, `cable` (damar: 3F + PE → 5, tek faz → 3; kayıtta yoksa en yakın büyük). |
| Sembol eklemesi | `e.catalogId` (INSERT) | Kimlik başvurusu. `.vcad`'de nesne alanı, DXF 2004'te VOLTCAD XDATA'sında `catid` anahtarı (`registerXdataField`). |

Türün varsayılan sembolü `SYMBOL_FOR_KIND` tablosundadır (ör. MCB → `VC_MCB`, RCD → `VC_KAK`, TRAFO → `VC_TRAFO`). Sembol yerleştirilirken kimlik, işlem kancası (`registerTxHook` `before`) ile aynı geri alma adımında eklenen INSERT'e yazılır.

## Jenerik kütüphane ve dayanakları

| Dosya | İçerik | Dayanak |
|---|---|---|
| `mcb.json` | 1P/3P, B/C eğrisi, 6 ve 10 kA; In 6, 10, 13, 16, 20, 25, 32, 40, 50, 63 A | IEC 60898-1 madde 8.6.1 zaman-akım çalışma karakteristiği (Tablo 7): 1,13·In'de ≥ 1 sa açmama; 1,45·In'de < 1 sa açma; 2,55·In'de 1 s < t < 60 s (In ≤ 32 A) / 120 s (In > 32 A); ani açma bölgesi B 3–5·In, C 5–10·In, D 10–20·In. Ics/Icn oranı: Icn ≤ 6 kA'de Ics = Icn, 6 kA < Icn ≤ 10 kA'de 0,75·Icn (IEC 60898-1 Ics–Icn oran tablosu; tablo numarası baskıya göre doğrulanmalı). Kutup başına kayıp: IEC 60898-1 en büyük güç kaybı üst sınırları<!-- geliştirici --> (src/thermal.js ile aynı tablo)<!-- /geliştirici -->. Modül DIN 43880 17,5 mm, ray EN 60715 TH35. Gövde yüksekliği/derinliği tipik. |
| `mccb.json` | 100…630 A çerçeve, 3P termik-manyetik | IEC 60947-2 termik gecikmeli açıcılar: geleneksel açmama 1,05·In / açma 1,30·In (In ≤ 63 A: 1 sa, > 63 A: 2 sa); ani açma ayarında ±%20 tolerans (madde numaraları baskıya göre doğrulanmalı). Icu = Ics = 36 kA, Ii = 10·In ve kayıplar **tipik**. |
| `rcd.json` | RCCB 2P/4P tip AC, A, F, B (25/40/63 A; 30/100/300 mA); RCBO 1P+N B/C tip A 30 mA 6 kA | IEC 61008-1 (AC, A), IEC 62423 (F, B), IEC 61009-1 (RCBO; aşırı akım bölümü IEC 60898-1 noktaları). Ölçüler tipik. |
| `kablo.json` | NYY, NYM, N2XH (Cu) ve NAYY (Al), kesite göre | R20: IEC 60228 Tablo 1/2, 20 °C'de en büyük DC iletken direnci (Cu yalın; Al sınıf 2). X: **tipik** 0,08 Ω/km (50 Hz, çok damarlı AG kablo<!-- geliştirici -->; src/panel.js varsayılanı ile aynı<!-- /geliştirici -->). θmax: IEC 60364-5-52 Tablo 52.1 (PVC 70 °C, XLPE 90 °C). |
| `trafo.json` | Yağlı dağıtım trafosu 100…2500 kVA, Dyn11, ONAN, AG 400 V | **Tipik değerler:** uk %4 (≤ 630 kVA), %6 (> 630 kVA) — yaygın uygulama, IEC 60076-5 en küçük kısa devre empedansı ile uyumlu; Pk/P0 yaklaşık AB 548/2014 kayıp düzeyleri civarında, yuvarlatılmış. Etiket değeriyle değiştirin. |

### Kullanılan bağıntılar

- MCB açma bandı `In` katı olarak saklanır: `curve_points = {unit: 'xIn', lo: [[1,13, 3600], [2,55, 1], [m1, 0,1]], hi: [[1,45, 3600], [2,55, 60], [m2, 0,1]], hi_InGt32: [[1,45, 3600], [2,55, 120], [m2, 0,1]]}` (m1, m2: eğrinin ani açma sınırları). IEC 60898-1 madde 8.6.1'e göre 2,55·In'deki üst süre In ≤ 32 A için 60 s, In > 32 A için 120 s'dir; kayıt tüm In dizisine uyduğundan iki üst bant saklanır, `curvePointsFor(rec, In)` seçilen In'e uyanı verir (`hi_InGt32` olmayan kayıtta `hi`). Seçicilik/TCC tarafına `deviceFromRecord` ile `{kind:'MCB', curve, In}` ya da `{kind:'MCCB', In, Ii = Ii_x·In}` olarak verilir.
- Kutup başına kayıp: `losses.table` varsa In'e eşit ya da büyük ilk satır, yoksa `Pv_W_per_pole_at_In` (`poleLossOf`). Toplam cihaz kaybı P = Σ Ppol·(I/In)²<!-- geliştirici --> hesabı `src/thermal.js`'tedir<!-- /geliştirici -->.
- Kablo makullük denetimi: R20·S ≈ ρ20·1000 [Ω·mm²/km]; ρ20 Cu = 0,017241 Ω·mm²/m (IEC 60028), Al = 0,028264 Ω·mm²/m (IEC 60889). Kabul aralığı Cu 15–26, Al 25–45 (çok telli iletkenlerin ve sınıf farklarının payı); dışındaysa uyarı.
- Trafo birim denetimi: Pk > %5·Sr ise W/kW karışıklığı uyarısı; uk > %25 ise yüzde birimi uyarısı.
- Trafo kaydı → kaynak: Pk[kW] = Pk_W/1000, P0[kW] = P0_W/1000; IEC 60909-0 madde 6.3.1 trafo empedansı ZT = (ukr/100)·Ur²/SrT, RT = PkrT·Ur²/SrT² (`src/sc60909.js`).

## İçe aktarma

- <!-- geliştirici -->**CSV / TSV / Excel "CSV" kaydı:** ayraç ve ondalık işareti kestirilir (`src/prices.js` yardımcıları); başlıklar Türkçe/İngilizce/Almanca eşanlamlılarla eşlenir, kullanıcı pencerede her sütunun alanını değiştirebilir.<!-- /geliştirici --> Birim eki tanınır (`Pk (kW)` → ×1000). Tek harfli başlıklarda birim belirleyicidir: `S [kVA]` / `S (kVA)` → trafo anma gücü Sr (`S [MVA]` ×1000; birimsiz ya da `S [mm²]` → kablo kesiti), `P [kW]` / `P [W]` → güç `P_W` (Pk değil). Sayı listesi sütunlarında `6/10/16`, `6;10;16`, `6-63` (aralık değil, iki uç değer) ve `6,10,16` liste olarak okunur; tek virgül ondalıktır (`2,5`, `0,75`), ancak iki yanı tam sayı, sağ yanı en az iki haneli ve soldan büyükse (`6,10`) liste sayılır. Tür sütunu yoksa açıklamadan kestirilir; `C16`, `30 mA tip A`, `NYY 5x10` gibi ifadeler eksik alanları tamamlar. Önizlemede geçerli kayıt sayısı, hatalı satırlar ve uyarılar satır numarasıyla gösterilir.
- **XLSX:** doğrudan okunur (fflate ile zip sınırlı açılır — yalnız XML/.rels, girdi başına 256 MB, toplam 512 MB; paylaşılan/satır içi dizgiler, sayısal hücreler, formül önbellek değerleri; çok sayfalı kitapta sayfa seçilir). Biçim ve tarih yorumlanmaz.
- **ETIM xChange (JSON):** Supplier → Product yapısı, üretici, parça no, GTIN, açıklama (tr > en > de), ETIM sınıfı (en yeni sürüm), özellikler, ECLASS, fiyat. ETIM özellik kodları alanlara **otomatik eşlenmez**; kullanıcı `featureMap` verir (bkz. biçim belgesi). Tüm özellikler `classification.features` içinde saklanır.
- **BMEcat 1.2 / 2005 (XML):** ARTICLE/PRODUCT, ETIM ve ECLASS özellik grupları, fiyat ve GTIN.
- **VoltCAD JSON paketi:** dışa aktarılan paketin aynısı.
- Hedef katman (kullanıcı kütüphanesi ya da proje) ve aynı kimlik için kural (değiştir / atla / yeni kimlikle ekle) seçilir. İçe aktarılan kayıtların `source.type` değeri `import`, `source.ref` dosya adı ya da kullanıcının yazdığı metindir.

## Rapor

Elektrik hesap raporunun "3A. Ek hesaplar" bölümüne, projede ya da çizimde başvurulan her kayıt için "Katalog veri kaynakları" listesi eklenir: kimlik, açıklama, kaynak türü (jenerik / içe aktarılmış / kullanıcı), "tipik değer" işareti, dayanak ve tarih. Başvuru yoksa bölüm yazılmaz.

## Uzantı noktaları (src/ext-api.js)

Yeni kanca eklenmedi. <!-- geliştirici -->Kullanılanlar: `registerCommand`, `registerAction`, `registerMenuItem`, `registerTab`, `registerInit`, `registerXdataField` (`catid`), `registerTxHook` (`before`: sembolle yerleştirmede kimlik), `registerReportSection`, `extData('catalog')`.<!-- /geliştirici -->

## Kabuller ve sınırlar

- Jenerik değerlerin bir kısmı **tipiktir** (MCCB Icu/Ics/Ii/kayıp, kablo X, trafo uk/Pk/P0, cihaz gövde ölçüleri) ve kayıtta `source.typical = true` ile işaretlidir. Kesin hesap için üretici verisi içe aktarılmalıdır.
- Pano kesme kapasitesi denetimi pano alanı (`pn.Icn`) ile yapılır; devrenin, tali pano çıkışının ya da ana şalterin kaydındaki değer daha küçükse o kullanılır. Kaydı bu bilgisayarda olmayan devrede, kayıttan yazılmış `Icn` alanı aynı işi görür.
- Aynı devreye cihaz kaydı uygulanırken devrede In elle girilmemişse (0 = otomatik seçim) In yazılmaz; otomatik seçim korunur.
- `trip.curve_points` yalnız standart noktalarını içerir; tam TCC eğrileri (`voltcad.tcc/1`, §4.5) `TCC` komutundadır (bkz. [tcc](tcc.md)). TCC penceresindeki "Katalogdan ekle…" cihaz modelini bu kayıttan kurar. `trip.tccRef` alanı şemada ayrılmıştır, henüz kullanılmaz.
- Seçicilik/back-up sonuçları üretici test verisi olmadan "standart noktalarla tahmin" olarak kalır.
- ETIM özellik kodu → alan eşlemesi dağıtılmaz (kod listesi sürüme bağlıdır, doğrulanmamış veri yayılmaz). ECLASS içeriği dağıtılmaz; yalnız kod/IRDI başvurusu saklanır.
- Kapalı üretici veri biçimleri okunmaz/yazılmaz; `.vpart` paketi ve imzalı kütüphane dağıtımı sonraki dalgadadır.

## Testler

- `tests/catalog.test.js`: şema dosyalarının koddaki şemayla eşitliği, normalleştirme, doğrulama, jenerik kütüphanenin tamamı (yalnız jenerik/tipik, üretici adı yok, IEC 60228 değerleri), depo katmanları, arama, açma verisi, akıllı nesneler ve IEC 60909 zinciri, eşitleme.
- `tests/catalog-import.test.js`: başlık eşleme, CSV (ondalık virgül, başlıksız, yinelenen kimlik), CSV gidiş-dönüşü, XLSX, ETIM xChange, BMEcat, dosya türü yönlendirme. Örnek veriler **kurgusaldır**.
- `tests/catalog-ext.test.js`: komut kayıtları, projeye uygulama ve gömme, `.vcad` açılınca proje katmanı, CATASSIGN geri alma + `.vcad`/DXF 2004 gidiş-dönüşü, CATPLACE, içe aktarma penceresi, denetim/eşitleme/rapor/sekme.
- `tests/catalog-fix.test.js`: inceleme düzeltmeleri — otomatik In'de MCCB ana şalter Ii ölçeklemesi, RCBO → MCB değişiminde KAK temizliği ve CATSYNC kararlılığı, devre/cihaz türü ve kutup uyumu, In > 32 A için 120 s üst bandı, `S [kVA]`/`P [kW]` başlık eşlemesi, `6-63`/`6,10` sayı listeleri.
