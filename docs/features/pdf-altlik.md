# PDF altlığı, iki noktayla ölçekleme, resimden çizgi (r6)

PDF sayfası çizimin altına **dosya başvurusu** olarak konur (AutoCAD `PDFATTACH` gibi). Çizim yalnız PDF'in yolunu, sayfasını, yerini ve görünüm ayarlarını taşır. DXF'te `PDFUNDERLAY` / `PDFDEFINITION` nesneleridir.

> **Doğrulama durumu:** Sınamalar sentetik PDF ve kamuya açık DXF başvurusuna göre elle kurulan çizimle, sayfalar pdf.js ile gerçekten çizilerek yapıldı. **Yazılan dosyalar AutoCAD'de açılmadı, Electron penceresinde görsel deneme yapılmadı.** Ölçekte "1 altlık birimi = PDF'te 1 inç" varsayılır; AutoCAD'de doğrulanmadı. Önemli işte bilinen bir ölçüyü denetleyin.

## Komutlar

| Komut | Takma adlar | İşlev |
|---|---|---|
| `PDFATTACH` | `-PDFATTACH`, `PDFALTLIK` | Dosya → sayfalar (`1-3`, `2,5`, `*`), 1:N ölçek, dönme, soldurma, yol türü → sol alt köşe. Birden çok sayfa yan yana yerleşir. PDF'te olmayan sayfa ya da boş alan varsa ileti verilir, pencere kapanmaz. Bozuk sayfa atlanır ve numarası söylenir. Paftada boyut kâğıt mm'sidir (model metre olsa da) |
| `IMAGEATTACH` | `IMAGE`, `RESIM` | Resim ya da PDF seçilir; PDF seçilirse aynı pencere açılır |
| `PDFCLIP` | `PDFKIRP` | Kırpma: aç, kapat, sil, dikdörtgen, çokgen, ters |
| `PDFADJUST` | `PDFAYAR` | Karşıtlık (20–100), soldurma (0–80), tek renk, zemine uydurma |
| `PDFLAYERS` | `ULAYERS`, `PDFKATMAN` | PDF içindeki katmanları açar / kapatır (aynı PDF'in seçili altlıklarında) |
| `PDFALTLIKAL` | `PDFIMPORTUNDERLAY` | Seçili altlığın vektörlerini aynı yer, ölçek, dönüklük, katman ve kırpma dikdörtgeniyle nesneye çevirir ([pdfimport2](pdfimport2.md)) |
| `ALTLIKOLCEK` | `UNDERLAYSCALE`, `RESIMOLCEK` | İki nokta + gerçek uzunluk → altlık ilk nokta çevresinde ölçeklenir. `Hizala`: ölçü doğrusu yatay / düşeye oturur. PDF, resim ve gömülü altlıkta çalışır |
| `RESIMCIZGI` | `IMAGEVECTORIZE` | Taranmış resmin koyu çizgilerinin orta hattını çizgi / polyline yapar |
| `PDFFRAME` | – | Sistem değişkeni: 0 çerçeve yok, 1 ekranda ve çıktıda, 2 yalnız ekranda |
| `PDFOSNAP` | – | Sistem değişkeni (kullanıcı ayarı): altlıktaki çizgilere nesne yakalama; 0 kapalı, 1 açık (varsayılan) |

`PDFALTLIKAL` ve `RESIMCIZGI` bir seferde bir altlıkla çalışır. Başka klasördeki çizime yapıştırılan ya da tasarım merkezinden alınan resim ve altlığın yolu aynı dosyayı göstermeyi sürdürür (yapıştırmada, dosya kaynak çizimde bulunmuşsa). Çizim DXF ya da .vcad olarak başka klasöre kaydedilince göreli yollar dosyada da yenilenir.

Altlık çerçevesine tıklanarak seçilir. Özellikler paletinde sayfa, boyut, karşıtlık, soldurma, tek renk ve zemine uydurma vardır. Dış referanslar paletinde (`XREF`) PDF'ler sayfasıyla listelenir; yol değişince aynı PDF'in bütün sayfaları değişir.

## Nesne yakalama

Komut içinde imleç altlıktaki vektör çizginin üstüne gelince uç, orta, kesişim, merkez, çeyrek gibi açık yakalama türleri çalışır; çizimdeki nesneyle kesişim de bulunur. Sayfanın çizgileri ilk yakalamada bir kez okunur (en çok 200 000 nesne); okuma bitene kadar yakalama gelmez. Kapatılan PDF katmanı ve kırpılan bölge yakalanmaz. Taranmış (yalnız görüntü olan) PDF'te, dolguda, yazıda ve blok içindeki altlıkta yakalama yoktur.

## Dış referans

XREF ile bağlanan DXF / DWG'nin içindeki PDF altlığı da gösterilir (model uzayı ve bloklar); göreli yolu o dosyanın klasöründe aranır, buradan değiştirilemez.

## Çizim ve bellek

- Sayfa önce en çok 6 milyon pikselle çizilir; yakınlaşınca yalnız görünen parça keskin çizilir. En çok üç PDF aynı anda açık tutulur. `/Rotate` ve kırpma kutusu uygulanır.
- Çıktıda altlık en çok 300 dpi (32 milyon piksel) **görüntü** olarak basılır; vektör kalmaz.
- Dosya sınırı 64 MB. Parola korumalı PDF açılmaz. Yol güvenliği kuralları [resimler](resimler.md) ile aynıdır; `%PDF-` imzası dosyanın ilk 1 KB'ı içinde olmalıdır. Çok sayfalı PDF açılışta diskten bir kez okunur.

## Kayıt

| Yol | Sonuç |
|---|---|
| DXF (kaynak yaması ve tam yazım) | Altlık, tanım, kırpma, karşıtlık, soldurma, tek renk, katman durumu yazılır. Yüzlerce katman seçimi 16 KB XDATA sınırına sığacak biçimde kısaltılır; yine sığmazsa ya da altlık eğilmişse kayıt raporunda “dönüştürülür” görünür |
| DWG R2000 | Görünen **çerçevesi** kapalı polyline olarak yazılır, altlığın verisi çerçevenin XDATA'sındadır. VoltCAD açarken altlığı geri kurar (çerçeve başka programda taşınmış, döndürülmüş ya da eşit ölçeklenmişse yeni yerine); AutoCAD yalnız çerçeveyi gösterir. Köşe sayısı ya da biçimi değişmiş çerçeve çizgi kalır. AutoCAD'in nesne başına 16 KB XDATA sınırı aşılmaz: sığmayan çok köşeli kırpma çerçevenin köşelerinden kurulur, ters / kapalı kırpma az sayıda köşeye sadeleşir, katman adları kısaltılır, yine sığmazsa seçimin sığan kısmı yazılır |
| DWG, yerinde kayıt | Altlık değiştiyse yapılmaz, nedeni gösterilir |
| `.vcad` | Bütün alanlar ve `PDFFRAME` |

## Resimden çizgi

Eşikleme (Otsu) → inceltme (Zhang–Suen) → iskelet izleme → sadeleştirme (Douglas–Peucker). Kavşaktan düz geçen kollar tek çizgi olur. Kırpılmış resimde yalnız görünen bölge işlenir. En çok 25 milyon piksel ve 50 000 çizgi. Yazı, sembol, dolgu, yay ve çizgi kalınlığı tanınmaz; sonuç elle denetlenmelidir.

## Sınırlar

- DWG'deki gerçek PDF altlığı okunur; bu, LibreDWG ile üretilen DWG'de sınandı, AutoCAD'in yazdığı dosyada denenmedi. DGN ve DWF altlığı yoktur.
- Yazı tanıma (OCR) ve SHX çizgilerini yazıya çevirme yoktur.
- `PDFFRAME` DXF'e yazılmaz. Aynı adlı PDF katmanları birlikte açılıp kapanır.
- `-PDFATTACH` komut satırından sormaz, aynı pencereyi açar; betikte (SCRIPT) kullanılamaz.
- Normali `0,0,-1` olan (başka programda aynalanmış) altlık gösterilmez; DXF kaydında aynen korunur.
- Aynalanmış ya da en ve boyu farklı ölçeklenmiş altlık çizgiye çevrilemez.
- Web sürümünde PDF **Gözat…** ile seçilir ve yalnız o oturumda gösterilir.

## Mimari

`src/raster/pdfunder.js` (model, DXF) · `src/dwg/nativepdf.js` (DWG okuma) · `src/raster/pdfdwg.js` (R2000 çerçevesi) · `src/raster/pdfxref.js` (dış referanstaki altlık) · `src/raster/pdfsnap.js` (yakalama) · `src/raster/pdfrender.js` (çizim, parçalar) · `src/raster/vectorize.js` (resimden çizgi) · `src/pdfclip.js` (içe aktarmada kırpma) · `src/ext/pdfattach.js`, `src/ext/imagevector.js` (komutlar).
Testler: `tests/r6-pdf-denetim.test.js`, `tests/r6-pdf-denetim2.test.js`, `tests/r6-pdf-denetim3.test.js`, `tests/r6-pdf-denetim4.test.js`, `tests/r6-pdf-altlik.test.js`, `tests/r6-pdf-dwg.test.js`, `tests/r6-pdf-yakalama.test.js`, `tests/r6-pdf-kirpma.test.js`, `tests/r6-resim-cizgi.test.js`.
