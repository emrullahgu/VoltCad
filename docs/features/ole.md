# OLE nesneleri (gömülü Excel/Word) ve kayıp raporu (Ü2.1)

AutoCAD'den gelen çizimlerde Excel tabloları çoğunlukla **OLE2FRAME** nesnesidir: nesne Excel'in verisini ve bir önizleme resmini taşır. Eskiden VoltCAD bu nesneyi çizmiyordu ve DWG'den açılan dosyada kayıtta sessizce siliyordu. Kullanıcı "Excel tabloları boş geliyor" diye görüyordu. Ü2.1 bu sorunun hızlı düzeltmesidir (plan: `docs/arastirma/2026-12-21-urunlesme-plani.md` §4.1 ve §8.1).

## Ne değişti

| Durum | Önce | Şimdi |
|---|---|---|
| OLE2FRAME ekranda, PDF'te, baskıda | boşluk | çerçeve, iki köşegen ve ortada "OLE nesnesi: Excel tablosu" etiketi (yer tutucu) |
| DWG'den açılan OLE2FRAME, DXF kaydı | sessizce siliniyordu | `AcDbOle2Frame` kaydı olarak yazılır, veri bayt bayt korunur |
| DXF'ten açılan OLE2FRAME, taşınınca | anonim `*U` bloğuna sarılıyordu | blok olmadan yazılır; 10/11 ve verinin başlığındaki dört köşe dönüştürülür |
| `ACAD_TABLE`, grafik bloğu (`*T`) çözülemezse | çizilmiyor, kayıtta yazılamıyordu | satır/sütun ölçülerinden ve hücre metinlerinden ızgara olarak çizilir ve çizgi + yazı olarak kaydedilir |
| `TOLERANCE`, `SHAPE`, `SECTION`, `*UNDERLAY` (DXF) | yazılamıyor, siliniyordu | ham gövdeleriyle korunur |
| Kök sözlükteki (NOD) başka uygulama verisi, `ACAD_DATALINK`, PDF tanımları | siliniyordu | korunur; ham varlığın işaretçisi yeni tutamaca çözülür |
| `MLEADERDXF` | 0 (LEADER + MTEXT) | **1** (yerel MULTILEADER, AutoCAD gibi) |
| Açılış ve kayıt | uyarı yoktu | açılışta görüntülenemeyen nesne özeti, kayıtta kayıp raporu |

Yer tutucu çizgileri gerçek geometri değildir. DXF'e yazılmazlar ve `EXPLODE` ile parçalanmazlar. Seçim, yakalama dışı kapsama ve yazdırma için kullanılırlar.

## Komutlar ve sistem değişkenleri

| Ad | Tür | Varsayılan | İşlev |
|---|---|---|---|
| `DOSYARAPORU` (`FILEREPORT`, `KAYIPOZETI`) | komut | — | Dosya uyumluluk raporu: görüntülenemeyen nesneler (yer tutucu / gösterilemiyor / yalnız çerçeve / hücrelerden çizildi) ve DXF 2004 kaydında tür başına korunan, dönüştürülen, kaybolan nesneler. Atılan uzantı sözlükleri ve XDATA da sayılır. |
| `PROXYNOTICE` | tam | 1 | AutoCAD'deki gibi: 1 ise açılışta görüntülenemeyen nesneler (proxy, OLE, ACIS…) için tek satırlık bilgi gösterilir. 0 ise gösterilmez. |
| `MLEADERDXF` | tam | 1 | 1: yerel MULTILEADER yazılır. 0: LEADER + MTEXT (eski programlar için). Ayrıntı: [annot.md](annot.md). |
| `DXFPASS` | tam | 1 | 0 ise OLE, proxy ve diğer ham veri yazılmaz; kayıt raporu bunları "kaybolur" sayar; VoltCAD'in çizebildiği ham türler patlatılarak yazılır ("dönüştürülür"). Ayrıntı: [dxfpass.md](dxfpass.md). |

DXF kaydında kaybolan ya da dönüştürülen nesne varsa kayıttan sonra tek satırlık "DXF kayıp raporu" iletisi çıkar.

## Teknik ayrıntı

- **OLE verisi:** İkili verinin başında AutoCAD OLE başlığı vardır: 2 bayt, ardından dört köşe (sol üst, sağ üst, sağ alt, sol alt; her biri üç adet küçük sonlu float64). libredwg-web köşeleri bu başlıktan okur (`decodeOle2FrameCornersFromData`). Taşıma ve döndürme bu dört köşeye ve 10/11 kodlarına uygulanır, verinin geri kalanı değişmez.
- **DWG → DXF kodları:** `100 AcDbOle2Frame`, `70` sürüm, `3` program adı, `10/20/30` sol üst, `11/21/31` sağ alt, `71` tür (1 bağlantı, 2 gömülü, 3 statik), `72` alan (0 model, 1 kâğıt), `90` bayt sayısı, `310` satırları (en çok 127 bayt), `1 "OLE"`. Kayıt `ENTITIES` sonuna taşınır, çünkü libredwg-web tanımadığı varlıkta okumayı keser.
- **Etiket:** program adı ya da verideki "Excel" / "Word" adıyla seçilir. Etiket çizime yazılan dilde çıkar (`tOut`).
- **Kök sözlük:** Tarama ilk `OBJECTS` nesnesini kök sözlük kabul eder. VoltCAD'in kendi kurduğu girdiler dışındaki girdilerin alt ağaçları saklanır. Yazımın başında tutamaçları ayrılır, tüm sonlandırıcılardan sonra (`extW.late`) yazılır. O ana kadar aynı adla eklenmiş bir girdi varsa atlanır. `.vcad` projesinde de taşınır.
- Dosyalar: `src/ole.js` (OLE mantığı), `src/lossreport.js` (rapor mantığı), `src/ext/lossreport.js` (arayüz), `src/dxfpass.js`, `src/dxf2004.js`, `src/geometry.js`.

## Sınırlar

- OLE içeriği (Excel hücreleri, önizleme resmi) henüz çizilmez. CFB + WMF/EMF/DIB önizlemesi Ü2.2'dedir.
- DWG'den gelen proxy varlıklar (`ACAD_PROXY_ENTITY`) ve ACIS SAB verisi yazılamaz; raporda "kaybolur" görünür (Ü2.7). DXF'ten gelen proxy ham olarak korunur.
- `ACAD_TABLE` hâlâ düzenlenebilir tablo olarak yazılmaz: bloklu tablo `INSERT` + anonim blok, bloksuz tablo çizgi + yazı olur. `TABLESTYLE` ve tablo–`DATALINK` bağı Ü2.3'tedir.
- DWG (R2000) kaydı OLE, proxy ve ACIS nesnelerini korumayabilir. AutoCAD'e DXF ile dönmek daha güvenlidir. DWG kaydında yerel MLEADER, `MLEADERDXF` ne olursa olsun LEADER + MTEXT olarak yazılır (R2000'de MULTILEADER yok).
- Eski R13 OLE nesnesi (`OLEFRAME`) DWG'den geldiğinde OLE2 başlığı ve köşeleri taşımaz: yer tutucu çizilmez, DXF'e yazılmaz, kayıt raporunda "kaybolur" görünür. DXF'ten gelen `OLEFRAME` ham olarak korunur.
- DXF R12 kaydında OLE yazılmaz; taşınmış ya da döndürülmüş OLE'nin yer tutucusu da (çerçeve, köşegenler, etiket) dosyaya geometri olarak girmez.
- `DXFPASS = 0` iken ham saklanan ama VoltCAD'in çizebildiği türler patlatılarak yazılır; kayıt raporu bunları "dönüştürülür", çizilemeyenleri "kaybolur" sayar.
- `IMAGE` hâlâ çerçeve olarak yazılır (Ü2.4). `IMAGEDEF` kök sözlükle korunur ama ona başvuran resim nesnesi yoktur.
- OLE2FRAME DXF kod sırası AutoCAD DXF başvurusuna göre yazıldı. AutoCAD ve ODA FileConverter ile doğrulama yapılmadı (Ü2.11).

## Testler

`tests/u2-1-ole.test.js`: OLE başlığı ve dönüşümü; içerik türü ve etiket; sentetik DXF (OLE2FRAME, TOLERANCE, PDFUNDERLAY + tanım, proxy, özel varlığın 360 nesnesi, yabancı XDATA, NOD sözlükleri) için iki kuşak gidiş-dönüş; taşınan OLE'nin bloğa sarılmaması; DWG OLE2FRAME → DXF ve LibreDWG ile geri okuma; bloksuz ve bloklu ACAD_TABLE; açılış ve kayıt raporu; `DXFPASS = 0` (çizilebilen ham tür "dönüştürülür"); `MLEADERDXF` varsayılanı; `.vcad` ile NOD taşıma; DWGOUT yolunda yerel MLEADER → LEADER + MTEXT (R2000 öz denetimi); DXF R12'de taşınan OLE yer tutucusunun yazılmaması; DWG `OLEFRAME`'in kayıp sayılması.
