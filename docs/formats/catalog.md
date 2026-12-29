# VoltCAD katalog biçimi `voltcad.catalog/1`

Cihaz ve ürün kataloğunun tek kayıt biçimi. Araştırma belgesindeki ortak veri modeli önerisine dayanır (`docs/arastirma/2026-11-30-simaris-eplan-entegrasyonu.md` §4.2). Kod: `src/catalog.js` (şema, doğrulama, depo) ve `src/catalog-import.js` (içe/dışa aktarma). Kullanım: `docs/features/catalog.md`.

JSON şemaları (JSON Schema 2020-12):
- `data/catalog/catalog-record-1.schema.json`: tek kayıt.
- `data/catalog/catalog-package-1.schema.json`: paket (dosya).

İki dosya da `src/catalog.js` içindeki `RECORD_SCHEMA` / `PACKAGE_SCHEMA` nesnelerinden `node tools/catalog-generic.mjs` ile üretilir. Eşitlikleri testte denetlenir.

## Paket (dosya)

```json
{
  "schema": "voltcad.catalog/1",
  "name": "Kütüphane adı",
  "notice": "isteğe bağlı açıklama",
  "license": "isteğe bağlı",
  "items": [ { "...": "kayıt" } ]
}
```

Okuyucu şunları da kabul eder:
- yalın kayıt dizisi `[ {...}, ... ]`;
- tek kayıt nesnesi.

`schema` alanı varsa ve `voltcad.catalog/1` değilse dosya reddedilir.

## Kayıt

| Alan | Tür | Zorunlu | Açıklama |
|---|---|---|---|
| `id` | dizgi `^[A-Za-z0-9][A-Za-z0-9._:+-]{0,127}$` | evet | Kalıcı kimlik. Projedeki ve çizimdeki başvurular bu kimliği kullanır. Kimlik verilmezse `önek-üretici-parçano` biçiminde üretilir (Türkçe karakterler katlanır). |
| `kind` | `MCB, RCBO, MCCB, ACB, FUSE, RCD, SPD, CONTACTOR, TERMINAL, CABLE, BUSWAY, TRAFO, GEN, UPS, ENCLOSURE, RAIL, DUCT, PLC, LUMINAIRE, SENSOR, OTHER` | evet | Tür. `TRANSFORMER` → `TRAFO`, `RCCB` → `RCD` olarak normalleştirilir. |
| `description` | dizgi (1–500) | evet | Açıklama. Boşsa üretici + parça no'dan türetilir. |
| `manufacturer`, `partNo`, `series` | dizgi \| null | | Üretici, üretici parça numarası, seri ya da tip. Kablolarda `series` tip adıdır (NYY, NYM…) ve kablo adı bundan kurulur. |
| `tags` | dizgi[] | | Arama etiketleri. |
| `classification` | nesne | | `etim` (`EC` + 6 hane), `etimVersion`, `eclass`, `irdi[]`, `features[]` ({`code`, `value`, `unit`}: içe aktarılan ETIM özellikleri, değiştirilmeden saklanır). |
| `electrical` | nesne | türe göre | Aşağıdaki tablo. |
| `trip` | nesne \| null | MCB/RCBO'da `params.curve` | `kind` (`MCB, TM, ETU, FUSE, RCD`), `params` (`curve`, `Ir`, `Ii_x`…), `tol`, `curve_points` ({`unit`: `A` \| `xIn`, `lo`, `hi`: [[I, t_s]]}), `i2t`, `ipeak`, `tccRef` (ileride `voltcad.tcc/1` eğri dosyası, §4.5), `ref`. |
| `losses` | nesne \| null | | `Pv_W_per_pole_at_In` (tek değer) ya da `table` [[In, W/kutup]]; trafo için `Pk_W`, `P0_W`; `basis` (dayanak metni). |
| `mech` | nesne \| null | | `W`, `H`, `D` [mm], `weight_kg`, `module` {`count`, `width`}, `mountOn[]`, `clearance`, `drillPatterns[]`, `terminals[]` ({`name`, `x`, `y`, `dir`, `section`: [min, max]}), `model3d`. |
| `functionTemplates` | [{`fnDef`, `pins[]`, `main`}] | | Şema işlev şablonu (EPLAN kolu birimleri kullanacak). |
| `accessories` | [{`id`, `partNo`, `qty`, `desc`}] | | Aksesuarlar. |
| `commercial` | nesne \| null | | `maker`, `orderNo`, `gtin`, `price`, `currency`, `poz_no`, `unit`. |
| `photometry` | nesne \| null | | Armatür fotometri bağlantısı (DIALux/Relux kolu; içerik serbest). |
| `source` | nesne | evet | `type` (`generic` \| `user` \| `import`), `ref` (jenerikte zorunlu), `date`, `version`, `license`, `file`, `typical` (değerler tipiktir). Raporda her sonucun veri kaynağı bu alandan yazılır. |
| `x-…` | herhangi | | Eklenti alanları. Uyarı vermeden korunur. Bilinmeyen diğer üst düzey alanlar da korunur ama uyarı verir. |

### `electrical` alanları

| Alan | Birim | Türler |
|---|---|---|
| `In` | A, artan ve tekrarsız dizi | koruma cihazları, RCD |
| `poles` | 1–4 | cihazlar |
| `Ue`, `Ui` | V | |
| `f` | Hz | |
| `Icn_kA`, `Icu_kA`, `Ics_kA`, `Icw_kA` | kA | MCB (Icn), MCCB/ACB (Icu, Ics) |
| `IdN_mA` | mA, artan dizi | RCD, RCBO |
| `rcdType` | `AC, A, F, B` | RCD, RCBO |
| `std` | dizgi | |
| `S_mm2` | mm² | CABLE (zorunlu) |
| `cores` | damar seçenekleri dizisi | CABLE |
| `mat` | `Cu`, `Al` | CABLE |
| `insulation`, `U0U` | dizgi | CABLE |
| `conductorClass` | sayı | CABLE |
| `R20_ohm_km` | Ω/km, 20 °C DC | CABLE |
| `X_ohm_km` | Ω/km, 50 Hz | CABLE |
| `Tmax_C` | °C | CABLE |
| `Sr_kVA` | kVA | TRAFO (zorunlu) |
| `uk_pct` | % | TRAFO (zorunlu) |
| `Pk_W`, `P0_W` | W | TRAFO |
| `Ur_hv_kV` | kV | TRAFO |
| `Ur_lv_V` | V | TRAFO |
| `vector`, `cooling` | dizgi | TRAFO |
| `P_W` | W | yükler, armatür |
| `Uc_V` | V, bobin gerilimi seçenekleri dizisi | CONTACTOR (CIHAZSEC; d3c/eplanrules) |
| `UcType` | `AC`, `DC`, `ACDC` | CONTACTOR |
| `auxNO`, `auxNC` | adet, yerleşik yardımcı kontak | CONTACTOR |
| `utilCat` | dizgi (ör. `AC-3`, IEC 60947-4-1 kullanım kategorisi; `In` bu kategorideki Ie) | CONTACTOR |

### Anlam denetimleri (`validateRecord`)

Şemaya ek olarak şunlar denetlenir.

Hata sayılanlar:
- MCB/RCBO'da eğri yoksa.
- Koruma cihazında `In` yoksa.
- RCD/RCBO'da `IdN_mA` yoksa.
- `Ics > Icu` ya da `Ics > Icn` ise.
- Kabloda `S_mm2` yoksa.
- Trafoda `Sr_kVA` ya da `uk_pct` yoksa.
- Jenerik kayıtta `source.ref` yoksa.
- Eğri noktaları pozitif değilse.

Uyarı sayılanlar:
- Icn/Icu eksikse.
- `R20·S` kesitle uyumsuzsa. ρ20 (IEC 60028: Cu 0,017241; IEC 60889: Al 0,028264 Ω·mm²/m) ile Cu için 15–26, Al için 25–45 Ω·mm²/km aralığı beklenir.
- `Pk > %5·Sr` ise (birim karışıklığı şüphesi).
- `uk > %25` ise.
- Bilinmeyen alan varsa.

## Normalleştirme (`normalizeRecord`)

- `'2,5'`, `'16 A'`, `'0,0754 Ω/km'` biçimleri sayıya çevrilir.
- `In`, `IdN_mA` ve `cores` tek değerden ya da `'6/10/16'`, `'6;10'`, `'6,10,16'` biçiminden artan diziye çevrilir. Tek virgül ondalık ayracı sayılır: `'2,5'`.
- Tür, eğri ve KAK tipi büyük harfe çevrilir. `'Tip a'` → `A`.
- ETIM sınıf kodu tamamlanır: `ec42` → `EC000042`.
- Eksik nesne alanlarına boş değer verilir.

## Akıllı nesne başvuruları

| Nesne | Alan | Kayıttan alınanlar |
|---|---|---|
| Proje kaynağı (`project.source`) | `catalogId` (TRAFO) | `Sr` kVA, `uk` %, `Pk` kW, `P0` kW, `Ur` V |
| Pano ana şalteri | `pn.mainCatalogId` | `mainKind` (MCB/MCCB), `mainCurve` ya da `mainIi = Ii_x·In`, `mainIn` (kaydın In dizisinden) |
| Pano beslemesi | `pn.feeder.cableCatalogId` | `S`, `mat`, `cable` (ad: `NYY 5x25`) |
| Devre koruması | `c.catalogId` | `curve`, `In` (yalnız elle girilmişse kaydın dizisine oturtulur), `Icn` |
| Devre KAK'ı | `c.rcdCatalogId` | `rcd`, `rcdIdn`, `rcdType` |
| Devre kablosu | `c.cableCatalogId` | `S`, `mat`, `cable` (damar: 3F → 5, tek faz → 3; kayıtta yoksa en yakın büyük) |
| Sembol eklemesi (INSERT) | `e.catalogId` | Kayıt başvurusu. `.vcad`'de nesne alanı olarak, DXF'te VOLTCAD XDATA anahtarı `catid` ile saklanır. |

## Kalıcılık

- **Jenerik kütüphane:** `data/catalog/generic/*.json`, salt okunur. Vite bu dosyaları tembel yüklenen parçalar olarak paketler.
- **Kullanıcı kütüphanesi:** IndexedDB veritabanı `voltcad-catalog`, depo `library`, anahtar `user`. Değer tek bir paket nesnesidir. Masaüstünde Electron'un IndexedDB'si kullanılır. Kütüphane, JSON paketi olarak dışa aktarılıp başka bilgisayara taşınabilir.
- **Proje katmanı:** pano projesinin eklenti verisinde (`panels.ext.catalog = {schema, items}`) tutulur. Bu veri `.vcad` dosyasına ve tarayıcı deposuna birlikte yazılır. Bir kayıt projede bir nesneye uygulanınca ya da bir sembole atanınca proje katmanına otomatik kopyalanır. Böylece `.vcad` dosyası kütüphanesiz açıldığında da başvurular çözülür.
- **Öncelik:** proje > kullanıcı > jenerik. Aynı kimlik birden çok katmanda varsa üstteki katman kazanır.

## İçe aktarma biçimleri

### CSV / sekme ayraçlı metin / XLSX

Excel çalışma kitabı iki yoldan okunabilir:
- doğrudan `.xlsx` olarak (ilk ya da seçilen sayfa);
- "CSV UTF-8" ya da "CSV (noktalı virgülle ayrılmış)" ile kaydedilmiş dosya olarak.

Okuma kuralları:
- Başlıklar Türkçe, İngilizce ve Almanca eşanlamlılarla eşlenir (`TARGET_FIELDS`). Birim ekleri tanınır: `Pk (kW)` değeri ×1000 ile W'a çevrilir.
- Ondalık ayracı her sütun için ayrı kestirilir (`prices.js` `detectDecimal`).
- Tür sütunu yoksa tür açıklamadan kestirilir. Açıklamadaki `C16`, `30 mA tip A` ve `NYY 5x10` gibi ifadeler eksik alanları doldurur.
- Satır numaraları boş satırlar atlanarak sayılır.

Başlıktaki birim değere uygulanır: `Icn [A]` sütunundaki 6000, 6 kA okunur. Birimi alana çevrilemeyen sütun alınmaz, uyarı yazılır. Hücredeki birim sayının hemen yanında aranır: `30 mA Tip A` 30 mA okunur. Kutup sütununda `1P+N` 2, `3P+N` 4 kutuptur.

`catalogCsv` aynı başlıklarla yazar. CSV gidiş-dönüşünde elektriksel alanlar korunur. `mech.module`, `functionTemplates`, `trip.curve_points` gibi yapısal alanlar CSV'de taşınmaz; tam aktarım için JSON paketi kullanılır.

XLSX okuyucunun okuduğu yapılar:
- `xl/workbook.xml` ve ilişkileri;
- `sharedStrings`: zengin metin (`<r>`) birleştirilir, fonetik `rPh` atlanır;
- satır içi dizgi (`inlineStr`);
- formül önbellek değeri (`str`, `n`);
- mantıksal değer (`b`).

Okumadığı yapılar: hücre biçimleri, tarih biçimlendirmesi ve birleştirilmiş hücreler. Sayısal hücreler sayı olarak döner.

### ETIM xChange (JSON)

Yapı kamuya açık tanımdan alındı. Alan adları büyük/küçük harf duyarsız okunur:

```text
kök → Supplier[] → Product[]
  ProductIdentification {ManufacturerName, ManufacturerProductNumber, ProductGtin[]}
  ProductDetails {ProductDescriptions[] {DescriptionLanguage, MinimalProductDescription | UniqueMainProductDescription | FullProductDescription}}
  EtimClassification[] {EtimReleaseVersion, EtimClassCode, EtimFeatures[] {EtimFeatureCode, EtimValueCode | EtimValueNumeric | EtimValueLogical | EtimValueRangeLower/Upper | EtimValueDetails, EtimUnitCode}}
  OtherClassifications[] (ECLASS)
  TradeItem[] {ItemIdentification {SupplierItemNumber}, … NetPrice / GrossListPrice, CurrencyCode}
```

- Açıklama dili tr > en > de sırasıyla seçilir.
- Birden çok ETIM sınıflandırması varsa en yeni sürüm alınır.
- **ETIM özellik kodları (EF…) otomatik olarak kayıt alanlarına eşlenmez.** Kodlar ETIM model sürümüne göre değişir ve doğrulanmamış kod dağıtılmaz. Bu yüzden `DEFAULT_FEATURE_MAP` boştur. Kullanıcı kendi eşleme tablosunu verir:

```json
{ "EF000000": { "path": "electrical.In", "type": "list" }, "EF000001": { "path": "electrical.Ue", "type": "num", "scale": 1 } }
```

  Eşleme tablosu `readEtimXChange` / `readBmecat` / `readCatalogFile` seçeneklerinde `featureMap` olarak verilir. Özelliklerin tümü `classification.features` içinde saklanır, böylece eşleme sonradan `applyFeatureMap` ile yeniden uygulanabilir.
- ETIM sınıfından tür eşlemesi (`DEFAULT_CLASS_MAP`) yalnız araştırma belgesindeki `EC000042 → MCB` örneğini içerir. Diğer sınıflar için açıklamadan kestirim yapılır ya da kullanıcı `classMap` verir.

### BMEcat (XML)

Desteklenen sürümler:
- **1.2:** `ARTICLE`, `SUPPLIER_AID`, `ARTICLE_DETAILS`, `ARTICLE_FEATURES`, `ARTICLE_PRICE_DETAILS`.
- **2005:** `PRODUCT`, `SUPPLIER_PID`, `PRODUCT_DETAILS`, `PRODUCT_FEATURES`, `PRODUCT_PRICE_DETAILS`.

Alınan alanlar:
- `REFERENCE_FEATURE_SYSTEM_NAME` değeri `ETIM-x.y` olan grup: ETIM sınıfı ve özellikleri (`FNAME`, `FVALUE*`, `FUNIT`).
- `ECLASS-…` grubu: ECLASS sınıfı.
- Üretici adı, `MANUFACTURER_PID/AID`, `INTERNATIONAL_PID`/`EAN` (GTIN), `PRICE_AMOUNT` ve `PRICE_CURRENCY` (varsayılan: başlıktaki `CURRENCY`).

XML ayrıştırıcı küçüktür ve hoşgörülüdür:
- ad alanı önekleri atılır;
- CDATA ve karakter varlıkları desteklenir;
- DTD ya da şema doğrulaması yapılmaz.

## Kapsam dışı

- Kapalı üretici biçimleri ve üretici veri paketleri desteklenmez; tersine mühendislik yapılmaz.
- ECLASS Advanced XML'in tam yapısı okunmaz. ECLASS kodu yalnız BMEcat ya da CSV ile gelir.
- `.vpart` paketi ve imzalı kütüphane dağıtımı bu dalgada yoktur (Dalga 4, E19).
