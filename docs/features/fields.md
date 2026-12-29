# Canlı alanlar (FIELD)

**Ne yapar:** Yazıların (TEXT), çok satırlı yazıların (MTEXT) ve blok özniteliklerinin (antet) içine kendi kendini güncelleyen alanlar koyar. Alanlar şunları gösterebilir:

- tarih: bugün, kayıt tarihi, çizdirme tarihi;
- dosya adı ya da yolu;
- pafta adı, pafta numarası ve toplam pafta sayısı;
- görünüm penceresi ölçeği;
- proje bilgileri: proje adı, yer, yapı sahibi, müellif, proje tarihi;
- özel çizim özellikleri;
- nesne özellikleri: alan, uzunluk, çevre, yarıçap, açı, katman, blok adı, öznitelik;
- formüller.

Bir yazıda düz metinle karışık, istenildiği kadar alan olabilir ("Pafta %<PAFTANO|00>% / %<PAFTASAYISI|00>%").

Yeni paftadaki (LAYOUTNEW) ve ANTET komutuyla eklenen antetin alanları kendiliğinden canlıdır:
- her zaman canlı: pafta adı, pafta no, ölçek ve tarih;
- proje verisinden geliyorsa canlı: proje adı, yer, yapı sahibi ve müellif.

<!-- geliştirici -->Mantık `src/fields.js` dosyasındadır, komutlar ve arayüz `src/ext/fields.js` dosyasında.<!-- /geliştirici -->

## Komutlar

| Komut | Takma adlar | İş |
|---|---|---|
| `FIELD` | `ALANEKLE`, `ALANDUZENLE` | Alan iletişim kutusu (ayrıntılar aşağıda). |
| `UPDATEFIELD` | `ALANGUNCELLE` | Seçili nesnelerin alanlarını günceller; seçim yoksa çizimdeki (model + paftalar) tüm alanları günceller. Geri alınabilir. FIELDEVAL'den bağımsız her zaman değerlendirir. |
| `FIELDDISPLAY` | `ALANGOSTER` | Alanların gri arka planını açar/kapatır. Arka plan yalnız ekranda görünür; PDF'e, PNG'ye ve DXF'e geçmez. Değeri boş alanın yerinde küçük bir gri kutu çizilir. |
| `FIELDEVAL` | `ALANDEGERLENDIR`, `ALANAYAR` | Alanların hangi olaylarda kendiliğinden güncelleneceği (aşağıya bakın). Aynı pencerede FIELDDISPLAY ayarı ve yeni kodların AutoCAD sözdiziminde üretilmesi seçeneği de var. LISP'te `(setvar "FIELDEVAL" n)` (0–31) ve `(setvar "FIELDDISPLAY" 0/1)` aynı ayarı değiştirir. |
| `DWGPROPS` | `CIZIMOZELLIKLERI`, `OZELOZELLIK` | Proje bilgileri ve özel özellikler (ad/değer). Kaydedilince alanlar güncellenir. Proje bilgileri hesap raporu (RAPOR) ile ortaktır. |
| `FIELDTOTEXT` | `ALANIMETNECEVIR`, `ALANKALDIR` | Seçili nesnelerdeki alanları düz metne çevirir; görünen değer kalır. |
| `REGEN` | `RE`, `YENIDENOLUSTUR` | Çizimi yeniden oluşturur. Alanlar FIELDEVAL'in "yeniden oluşturma" bitine göre güncellenir. |

`FIELD` iletişim kutusu:
1. Kategoriden ve listeden alanı seçin.
2. Biçimini seçin (tarih biçimi, dosya gösterimi, harf durumu, basamak, birim ve ondalık).
3. Alan kodunu ve önizlemeyi görün.

Alanın gideceği yer seçime göre değişir:
- **Seçim yok:** "Ekle…" ile alan yeni bir yazı olarak tıklanan noktaya yerleşir (imleçte önizleme görünür).
- **Tek yazı ya da MTEXT seçili:** Yazının şablonu düzenlenir. Seçilen alan kodu imlece eklenir ya da şablonun yerine konur.
- **Tek öznitelikli blok seçili (antet):** Öznitelik seçilir ve şablonu düzenlenir.

"Nesne özelliği" için önce "Nesne seç…" ile hedef nesne seçilir. Nesneye kalıcı bir alan kimliği verilir (`_fid`, örn. `FJWK884UQ`).

"Kodu kopyala" alan kodunu panoya alır. Kod herhangi bir yazıya ya da özniteliğe yapıştırılabilir. Örneğin modeldeki bir odanın alanını paftadaki bir yazıda göstermek için: modelde FIELD ile kodu üretip kopyalayın, sonra paftada yazıya yapıştırın.

**Yazarak alan girme:** TEXT, MTEXT, öznitelik ya da Özellik paneliyle yazıya alan kodu yazılırsa yazı alana dönüşür. LISP `entmake`/`entmod` ile yazılan kodlar da dönüşür. Örnek: `Tarih: %<TARIH>%`. Dönüşüm için şablondaki tüm alanların tanınması gerekir. Tanınmayan kod içeren yazı düz metin kalır; böylece "%<" içeren sıradan yazılar bozulmaz.

## Sözdizimi

Alan `%<` ile başlar, `>%` ile biter. İç içe olabilir. İki yazım vardır.

**VoltCAD** (Türkçe anahtar, büyük/küçük harf ve Türkçe harf duyarsız):
- yalın: `%<AD>%`
- biçimli: `%<AD|biçim>%`
- bağımsız değişkenli: `%<AD:değişken|biçim>%`

**AutoCAD:** `%<\AcVar …>%`, `%<\AcSm …>%`, `%<\AcObjProp Object(%<\_ObjId kimlik>%).Özellik>%`, `%<\AcExpr …>%`. Biçim `\f "…"` ile verilir.

| Alan | VoltCAD | AutoCAD karşılığı | Değer |
|---|---|---|---|
| Tarih (bugün) | `TARIH` | `\AcVar Date` | Değerlendirme anı |
| Kayıt tarihi | `KAYITTARIHI` | `\AcVar SaveDate` | DXF kaydında yenilenir; ilk değeri oluşturma anıdır |
| Çizdirme tarihi | `CIZIMTARIHI` | `\AcVar PlotDate` | PDF/PUBLISH'te yenilenir; henüz çizdirilmediyse `----` |
| Oluşturma tarihi | `OLUSTURMATARIHI` | `\AcVar CreateDate` | İlk değerlendirme anı (sonra sabit) |
| Dosya | `DOSYA`, `DOSYAADI`, `DOSYAYOLU`, `KLASOR` | `\AcVar Filename` | Biçim `%fnN` (aşağıda) |
| Pafta adı | `PAFTA` | `\AcVar CTab`, `\AcSm Sheet.Title` | Alanın bulunduğu pafta; modelde `Model` |
| Pafta no | `PAFTANO` | `\AcSm Sheet.Number` | Pafta sekme sırası (1'den); modelde boş |
| Sayfa no | `SAYFANO` | — | `SAYFA` ile verilen numara, boşsa sekme sırası. Modelde boş |
| Pafta sayısı | `PAFTASAYISI` | `\AcSm SheetSet.SheetCount` | Çizimdeki pafta sayısı |
| Ölçek | `OLCEK` | — | Paftanın görünüm pencerelerinin 1:N değerleri; modelde boş |
| Proje adı | `PROJE` | `\AcVar Title`, `\AcSm SheetSet.ProjectName` | Proje verisi; boşsa uzantısız dosya adı |
| Yer / yapı sahibi / müellif / proje tarihi | `YER`, `YAPISAHIBI`, `MUELLIF`, `PROJETARIHI` | `\AcVar Author` (müellif) | Proje verisi (DWGPROPS / RAPOR) |
| Özel özellik | `OZEL:Ad` | `\AcVar CustomDP.Ad` (`Subject`, `Keywords`, `Comments` de) | DWGPROPS özel özelliği; yoksa `####` |
| Nesne özelliği | `NESNE:kimlik.Özellik` | `\AcObjProp Object(%<\_ObjId kimlik>%).Özellik` | Aşağıdaki tablo |
| Formül | `HESAP:ifade` | `\AcExpr ifade` | Dört işlem; iç içe alanlar sayısal ham değerleriyle |

Nesne özellikleri:

| VoltCAD | AutoCAD | Değer |
|---|---|---|
| `ALAN` | `Area` | MEASUREGEOM ile aynı hesap; açık nesne kirişle kapatılır |
| `UZUNLUK` | `Length` | Çizgi, polyline (yaylı), yay, spline, elips, 3B polyline |
| `CEVRE` | `Circumference` | Daire, elips, tarama, kapalı polyline |
| `YARICAP` | `Radius` | Daire ve yay |
| `CAP` | `Diameter` | Daire ve yay |
| `ACI` | `Angle` | Çizgi yönü (0–360°), yayın tarama açısı, yazı ya da blok dönüklüğü |
| `X`, `Y` | `X`, `Y` | Ekleme noktası, merkez ya da ilk köşe |
| `KATMAN` | `Layer` | Katman adı |
| `AD` | `EffectiveName` | Blok adı |
| `YAZI` | `TextString` | Biçim kodları ayıklanmış yazı |
| `OZNITELIK.ETİKET` | `Attribute.ETİKET` | Blok özniteliğinin değeri |

Alan, yazının bulunduğu yerden bağımsız olarak hedef nesneyi modelde ve tüm paftalarda arar.

## Biçimler

**Tarih:** .NET/AutoCAD özel biçim belirteçleri kullanılır. Ay ve gün adları Türkçedir.

| Belirteç | Anlamı |
|---|---|
| `d`, `dd`, `ddd`, `dddd` | Gün, iki basamaklı gün, kısa gün adı (Cmt), gün adı (Cumartesi) |
| `M`, `MM`, `MMM`, `MMMM` | Ay, iki basamaklı ay, kısa ay adı (Kas), ay adı (Kasım) |
| `yy`, `yyyy` | Yıl |
| `H`, `HH`, `h`, `hh` | Saat (24 ve 12 saatlik) |
| `m`, `mm`, `s`, `ss` | Dakika, saniye |
| `tt` | ÖÖ / ÖS |
| `"metin"`, `\x` | Sabit metin |

Tek harfli standart biçimler de çalışır: `d` → 28.11.2026 (`dd.MM.yyyy`), `D` → `d MMMM yyyy dddd`, `t` → `HH:mm` vb. Varsayılan biçim gün.ay.yıldır, yani 28.11.2026.

**Dosya (`%fnN`):** N, AutoCAD bitlerinin toplamıdır. 1 = klasör, 2 = ad, 4 = uzantıyı gizle.

| Kod | Sonuç |
|---|---|
| `%fn2` | `Konut.dxf` (varsayılan) |
| `%fn6` | `Konut` |
| `%fn3` | Tam yol |
| `%fn7` | Uzantısız tam yol |
| `%fn1` | Klasör |

Tarayıcıda dosya yolu bilinmez; yol yerine yalnız ad yazılır. Masaüstünde açılan ya da kaydedilen dosyanın yolu kullanılır.

**Harf durumu:**

| AutoCAD | VoltCAD | Sonuç |
|---|---|---|
| `%tc1` | `BUYUK` | BÜYÜK |
| `%tc2` | `KUCUK` | küçük |
| `%tc3` | `ILKBUYUK` | İlk harf büyük |
| `%tc4` | `BASLIK` | Başlık Biçimi |

Türkçe yerel kuralları uygulanır: i → İ, I → ı.

**Sayı (VoltCAD):** Belirteçler `;` ya da boşlukla ayrılır.

| Belirteç | İş |
|---|---|
| hane sayısı (`2`) | Ondalık hane |
| `00`, `000` | Basamak dolgusu, örn. pafta no 01 |
| birim (`mm cm m km` ya da `mm2 cm2 m2 ha km2`, `m²` de olur) | Çizim biriminden (INSUNITS) dönüştürür |
| `+` | Birim adını ekler |
| `,` ya da `.` | Ondalık ayırıcı. Varsayılan virgül |
| `BINLIK` | Binlik ayırıcı |
| `KISA` | Sondaki sıfırları atar |

Örnek: `%<NESNE:F1.ALAN|m2;2;+>%` → `12,50 m²`.

**Sayı (AutoCAD):**

| Kod | İş |
|---|---|
| `%lu2` | Ondalık gösterim |
| `%lu1` | Bilimsel gösterim |
| `%lu3` `%lu4` `%lu5` | Mühendislik, mimari, kesirli (`%pr` hane; paydada 2 üzeri) |
| `%lu6` | Çizimin uzunluk birimi (LUNITS) |
| `%au0`–`%au5` | Açı: ondalık derece, derece/dakika/saniye, grad, radyan, kerteriz, çizimin açı birimi |
| `%prN` | Hane sayısı |
| `%ct8[k]` | Çarpan, örn. mm² → m² için `1e-006` |
| `%ds44` / `%ds46` | Ondalık ayırıcı: virgül / nokta. Varsayılan nokta |
| `%thNN` | Binlik ayırıcı |
| `%ps[ön,son]` | Önek ve sonek |
| `%zs8` | Sondaki sıfırları at |

FIELD iletişim kutusu, seçilen birim ve hane ayarlarından iki sözdiziminde de aynı sonucu veren kodu üretir. <!-- geliştirici -->Testte doğrulanır.<!-- /geliştirici -->

**Ölçek:** `N` sayının yerini tutar. Varsayılan `1/N` (antetteki ÖLÇEK yazısıyla aynı). Örnekler: `%<OLCEK|1:N>%` → `1:50`, büyütmede `2:1`. Birden çok farklı ölçekli pencere varsa değerler `, ` ile ayrılır. <!-- geliştirici -->Yuvarlama `titleblock.js scaleText` ile aynıdır.<!-- /geliştirici -->

## Değerlendirme

- **Saklama:** Yazının metni her zaman alanın değerlendirilmiş hâlidir. Bu yüzden ekran, PDF, SVG, DXF R12 ve başka CAD programları değeri görür. Varlıkta ayrıca şu alanlar tutulur:
  - `_fld`: şablon, yani alan kodlu özgün metin;
  - `_fldv`: son değer;
  - `_fldc`: alan başına önbellek (kayıt ve çizdirme tarihleri, ms).
  Bunlar `.vcad` ile kayıpsız saklanır.
- **Olaylar (FIELDEVAL, AutoCAD bitleri):**

  | Bit | Olay |
  |---|---|
  | 1 | Açılış (DWG/DXF/.vcad, yeni çizim, pafta ilk kez açıldığında) |
  | 2 | DXF 2004 kaydı |
  | 4 | Çizdirme (Ctrl+P PDF, PUBLISH) |
  | 16 | Yeniden oluşturma: REGEN ve her değişiklikten ~150 ms sonra |

  Varsayılan değer 31'dir. Bu yüzden nesne alanları canlı izlenir: odayı büyütünce alanı yazan yazı hemen değişir.

  Kapalı olaylarda alan son değerini korur. Kayıt tarihi yalnız kayıtta, çizdirme tarihi yalnız çizdirmede yenilenir. `UPDATEFIELD` her zaman değerlendirir. 8 (eTransmit) saklanır ama VoltCAD'de karşılığı yoktur.
- **Elle değiştirme:** Alanlı yazının metni elle değiştirilirse (Özellik paneli, DDEDIT, başka CAD) şu kurallar uygulanır:
  - yeni metin alan kodu içeriyorsa yeni şablon olur;
  - şablonun şimdiki değerine eşitse alan korunur. Boşluk farkı yok sayılır;
  - değilse alan düz metne çevrilir (AutoCAD'de alanın üzerine yazmak gibi).

  Geri al alanı geri getirir.
- **Hatalı alan:** Değerlendirilemeyen alan `####` yazılır. Nedenleri: nesne silinmiş, özellik bu nesnede yok, özel özellik tanımsız ya da formül hatalı. Hedef nesnenin silinmesi geri alınınca değer geri gelir. Değeri boş alan (ör. proje yeri girilmemiş) boş yazılır. AutoCAD bunun yerine `----` gösterir.
- **Nesne kimliği:** Hedef nesneye kalıcı kimlik `_fid` verilir. Kimlik verilirken geri al/yinele kayıtlarına da işlenir; böylece geri alınan bir değişiklik bağı koparmaz. Nesne kopyalanınca kimlik ilk nesnede kalır (modeldeki ya da aynı alanda küçük nesne numaralı olan), kopyadan silinir. Yalnız nesne ya da yalnız alan kopyalanırsa alan özgün nesneyi izler. İkisi birlikte kopyalanırsa (kat, oda + etiketi; KOPYA, AYNA, DİZİ, pano) kopyadaki alan kopya nesneyi izler.
- **Formül:** Güvenli bir ayrıştırıcı kullanılır; `eval` yoktur. Desteklenenler:
  - sayılar, `+ − * / ^ ( )`, tekli eksi;
  - `sqrt`, `abs`, `round`, `floor`, `ceil`, `min`, `max` (Türkçe `karekok`, `mutlak`, `yuvarla`), `pi`.

  İç içe alanlar biçimsiz ham değerleriyle girer. Nesne alanı çizim biriminde, pafta no sayı olarak girer. Örnek: `%<HESAP:%<NESNE:F1.ALAN>%/1000000*2|1>%` → `25,0`.
- **MTEXT:** Alan değerindeki `\`, `{`, `}` ve satır sonu kaçışlanır (`\\`, `\{`, `\}`, `\P`). Böylece dosya yolu gibi değerler biçim kodu sanılmaz.

## Antet

<!-- geliştirici -->`titleblock.js`'teki `frameEntities(doc, W, H, değerler, canlı)` yeni bir bağımsız değişken alır: `{ETİKET: kod}` ya da `{meta, fileBase}`.<!-- /geliştirici --> Öznitelik ilk değerle başlar; alan kodu onunla saklanır.

Kodlar (`TB_FIELD_CODES`):

| Öznitelik | Kod |
|---|---|
| PROJE | `%<PROJE>%` |
| YER | `%<YER>%` |
| YAPI_SAHIBI | `%<YAPISAHIBI>%` |
| MUELLIF | `%<MUELLIF>%` |
| PAFTA_ADI | `%<PAFTA>%` |
| PAFTA_NO | `%<SAYFANO\|00>%` (yeni antet); `%<PAFTANO\|00>%` (sekme sırası) |
| OLCEK | `%<OLCEK>%` |
| TARIH | `%<KAYITTARIHI>%` |

REV, ÇİZEN, KONTROL ve KÂĞIT sabit metindir.

Proje alanlarının canlı olup olmayacağına `titleFieldCodes` karar verir. Verilen değer proje verisiyle aynıysa canlıdır (boş değerler dahil; proje bilgisi sonradan girilince antet dolar). Kullanıcının yazdığı farklı başlık sabit kalır.

Pencere ölçeği değişince <!-- geliştirici -->`main.js updateTitleScale` <!-- /geliştirici -->boş ya da önceden otomatik yazılmış ÖLÇEK özniteliğine `1/N` yazar (`titleblock.js autoScaleAttrib`). Canlı alan taşıyan ÖLÇEK özniteliği atlanır; değerini alan güncellemesi kendi biçimiyle yazar. Böylece `%<OLCEK|1:N>%` gibi biçimli bir alan ilk pencere oluşturulunca düz metne dönmez.

## DXF taşıma

- **Değer:** DXF 2004'te TEXT, MTEXT ve ATTRIB metni değerlendirilmiş değer olarak yazılır. Kayıttan hemen önce, yazıcının ilk çağrısında, alanlar "kayıt" olayıyla güncellenir.
- **Şablon:** Varlığın kendi grup kodlarının sonuna (INSERT'te ATTRIB/SEQEND'den önce) `1001 VOLTCAD_FIELD` XDATA'sı eklenir.

  | Grup | İçerik |
  |---|---|
  | `1000 VCF1` | Sürüm |
  | `1000 …` | 240 karakterlik parçalar hâlinde JSON |

  JSON'un biçimi:

  | Anahtar | İçerik |
  |---|---|
  | `{f, v, c}` | Yazı için şablon, son değer ve önbellek |
  | `{a: {ETİKET: {f, v, c}}}` | Blok öznitelikleri |
  | `id` | Hedef nesne kimliği |

  JSON yalnız ASCII'dir:
  - ASCII dışı karakterler `\uXXXX` olarak yazılır;
  - boşluk `\u0020` olarak yazılır (parça başı/sonu boşlukları okuyucularda kırpılabilir);
  - `\U+` dizisi `\\\u0055+` olarak yazılır (DXF `\U+XXXX` kaçışıyla karışmaz);
  - `^` işareti `\u005e` olarak yazılır (DXF dizgisinde `^` + denetim harfi, ör. `^J`, okuyucularda denetim karakterine çözülür; JSON bozulur ve alan açılışta kaybolurdu).

  DXF 1000 dizgisi en çok 255 bayt olduğundan uzun şablonlar parçalanır. APPID kaydı yalnız alan yazıldığında eklenir. Alan olmayan çizimde dosya değişmez.
- <!-- geliştirici -->**Okuma:** LibreDWG ile açılışta yükleme kancası XDATA'yı okur, şablonu geri yükler ve kaydı `xdata`'dan çıkarır.<!-- /geliştirici --> Model ve pafta varlıkları okunur. libredwg-web'in R2004 uygulama adı bozulması `dxfcompat.decodeAppName` ile çözülür.
- **Başka CAD'de değiştirilmiş yazı:** Yazı başka CAD'de değiştirildiyse (metin son değerden farklıysa) alan düz metne çevrilir.
- <!-- geliştirici -->**Doğrulama:** Testte iki gidiş-dönüş yapılır (yazım → LibreDWG okuma → yazım → okuma).<!-- /geliştirici --> Şablonlar, nesne kimliği, öznitelik alanları ve önbellek korunur. Geri yüklenen nesne alanı nesne değişince güncellenir. ezdxf kuruluysa `recover` 0 hata ve XDATA varlığı da denetlenir.

## Çizdirme (PDF / PUBLISH)

<!-- geliştirici -->`pdf.js` her sayfayı çizmeden önce `registerPlotHook` kancalarını çağırır.<!-- /geliştirici --> Bütün alanlar çizdirmeden hemen önce güncellenir. PUBLISH'te sayfalar için bir kez (1,5 sn içinde) güncellenir. Böylece çizdirme tarihi, pafta no ve dosya adı PDF'e güncel değerle çıkar. Paftadaki model pencerelerinde görünen model yazıları da güncellenir.

## Eklenti altyapısı (ext-api)

<!-- geliştirici -->`src/ext-api.js` dosyasına üç genel kanca eklendi:<!-- /geliştirici -->
- `registerInit((host) => void)`: uygulama hazır olduğunda (`setHost`) bir kez çalışır. Dinleyici ve ekran kaplaması kurmak için kullanılır.
- `registerPlotHook((doc, opts) => void)`: PDF sayfası çizilmeden önce çalışır.
- `registerSavePathHook((yol) => boolean)`: masaüstünde DXF kaydının hedef yolu diyalogdan sonra belli olunca çalışır. Bir kanca `true` dönerse DXF yeni yolla yeniden yazılır (`savePathNeedsRewrite`).

Çekirdekte yapılan küçük değişiklikler:
- <!-- geliştirici -->`pdf.js`: kanca çağrısı.<!-- /geliştirici -->
- `titleblock.js`: `frameEntities` canlı bağımsız değişkeni, `TB_FIELD_CODES`, `titleFieldCodes`, `autoScaleAttrib`.
- `main.js`: ANTET ve LAYOUTNEW çağrılarına `{ meta, fileBase }` eklendi; `updateTitleScale` canlı ÖLÇEK alanını atlar; `saveDxf` kayıt yolu kancasını çağırır.

**Kaydederken güncelleme:** FIELDEVAL'de kayıt açıksa alanlar .vcad, DXF R12, DXF 2004 / 2018 ve DWG kaydından hemen önce güncellenir. Güncelleme geri alma listesine adım eklemez.

**Kayıtta dosya adı:** Masaüstünde DXF metni kayıt diyaloğundan önce yazılır; ilk kayıtta ve "Farklı kaydet"te alanlar o anda eski dosya adını görür. <!-- geliştirici -->Hedef yol belli olunca alan eklentisinin kancası şuna bakar: yol değişti mi, FIELDEVAL'de kayıt açık mı, çizimde dosya adına bağlı alan (`DOSYA`, `DOSYAADI`, `DOSYAYOLU`, `KLASOR`; proje adı boşsa dosya adını alan `PROJE`) var mı (`usesFileFields`).<!-- /geliştirici --> Üçü de doğruysa DXF yeni adla bir kez daha yazılır. Böylece AutoCAD gibi okuyucular kaydedilen dosyanın adını görür.

FIELDDISPLAY kaplaması, editörün ekran kaplamasının önüne sarılarak çizilir. Renderer değiştirilmedi.

## Sınırlamalar

- **AutoCAD FIELD nesnesi:** DXF'e AutoCAD'in FIELD nesnesi (ACAD_FIELD sözlüğü) yazılmaz. AutoCAD alanın değerini düz metin olarak görür; şablon yalnız VoltCAD'de geri gelir. AutoCAD'de oluşturulmuş alanlar düz metin olarak açılır.
- **AutoCAD `_ObjId`:** AutoCAD'in sayısal `_ObjId` değerleri VoltCAD kimliği değildir. Elle yazılmış AutoCAD nesne kodu yalnız VoltCAD kimliğiyle (`F…`) çalışır.
- **Desteklenmeyen AutoCAD alanları:** `\AcDiesel`, `\AcSm` sayfa seti özel özellikleri, `BlockPlaceholder`, köprü (hyperlink) alanları, `%zs` dışındaki sıfır bastırma bitleri desteklenmez. Desteklenmeyen kod `####` verir ve yazıya yazıldığında alana dönüşmez.
- **Değer basılmayan yerler:** Ölçü yazısı (DIMENSION metin geçersiz kılma), MLEADER, tablo hücreleri ve blok tanımlarının içindeki yazılar alan taşımaz. Blok içi yazıya XDATA yazılmaz.
- **Özel özellikler ve proje bilgileri:** Bunlar proje verisinde (.vcad ve tarayıcı belleği) saklanır. DXF dosyasına alanların değerleri ve kodları yazılır, özellik listesi yazılmaz. AutoCAD DWGPROPS sözlüğü okunmaz ve yazılmaz. Başka bir projede açılan DXF'te `OZEL` alanları o projenin özellikleriyle değerlendirilir. Proje bilgisi ya da özellik yoksa (ör. çizim başka bilgisayardan geldi) alan dosyadaki yazısıyla kalır; kaydedilen dosyalara da bu yazı geçer. DWGPROPS'ta değer girilince yeni değer görünür; değer geri alınır ya da silinirse dosyadaki yazı geri gelir (kaydedip yeniden açtıktan sonra da). DXF / DWG çiziminde proje bilgisi antet yazısını değiştirince çizim kaydedilmemiş sayılır ve kapatırken sorulur. Boş bırakılan alanlar değişmez. Yazısı dosyadan gelmeyen antette (bu programda çizilip henüz kaydedilip yeniden açılmamış) silinen değer boşalır (özel özellikte `####`). Yan yana duran alanlarda (ör. `%<YER>%%<DOSYA>%`) yalnız eksik alan dosyadaki yazısına döner, ötekiler güncel kalır; önceki sürümlerle kaydedilmiş dosyada böyle bir yazı bütünüyle dosyadaki hâline döner. Başka çizimden yapıştırılan alan, bu çizim değer vermediği sürece kopyalanırken görünen yazısıyla kalır. Dosya adıyla aynı proje adı girilince yazı değişmez ama alan artık proje adını izler; bu da kaydedilmemiş değişiklik sayılır. Dosyadaki ilk yazı, sonradan başka değer girilse de alan kaydında (XDATA) saklanır; dosyayı alan kişi onu özel araçla okuyabilir. İstenmiyorsa alan FIELDTOTEXT ile düz metne çevrilir.
- **Dosya adı:** Dosya adı, açılan ya da masaüstünde kaydedilen dosyanınkidir (masaüstü kaydında DXF gerekirse yeni adla yeniden yazılır). Tarayıcıda DXF indirildiğinde (`_rev.dxf`) çizimin dosya adı değişmez; indirilen dosyadaki alan önceki adı gösterir. DXF R12 kaydında yeniden yazım yapılmaz.
- **Kayıt tarihi:** .vcad kaydında kayıt tarihi güncellenmez (yalnız DXF 2004 kaydı). DXF R12 kaydında XDATA yoktur; değerler yazılır, şablonlar kaybolur.
- **Pafta numarası:** Pafta numarası sekme sırasıdır; AutoCAD sayfa seti (DST) numarası okunmaz. `\AcVar CTab`, AutoCAD'deki gibi "etkin sekme" değil, alanın bulunduğu paftadır. Bu, antetler için tutarlı sonuç verir.
- **FIELDDISPLAY:** Gri arka plan model pencerelerinin içindeki (paftadan görünen) model yazılarında çizilmez. Arka plan dikdörtgeni yazı genişliği tahminidir. Eğik yazıda eğiklik yok sayılır.
- **Büyük çizimler:** Hiç alan yokken yalnız son işlemde alan kodu geçip geçmediğine bakılır. Alan varken her değişiklikten ~150 ms sonra çizimin tamamı bir kez taranır. Ölçüm (Node, 300 000 çizgi + 50 alan): güncelleme başına ≈ 23 ms.
