# PDF altlığı, iki noktayla ölçekleme, resimden çizgi (r6)

PDF sayfası çizimin altına **dosya başvurusu** olarak konur (AutoCAD `PDFATTACH` gibi). Çizim yalnız PDF'in yolunu, sayfasını, yerini ve görünüm ayarlarını taşır. DXF'te `PDFUNDERLAY` / `PDFDEFINITION` nesneleridir.

> **Doğrulama durumu:** Sınamalar sentetik PDF ve kamuya açık DXF başvurusuna göre elle kurulan çizimle, sayfalar pdf.js ile gerçekten çizilerek yapıldı. **Yazılan dosyalar AutoCAD'de açılmadı, Electron penceresinde görsel deneme yapılmadı.** Ölçekte "1 altlık birimi = PDF'te 1 inç" varsayılır; AutoCAD'de doğrulanmadı. Önemli işte bilinen bir ölçüyü denetleyin.

## Komutlar

| Komut | Takma adlar | İşlev |
|---|---|---|
| `PDFATTACH` | `-PDFATTACH`, `PDFALTLIK` | Dosya → sayfalar (`1-3`, `2,5`, `*`), 1:N ölçek, dönme, soldurma, yol türü → sol alt köşe. Birden çok sayfa yan yana yerleşir |
| `IMAGEATTACH` | `IMAGE`, `RESIM` | Resim ya da PDF seçilir; PDF seçilirse aynı pencere açılır |
| `PDFCLIP` | `PDFKIRP` | Kırpma: aç, kapat, sil, dikdörtgen, çokgen, ters |
| `PDFADJUST` | `PDFAYAR` | Karşıtlık (20–100), soldurma (0–80), tek renk, zemine uydurma |
| `PDFLAYERS` | `ULAYERS`, `PDFKATMAN` | PDF içindeki katmanları açar / kapatır (aynı PDF'in seçili altlıklarında) |
| `PDFALTLIKAL` | `PDFIMPORTUNDERLAY` | Seçili altlığın vektörlerini aynı yer, ölçek, dönüklük, katman ve kırpma dikdörtgeniyle nesneye çevirir ([pdfimport2](pdfimport2.md)) |
| `ALTLIKOLCEK` | `UNDERLAYSCALE`, `RESIMOLCEK` | İki nokta + gerçek uzunluk → altlık ilk nokta çevresinde ölçeklenir. `Hizala`: ölçü doğrusu yatay / düşeye oturur. PDF, resim ve gömülü altlıkta çalışır |
| `RESIMCIZGI` | `IMAGEVECTORIZE` | Taranmış resmin koyu çizgilerinin orta hattını çizgi / polyline yapar |
| `PDFFRAME` | – | Sistem değişkeni: 0 çerçeve yok, 1 ekranda ve çıktıda, 2 yalnız ekranda |

Altlık çerçevesine tıklanarak seçilir. Özellikler paletinde sayfa, boyut, karşıtlık, soldurma, tek renk ve zemine uydurma vardır. Dış referanslar paletinde (`XREF`) PDF'ler sayfasıyla listelenir; yol değişince aynı PDF'in bütün sayfaları değişir.

## Çizim ve bellek

- Sayfa önce en çok 6 milyon pikselle çizilir; yakınlaşınca yalnız görünen parça keskin çizilir. En çok üç PDF aynı anda açık tutulur. `/Rotate` ve kırpma kutusu uygulanır.
- Çıktıda altlık en çok 300 dpi (32 milyon piksel) **görüntü** olarak basılır; vektör kalmaz.
- Dosya sınırı 64 MB. Parola korumalı PDF açılmaz. Yol güvenliği kuralları [resimler](resimler.md) ile aynıdır; içerik `%PDF-` ile başlamalıdır.

## Kayıt

| Yol | Sonuç |
|---|---|
| DXF (kaynak yaması ve tam yazım) | Altlık, tanım, kırpma, karşıtlık, soldurma, tek renk, katman durumu yazılır |
| DWG R2000 | Yalnız **çerçevesi** çizgi olarak kalır; kayıp raporunda görünür |
| DWG, yerinde kayıt | Altlık değiştiyse yapılmaz, nedeni gösterilir |
| `.vcad` | Bütün alanlar ve `PDFFRAME` |

## Resimden çizgi

Eşikleme (Otsu) → inceltme (Zhang–Suen) → iskelet izleme → sadeleştirme (Douglas–Peucker). Kavşaktan düz geçen kollar tek çizgi olur. Kırpılmış resimde yalnız görünen bölge işlenir. En çok 25 milyon piksel ve 50 000 çizgi. Yazı, sembol, dolgu, yay ve çizgi kalınlığı tanınmaz; sonuç elle denetlenmelidir.

## Sınırlar

- DWG'den okunan PDF altlığı gösterilmez. DGN ve DWF altlığı yoktur.
- Altlıktaki çizgilere nesne kenetlemesi yoktur (`PDFALTLIKAL` ile çizgiye çevirin).
- Yazı tanıma (OCR) ve SHX çizgilerini yazıya çevirme yoktur.
- `PDFFRAME` DXF'e yazılmaz. Aynı adlı PDF katmanları birlikte açılıp kapanır.
- Aynalanmış ya da en ve boyu farklı ölçeklenmiş altlık çizgiye çevrilemez.
- Web sürümünde PDF **Gözat…** ile seçilir ve yalnız o oturumda gösterilir.

## Mimari

`src/raster/pdfunder.js` (model, DXF) · `src/raster/pdfrender.js` (çizim, parçalar) · `src/raster/vectorize.js` (resimden çizgi) · `src/pdfclip.js` (içe aktarmada kırpma) · `src/ext/pdfattach.js`, `src/ext/imagevector.js` (komutlar).
Testler: `tests/r6-pdf-altlik.test.js`, `tests/r6-pdf-kirpma.test.js`, `tests/r6-resim-cizgi.test.js`.
