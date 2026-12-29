# Teknik şartname ve fiyat listesi içe aktarma (XLSX / PDF)

Dalga 3 "budget" birimi, S25'in (bütçe fiyatı, ihale metni / teknik şartname) Dalga 2'de kalan iki parçasını tamamlar:

1. **Teknik şartname (SARTNAME)**: Keşif kalemlerinden kalem kalem teknik tarif üretir. Kalemler MALIYET sekmesinden, poz eşlemeleri kullanıcının fiyat listesinden, teknik nitelikler cihaz kataloğundan gelir. Metinler kendi şablonlarımızdan (`forms/sartname/*.vform`) üretilir.
2. **Fiyat listesi içe aktarma (FIYATAL)**: XLSX, PDF ve CSV fiyat listelerini okur. Sütun eşleme sihirbazından geçen liste MALIYET'in fiyat listelerine eklenir.

Metraj → poz eşleme, keşif/maliyet özeti (MALIYET), CSV fiyat listesi ve hakediş ayrı komutlardadır (<!-- geliştirici -->`src/boqcost.js`, `src/prices.js`, `src/progress/`; <!-- /geliştirici -->bkz. [boqcost.md](boqcost.md), [progress.md](progress.md)). Bu birim yeni bir poz/keşif modülü ya da KESIF komutu eklemez. <!-- geliştirici -->`src/boqcost.js` yalnız okunur.<!-- /geliştirici -->

> **VoltCAD birim fiyat dağıtmaz.** Resmî ya da gerçek birim fiyatlar ve poz tarifleri programla gelmez. Kullanıcı kendi listesini (yayımlanmış birim fiyat cetveli, kurum listesi, tedarikçi teklifi) içe aktarır. Örnek listeler **kurgusaldır**: poz numaraları `ORN-…` biçimindedir, para birimi ISO 4217 deneme kodu `XTS`'dir.

- Kod:
  - `src/spec/sartname.js`: şartname üretici (saf mantık).
  - `src/prices.js`: `parsePriceList` satır girişi ve sütun eşleme sihirbazının mantığı.
  - `src/prices-pdf.js`: PDF tablo sezgisi ve PDF fiyat listesi yazıcı.
  - `src/ext/budget.js`: komutlar, pencereler, rapor kaynağı.
- Şablonlar:
  - `forms/sartname/teknik-sartname.vform`: tam teknik şartname.
  - `forms/sartname/kisa-tarif.vform`: poz başına kısa tarif listesi.
- Testler: `tests/budget.test.js`.

## Komutlar
AutoCAD'de bu işlerin komutu yoktur. İngilizce adlar kavramsaldır, Türkçe karşılıkları yanlarında verilmiştir.

| Komut | Türkçe | İş |
|---|---|---|
| `SPECGEN`, `TECHSPEC` | `SARTNAME`, `TEKNIKSARTNAME` | Teknik şartname penceresi: şablon seçimi, özet, uyarılar, önizleme; PDF / Word / metin / XLSX çıktısı; rapor yöneticisine ekleme |
| `PRICEIMPORT` | `FIYATAL`, `FIYATICEAKTAR` | XLSX / PDF / CSV fiyat listesini sütun eşleme sihirbazıyla MALIYET'e ekler |
| `PRICESAMPLE` | `FIYATORNEK` | Kurgusal örnek fiyat listesini XLSX ve PDF olarak kaydeder (sihirbazı denemek için) |

- Hesap → Keşif, maliyet ve hak ediş menüsü:
  - **Teknik şartname (keşif + katalog)** (`SARTNAME`; şeritte Hesap → Keşif ve rapor)
  - **Fiyat listesi içe aktar (XLSX/PDF/CSV, sütun eşleme)** (`FIYATAL`; Dosya → İçe aktar menüsünde de vardır)
- Üst çubuktaki "Dışa aktar ▾" düğmesi: **Teknik şartname (PDF)…** aynı SARTNAME penceresini açar.
- <!-- geliştirici -->Rapor yöneticisi (RAPORLAR): `sartname` veri kaynağı `registerReportSource` ile kaydedilir.<!-- /geliştirici --> SARTNAME penceresindeki **Rapor kitabına ekle** düğmesi seçili şablonu projeye özel rapor şablonu olarak ekler. Şartname, rapor kitabına (PDF), XLSX'e ve rapor paftasına diğer raporlarla birlikte girer. <!-- geliştirici -->`src/reports.js` değiştirilmemiştir.<!-- /geliştirici -->

## Teknik şartname

### Veri akışı
1. **Kalemler**: MALIYET'in kalemleri. Kablolar, MCB, KAK, ana şalter, pano, semboller/bloklar, kanal/boru ve ek kalemlerdir. MALIYET'te "hariç" işaretli kalemler şartnameye girmez.
2. **Poz**: Öncelik sırası şöyledir:
   1. MALIYET eşlemesi (elle ya da otomatik).
   2. Eşleme yoksa katalog kaydının poz numarası. Poz yüklü listelerde varsa tarifi de alınır.
3. **Katalog kaydı**: Öncelik sırası şöyledir:
   1. **Açık başvuru**: pano devresinin `catalogId` / `rcdCatalogId` / `cableCatalogId`, besleme kablosunun `cableCatalogId`, panonun `mainCatalogId` / `enclosureCatalogId` alanları ve çizimdeki sembol eklemelerinin `catalogId` alanı.  KAK kalemi yalnız devrenin KAK kaydına bağlanır; bu kayıt yoksa devrenin koruma kaydı ancak RCBO ya da RCD ise KAK kalemine bağlanır (MCB kaydı KAK maddesinde "bağlı" görünmez, KAK kaydı tahminle bulunur).
   2. **Tahmin** (proje > kullanıcı > jenerik kayıtlar):
      - kablo: seri + kesit (+ damar sayısı)
      - MCB: eğri + In + kutup
      - KAK: tip + IΔn + kutup
      - RCBO: eğri + In + tip + IΔn + kutup
      - ana şalter: In + kutup (önce MCCB, sonra MCB)

      Pano, sembol ve kanal için tahmin yapılmaz, çünkü tür belirsizdir.

   Aynı kaleme (ör. B16 1P) farklı nitelikte kayıtlar atanmışsa kalem, her seçimin kendi miktarıyla ayrı maddelere bölünür (1 adet 6 kA, 1 adet 10 kA). Kaydı atanmamış bölüm işaretlenir ve seçilen kaydın altına inmez. Seçilen kayıt katalogda bulunamazsa uyarı yazılır. Kayıtların ayrıştığı öbür nitelikler (ör. anma gerilimi) ortak maddeye yazılmaz, uyarıda söylenir.
4. **Nitelikler**: Katalog kaydından okunur: tür, üretici, seri, ürün kodu, kutup, eğri, In, Icn/Icu/Ics, IΔn, KAK tipi, Ue, damar, kesit, iletken, yalıtım, U0/U, iletken sınıfı, en yüksek iletken sıcaklığı, Sr, uk, güç, boyutlar, standart. Kalemin kendi değeri, kaydın aralığından önceliklidir. Örneğin "C16" kalemi için "6–63 A" yerine "16 A" yazılır. Kayıt yoksa yalnız kalem adından okunabilen nitelikler yazılır (kaynak "kalem").
5. **Durum**:

| Durum | Anlamı | Uyarı satırı |
|---|---|---|
| tam (`ok`) | poz + katalog kaydı var | yok |
| `nocatalog` | poz var, katalog kaydı yok | "katalog kaydı yok" |
| `nopoz` | poz eşlenmemiş | "poz eşlenmemiş" (+ katalog da yoksa ikinci uyarı) |
| `missing` | atanan poz yüklü listelerde yok | "poz listede bulunamadı" |

Uyarılar ilgili kalemin altında, PDF'te kırmızı paragraf olarak ve sonda "Uyarılar" listesinde görünür. Rapor satırlarında `kind: 'warning'`, durum sütununda ⚠ ile işaretlenir.

### Şablon biçimi (`forms/sartname/*.vform`)
Şablon, geçerli bir `.vform` rapor şablonudur (şema `voltcad.vform/1`, `source: "sartname"`). Rapor yöneticisinde tablo olarak basılırken bu sütunlar kullanılır: `no`, `poz`, `title`, `text`, `qty`, `unit`, `status`. Şartname metni `options.spec` altındadır (şema `voltcad.sartname/1`):

```json
"options": {
  "textWidth": 150,
  "spec": {
    "schema": "voltcad.sartname/1",
    "intro": ["… {PROJE} … {TARIH}"],
    "general": [{ "title": "Genel hükümler", "text": ["…"] }],
    "sections": [
      { "id": "kablo", "title": "Kablolar", "cats": ["Kablolar"], "kinds": [], "match": "",
        "intro": ["…"], "clauses": ["…"],
        "items": { "cable": "{item} kablo[[, iletken kesiti {attr.S}]] …", "default": "{item}: {qty} {unit}." } }
    ],
    "itemDefault": "{item}: {qty} {unit}.[[ Nitelikler: {attrs}.]]",
    "closing": [{ "title": "Muayene, deney ve kabul", "text": ["…"] }],
    "warnings": { "nopoz": "…", "missing": "…", "nocatalog": "…" },
    "attrsLimit": 8
  }
}
```

- **Bölüm seçimi**: Kalem, `cats` (MALIYET kategorisi), `kinds` (kalem türü) ve `match` (kalem adında düzenli ifade) koşullarının hepsine uyan ilk bölüme girer. Hiçbir bölüme uymayan kalem "Diğer kalemler" bölümüne gider.
- **Kalem şablonu**: Şu sırayla aranır: `items[alt tür]` → `items[tür]` → `items[katalog türü]` → `items.default` → `itemDefault`.
  - Türler: `cable`, `mcb`, `rcd`, `main`, `panel`, `symbol`, `linear`, `other`.
  - Sembol alt türleri: `luminaire`, `socket`, `switch`, `sensor`.
- **Yer tutucular**: `{ad}` ya da `{ad|varsayılan}`. Kullanılabilen adlar:
  - Kalem: `item`, `cat`, `qty`, `unit`, `poz`, `pozDesc`, `list`, `panels`.
  - Katalog: `catId`, `catDesc`, `catFrom`, `attrs` (ilk `attrsLimit` nitelik, "Etiket: değer; …").
  - Tek tek nitelikler: `attr.<anahtar>`. Anahtarlar: `kind`, `maker`, `series`, `partNo`, `orderNo`, `poles`, `curve`, `In`, `Icn`, `Icu`, `Ics`, `IdN`, `rcdType`, `Ue`, `cores`, `S`, `mat`, `insulation`, `U0U`, `cls`, `Tmax`, `Sr`, `uk`, `P`, `dims`, `std`.
  - Proje: `PROJE`, `TARIH`, `HAZIRLAYAN`, `BASLIK`, `PARA`.
- **İsteğe bağlı parça**: `[[ … ]]` içindeki yer tutuculardan biri boşsa parça tümüyle düşer. Örneğin `[[, kesit {attr.S}]]` kesit bilinmiyorsa yazılmaz.
- **Güvenlik**: Şablon dili ifade değerlendirmez; `eval` ya da `Function` kullanılmaz. Yalnız şablona verilen değişkenler okunur. `constructor` gibi kalıtılan adlar boş sayılır.
- **Projeye özel şablon**: SARTNAME → **Şablon yükle…** düğmesiyle bir `.vform` dosyası projeye eklenir. Aynı kimlikli yerleşik şablonun yerine geçer.

### Şablon metinlerinde başvurulan standart maddeleri
Metinler VoltCAD'e özgüdür. Standart metni kopyalanmamış, yalnız madde numarasıyla başvuru yapılmıştır.

- IEC 60364-5-52, **Madde 525**: gerilim düşümü (kesit hesabının ölçütü).
- TS HD 60364-4-41, **Madde 411.3.3**: ek koruma. Prizleri besleyen devrelerde IΔn ≤ 30 mA'lik kaçak akım düzeneği gerekir. Akım sınırı HD sürümünde 32 A'dir; IEC sürümünde 20 A'dir.
- IEC 61439-1, **Madde 10** (tasarım doğrulaması) ve **Madde 11** (rutin doğrulama). Ürün parçaları: IEC 61439-2 (güç panoları) ve IEC 61439-3 (uzman olmayanların kullandığı dağıtım panoları, DBO).
- Ürün standartları:
  - IEC 60898-1: MCB
  - IEC 61008-1: RCCB
  - IEC 60947-2: kompakt şalter
  - IEC 60228: iletkenler
  - IEC 60598-1: armatür
  - IEC 60884-1: priz
  - IEC 60669-1: anahtar
  - IEC 61386: boru
  - EN 50085: kablo kanalı
- HD 308 S2: damar renkleri.
- IEC 60364-6: ilk doğrulama.

Bu metinler jenerik şablondur. İdarenin genel/özel teknik şartnamesinin yerine geçmez; proje koşullarına göre düzenlenmelidir.

### Çıktılar
| Çıktı | İçerik |
|---|---|
| PDF (`specPdf`) | A4 dikey. Başlık; proje/tarih/hazırlayan; giriş; genel hükümler; bölümler (giriş, maddeler, kalem paragrafları: `[Poz …] kalem` + teknik tarif + uyarılar); kapanış; uyarılar; ekte poz listesi tablosu. Bölümler yer imlidir. |
| Word (`specPdf`, `DocxDoc`) | Aynı içerik, düzenlenebilir `.docx` belgesi olarak. |
| Metin (`specText`) | UTF-8 BOM'lu `.txt`; numaralı maddeler. |
| XLSX (`specTableRows`) | "Şartname" sayfası: madde, poz, poz tarifi, kalem, miktar, birim, katalog kimliği/kaynağı, nitelikler, metin, durum, uyarı. "Uyarılar" sayfası. |
| Rapor satırları (`specReportRows`) | Rapor motoru hücre içinde satır kaydırmaz. Bu yüzden uzun metinler sütun genişliğine göre devam satırlarına bölünür. |

Numaralandırma şöyledir: genel hükümler 1…g, bölümler g+1…, kalemler `bölüm.sıra`, kapanış en sonda.

## Fiyat listesi içe aktarma (FIYATAL)

### Dosya türleri
| Tür | Okuma |
|---|---|
| XLSX / XLSM | <!-- geliştirici -->`src/xlsx.js readWorkbook` <!-- /geliştirici -->(yalnız okuma). Tüm sayfalar okunur, sihirbazda sayfa seçilir. Sayısal hücreler sayı olarak alınır; ondalık ayraç kestirimine yalnız metin hücreleri girer. Yüzde sayı biçimli hücreler (yerleşik biçim 9/10 ya da `%` içeren özel biçim; Excel %5'i 0,05 saklar) gösterilen değere (5) çevrilir. Biçimi okunamayan 0 < değer < 1 sayısal Fire % / İşçilik % hücresi için uyarı verilir. Diğer biçimler, birleştirilmiş hücre ve formül yorumlanmaz; formülün son değeri okunur. |
| PDF | <!-- geliştirici -->`src/prices-pdf.js readPdfTable` <!-- /geliştirici -->(pdf.js metin katmanı; aşağıdaki tablo sezgisi). <!-- geliştirici -->Açma/kapama ve sayfa aralığı yardımcıları `src/pdfimport2.js`'ten gelir (`openPdf`, `closePdf`, `parsePageRange`).<!-- /geliştirici --> |
| CSV / TXT / TSV | <!-- geliştirici -->`src/prices.js` <!-- /geliştirici -->(ayraç kestirimi, Windows-1254/UTF-8/UTF-16 çözme). Ondalık ipucu ayraçtan alınır: `;` için `,`. |

### `parsePriceList` satır girişi
`parsePriceList(input, o)` artık CSV metninin yanında **satır dizisi** de alır (`(string|number)[][]`). CSV yolu önceki davranışı korur. Satır dizisi seçenekleri:

- `map`: sütun → alan (`['poz', 'desc', null, 'price', …]` ya da `{poz: 0, price: 3}`). Verilirse başlık yalnız atlanır.
- `headerRow`: başlık satırı indeksi. `−1` başlık yok demektir. Verilmezse ilk 40 satırda `findHeaderRow` ile en iyi başlık aranır, böylece başlığın üstündeki unvan ve tarih satırları atlanır.
- `firstRow` / `lastRow`: veri satırı aralığı.
- `skipRepeatedHeaders` (varsayılan açık): başlıkla aynı satırlar atlanır. PDF'te her sayfada yinelenen başlık böyle temizlenir.
- `lineLabels`: uyarılarda satır numarası yerine etiket gösterilir. PDF'te etiket "s.2 sat.14" biçimindedir.
- `decimalHint`: metin hücreleri için ondalık ipucu.

### Sütun eşleme sihirbazı
- `suggestMapping(rows)`:
  1. Başlık satırını bulur (`findHeaderRow`).
  2. Başlık hücrelerini mevcut eşanlamlılarla eşler (`mapHeader`: Poz No, Tanım, Birim, Birim Fiyat, Para Birimi, Fire %, İşçilik %, Kategori, Eşleşme, Not).
  3. Tanınmayan sütunların alanını içerikten tahmin eder (`guessColumnKind`). Paylar sütundaki dolu hücrelere göre hesaplanır:

| Tahmin | Koşul |
|---|---|
| para birimi | hücrelerin ≥ %80'i tanınan kod |
| birim | ≥ %70'i tanınan birim |
| fire % | ≥ %80'i sayı, `%` işareti var, değerler 0–100 aralığında |
| fiyat | ≥ %80'i sayı |
| poz | ≥ %80'i boşluksuz, rakam içeren kod ve ≥ %90'ı tekil |
| tanım | ortalama uzunluk ≥ 6 ve ≥ %70'i harf içerir |

  Başlık eşleşmesi önceliklidir ve bir alan yalnız bir sütuna atanır.
- **Zorunlu alanlar**: Birim Fiyat ve (Poz No ya da Tanım). Eksikse içe aktarma yapılmaz (`mappingMissing`).
- **Pencere**:
  - sayfa seçimi, başlık satırı (1'den; 0 = başlık yok), ondalık ayracı (kendiliğinden / virgül / nokta), liste adı, varsayılan para birimi
  - her sütunun üstünde alan seçimi
  - ilk 14 satırın önizlemesi
  - canlı özet: okunacak poz sayısı ve ilk uyarılar
- **Eşlemeyi hatırlama**: Eşleme projede saklanır ve aynı başlıklı dosyada yeniden önerilir. Aynı düzendeki sonraki dosyada eşleme kendiliğinden uygulanır.
- **İçe aktarma**: Liste MALIYET fiyat listelerine eklenir. Aynı adlı liste varsa yerine konur ve kimliği korunur, böylece eşlemeler poz numarasıyla korunur. Sonra eşlenmemiş kalemler otomatik eşlenir; elle yapılmış eşlemeler korunur. Yeni para birimleri için kur alanı açılır. Açık MALIYET sekmesi hemen yeniden çizilir (`refreshCostView`).

### PDF tablo sezgisi (x–y aralık kümelemesi)
Metin tabanlı PDF'lerde tablo çizgileri güvenilir değildir. Bu yüzden sütunlar yalnız yazıların konumundan bulunur. Ölçüler punto, h yazı yüksekliğidir.

1. **Parçalar**: pdf.js `getTextContent` parçalarından (sayfa, x, y = taban çizgisi, genişlik, h) alınır. Döndürülmüş ya da eğik yazılar (filigran, dikey başlık) atlanır.
2. **Satırlar**: Taban çizgisi farkı ≤ 0,45·h olan parçalar aynı satırdır.
3. **Hücre parçaları**: Aralığı < 0,55·h olan parçalar birleşir (sözcükler, yazı tipi değişimi).
4. **Sütunlar**:
   - En az 2 parçalı satırların x kapsama histogramı (1 pt kutular) çıkarılır. Kapsaması ≤ 0,05·N olan kutular boşluktur.
   - Bir parçası iki sütuna taşan satırlar (üst/alt bilgi, başlık bloğu) tablo dışı sayılır. Histogram yalnız tablo satırlarıyla yinelenir (en çok 4 tur).
   - Başlık satırı varsa her başlık hücresi bir sütun çapasıdır. Aynı sütuna düşen iki başlık sütunu böler. Boşluğa düşen başlık yeni sütun açar; seyrek doldurulmuş sütunlar böyle korunur. Başlık, fiyat listesi başlık eşanlamlılarıyla tanınır.
5. **Hücre yerleştirme**: Ham parçalar tek tek en çok örtüştükleri sütuna yerleştirilir. Böylece sütun sınırına dayanan uzun bir tanım komşu hücreyle birleşmez.
6. **Tablo blokları**: Satır aralığı 2,6 × (ortanca satır adımı) değerini aşan yerde blok kesilir. 2'den az tablo satırı olan bloklar atılır (alt bilgi, tek satırlık not). Ancak tablo dışı bir satırın (grup başlığı) hemen altında (≤ 2,6 × satır adımı) duran ve anahtar sütunlarının tümü dolu (poz + fiyat) tek satır tutulur: tek kalemli bölüm ("2. PANOLAR" altında bir kalem) böyle kaybolmaz.
   - **Grup / bölüm başlıkları** (`isSectionHeading`): tek dolu hücreli (ya da sütunlara taşan tek parçalı) satır; metni numaralı bölüm başlığı ("2. PANOLAR", "1.3 Kablolar", "IV) Aydınlatma") ya da en az 3 harfli ve küçük harfsizdir; önceki satırla aralığı satır adımının ≥ %85'idir. Bu satırlar atlanır (`stats.headings`, sihirbazda "grup başlığı atlandı") ve kaydırılmış hücre olarak önceki kaleme ya da tablo başlığına eklenmez.
7. **Kaydırılmış hücreler**: Hücre metinleri üstten hizalıdır. Bu yüzden önceki satırın hemen altındaki (< 1,7·h) satır, şu iki koşulu sağlıyorsa önceki satırın hücrelerine eklenir:
   - "anahtar" sütunlarından hiçbirini doldurmuyor. Anahtar sütunlar, tablo satırlarının ≥ %90'ında dolu olan sütunlardan soldaki ilki (poz) ile sayısal olanlardır (fiyat).
   - Doluluğu tipik satırın yarısını aşmıyor.
   - Grup başlığı değil (yukarıya bakınız; kaydırılmış satırlar satır adımından daha sık dizilir).

   Başlığın kaydırılmış hücresi ("Para" / "Birimi") de aynı yolla birleşir.
8. **Son temizlik**: Çıktıda hep boş kalan sütunlar (yalnız tablo dışı yazıların doldurduğu sütunlar) atılır.

Parametreler `PDF_TABLE_DEFAULTS` içindedir: `yTol`, `wordGap`, `noise`, `blockGap`, `contGap`, `keyFill`, `minCells`, `straddle`.

### Kabul (testler)
- **Kendi örnek listemiz**: 42 kalemlik KURGUSAL liste; Türkçe büyük/küçük harfler, kaydırılan uzun tanımlar, binlik ayraçlı tutarlar, boş hücreler ve iki para birimi içerir.
  - **XLSX**: başlık üstünde unvan satırları vardır.
  - **PDF**: `priceListPdf`, A4 yatay, birden çok sayfa; her sayfada başlık, üst/alt bilgi ve kaydırılmış hücreler vardır.

  Her iki yoldan da **%100 satır** okunur ve sonuç **CSV yoluyla aynı `parsePriceList` sonucunu** verir. Eklentideki `readPriceSource` → `initialMapping` → `parseWithMapping` zinciri de XLSX, PDF ve CSV için aynı listeyi üretir.
- **Şartname**: Eşlenmiş (pozlu) her kalemde poz no ve katalog niteliği bulunur. Eşlenmemiş ya da pozu listede olmayan her kalem bir uyarı satırı üretir. Hariç kalemler şartnameye girmez. Açık katalog başvurusu tahminin önüne geçer. Katalog `poz_no` alanı poz kaynağı olarak kullanılır.

## Varsayımlar ve sınırlar
- **Taranmış PDF**: Görüntü olarak taranmış PDF okunamaz, çünkü OCR yoktur. Metin katmanı olmayan dosyada "tablo bulunamadı" uyarısı verilir.
- **Tablo yapısı**: Çok sütunlu sayfa düzeni (yan yana iki tablo) ve birleştirilmiş başlık hücreleri sezgiyi şaşırtabilir. Bu durumda sihirbazda başlık satırı ve sütun alanları elle düzeltilir.
- **Grup başlıkları**: Tek hücreli grup başlığı satırları ("KABLOLAR") tablo dışı sayılır. Kategori bilgisi bu satırlardan alınmaz. Satır aralığı tablo satır adımına eşit olan PDF'lerde büyük harfle yazılmış gerçek bir kaydırılmış tanım satırı grup başlığı sanılıp atlanabilir; küçük harfli ya da numarasız karışık harfli bir grup başlığı ise kaydırılmış hücre sanılabilir. Bu durumda sihirbaz önizlemesinden denetlenmelidir.
- **XLSX**: Okuyucu en küçük alt kümedir. Paylaşılan dizgi, satır içi dizgi, sayı ve mantıksal hücreler okunur; tarih biçimi yorumlanmaz.
- **Katalog tahmini**: Yalnız kablo, MCB, RCBO, MCCB, KAK ve ana şalter için yapılır. Tahmine dayanan madde bütün çıktılarda metnin içinde "TAHMİN" yazısıyla ve altındaki uyarıyla işaretlenir; katalogdaki adaylar bir nitelikte ayrışıyorsa (ör. 6 kA / 10 kA) o nitelik şart olarak yazılmaz, uyarıda adaylarıyla söylenir; kesin seçim için KATALOG ile kayıt atanmalıdır. Jenerik kayıtlar tipik değerlerdir.
- **Şablon metinleri**: Jeneriktir ve hukuki/sözleşme metni değildir. İdare şartnamesiyle birlikte gözden geçirilmelidir.
- **Kalıcılık**: Projede (`.vcad`) saklananlar: seçili şablon, hazırlayan, projeye özel şablonlar ve hatırlanan sütun eşlemeleri. Fiyat listeleri ve eşlemeler MALIYET'in verisindedir. Şartname bir çizim nesnesi değildir. DXF'e yalnız rapor paftası olarak (RAPORLAR → pafta) girer.
