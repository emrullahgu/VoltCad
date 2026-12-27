# PDFIMPORT iyileştirmeleri — inceleme düzeltmeleri

<!-- geliştirici -->

Ana belge: [pdfimport2.md](pdfimport2.md). Bu sayfa Dalga 2 incelemesinde bulunan sorunların düzeltmelerini özetler.
Motor `src/pdfimport2.js`, diyalog `src/ext/pdfimport2.js`, testler `tests/pdfimport2.test.js`.

## 1. PDFIMPORTFILTER artık AutoCAD bit anlamında

AutoCAD `PDFIMPORTFILTER` bitleri içeriği **dışlar** (1 geometri, 2 TrueType yazı, 4 düz dolgu, 8 raster; ilk değer
8). Önceki sürüm aynı adı içerme anlamıyla kullanıyordu (1 vektör, 2 yazı … varsayılan 251); AutoCAD alışkanlığıyla
`SETVAR PDFIMPORTFILTER 8` yazan kullanıcı geometriyi, yazıyı ve dolguları kapatmış oluyordu.

Yeni düzen (bit 1 = alınmaz / kapalı):

| Bit | Anlam | Kaynak |
|---|---|---|
| 1 | Vektörel geometri alınmaz | AutoCAD |
| 2 | Yazılar alınmaz | AutoCAD |
| 4 | Düz dolgular alınmaz | AutoCAD |
| 8 | Raster resimler alınmaz (VoltCAD zaten almaz) | AutoCAD |
| 16 | Çizgi kalınlığı uygulanmaz | VoltCAD |
| 32 | Doğru/yay birleştirilmez | VoltCAD |
| 64 | Düz dolgu SOLID taramaya çevrilmez (kapalı çizgi) | VoltCAD |
| 128 | Bezier yay/daire/elips tanınmaz | VoltCAD |
| 256 | Kesik çizgi çizgi tipine çevrilmez | VoltCAD |
| 512 | Kısa doğrularla çizilmiş daire/yay tanınmaz | VoltCAD |

İlk değer 8, aralık 0–1023. `filterToOptions` / `optionsToFilter` bu tabloya göre çevirir; motorda yeni
`solidFills: false` seçeneği dolguları tümüyle atlar. Eski içerme anlamlı değerler yanlış yorumlanmasın diye tarayıcı
saklama anahtarı `voltcad.pdfimport.filter2` oldu (eski `filter` okunmaz).

## 2. Çokgen daire/yay tanımada kiriş sehimi denetimi

`fitTessellated` daireyi yalnız köşelere uyduruyordu; köşeler daire üzerindeyken kirişlerin ortası daireden
`s = R·(1 − cos(Δθ/2))` (sagitta) kadar içeride kalır ve bu sapma tolerans (`arcTol`, kâğıtta 0,05 mm) ile
karşılaştırılmıyordu. Artık en büyük açı adımı için `s ≤ tol(R)` şartı da aranır (`tol(R) = min(arcTol, max(R/100,
0,001 pt))`, diğer uydurmalarla aynı). Sonuç: r = 200 pt düzgün 16-gen (s ≈ 1,36 mm) ve R = 500 pt üzerindeki
11° adımlı 9 nokta (s ≈ 0,81 mm) polyline kalır; dolu 16-genin tarama sınırı da dairesel olmaz. CAD çıktılarındaki sık
bölünmüş daireler (ör. VoltCAD'in kendi PDF'i, 64 kenarlı r = 50 pt daire: s ≈ 0,02 mm) yine CIRCLE/ARC olur.

Diyalogda "Kısa doğrularla çizilmiş daire / yayı tanı" ayrı onay kutusu (bit 512, motorda `tessArcs`) eklendi; "Yay /
daire / elips tanı" artık yalnız Bezier eğrilerini kapsar.

Kaynak: sagitta bağıntısı temel geometri (yay yüksekliği, `s = R − √(R² − (c/2)²) = R(1 − cos(θ/2))`).

## 3. PDFIMPORTLAYERS değerleri AutoCAD ile aynı

AutoCAD: 0 PDF katmanları (`PDF_<ad>` adlı katmanlar), 1 nesne türü katmanları, 2 **geçerli katman**. Önceki sürümde 2
önek adlı tek katmandı ve 0'da `PDF_` öneki yoktu.

| Değer | Kip |
|---|---|
| 0 | PDF katmanları: OCG adı `PDF_` önekiyle (önek diyalogda "PDF katmanı öneki", motorda `ocgPrefix`; boş bırakılabilir) |
| 1 | Nesne türü: `PDF`, `PDF-DOLGU`, `PDF-YAZI` |
| 2 | Geçerli katman (motorda `layers: 'current'`, `currentLayer`) |
| 3 | Renge göre (VoltCAD) |
| 4 | Adı verilen tek katman (VoltCAD; önceki 2) |

Saklama anahtarı `voltcad.pdfimport.layers2` oldu.

## 4. Eşlenemeyen yazının görünmez kayda bağlanması

`getTextContent` parçası işlem listesindeki bir `Tj/TJ` kaydına tolerans içinde eşlenemezse önceki kayıt (`last`)
kullanılıyordu; önceki kayıt görünmez (Tr 3/7, OCR) ya da atlanan PDF katmanındaysa görünür yazı sessizce düşüyordu.
Artık görünmezlik ve katman atlama yalnız **doğrudan eşleşen** kayda uygulanır; eşleşmeyen parça yalnız son doğrudan
eşleşen görünür kaydın renk ve katmanını ödünç alır. Örnek: `[-5000 (GORUNUR)] TJ` (pdf.js konumu ilk glifte, 60 pt
sağda) önceki `3 Tr (OCR METNI) Tj`'den sonra da alınır.

## Diğer

- Diyalogda `null` öğeler (`ocgBox` PDF'te OCG yokken) form'a "null" yazısı olarak eklenmez.

## Sınırlar

- Eşlenemeyen yazı, önceki görünür yazının rengini/katmanını alır; konumdan bağımsız bu yedek bazen farklı bir yazının
  katmanını verebilir (yazı yine alınır).
- Raster bit 8 kaldırılsa da raster resimler alınmaz.
