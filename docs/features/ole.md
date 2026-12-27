# OLE nesneleri (gömülü Excel/Word), önizleme ve kayıp raporu (Ü2.1, Ü2.2)

AutoCAD'den gelen çizimlerde Excel tabloları çoğunlukla **OLE2FRAME** nesnesidir: nesne Excel'in verisini ve bir önizleme resmini taşır. Eskiden VoltCAD bu nesneyi çizmiyordu ve DWG'den açılan dosyada kayıtta sessizce siliyordu. Kullanıcı "Excel tabloları boş geliyor" diye görüyordu. <!-- geliştirici -->Ü2.1 bu sorunun hızlı düzeltmesidir (plan: `docs/arastirma/2026-12-21-urunlesme-plani.md` §4.1 ve §8.1).<!-- /geliştirici -->

## Ne değişti

| Durum | Önce | Şimdi |
|---|---|---|
| OLE2FRAME ekranda, PDF'te, baskıda | boşluk | önizleme resmi; önizleme okunamazsa çerçeve, iki köşegen ve "OLE nesnesi: Excel tablosu" etiketi (yer tutucu) |
| DWG'den açılan OLE2FRAME, DXF kaydı | sessizce siliniyordu | `AcDbOle2Frame` kaydı olarak yazılır, veri bayt bayt korunur |
| DXF'ten açılan OLE2FRAME, taşınınca | anonim `*U` bloğuna sarılıyordu | blok olmadan yazılır; 10/11 ve verinin başlığındaki dört köşe dönüştürülür |
| `ACAD_TABLE`, grafik bloğu (`*T`) çözülemezse | çizilmiyor, kayıtta yazılamıyordu | satır/sütun ölçülerinden ve hücre metinlerinden ızgara olarak çizilir ve çizgi + yazı olarak kaydedilir |
| `TOLERANCE`, `SHAPE`, `SECTION`, `*UNDERLAY` (DXF) | yazılamıyor, siliniyordu | ham gövdeleriyle korunur |
| Kök sözlükteki (NOD) başka uygulama verisi, `ACAD_DATALINK`, PDF tanımları | siliniyordu | korunur; ham varlığın işaretçisi yeni tanıtıcıya çözülür |
| `MLEADERDXF` | 0 (LEADER + MTEXT) | **1** (yerel MULTILEADER, AutoCAD gibi) |
| Açılış ve kayıt | uyarı yoktu | açılışta görüntülenemeyen nesne özeti, kayıtta kayıp raporu |

Yer tutucu çizgileri gerçek geometri değildir. DXF'e yazılmazlar ve `EXPLODE` ile parçalanmazlar. Seçim, yakalama dışı kapsama ve yazdırma için kullanılırlar.

## OLE önizlemesi (Ü2.2)

OLE2FRAME artık AutoCAD'in gösterdiği önizleme resmiyle çizilir. Excel tablosu ekranda, PDF'te ve baskıda hücreleri, çizgileri ve yazılarıyla görünür.

- VoltCAD önizlemeyi nesnenin verisinden okur. Excel ya da Office gerekmez; Windows, macOS ve Linux'ta aynı çalışır.
- Önizleme biçimleri: **EMF** (Office'in olağan biçimi), **WMF** (eski Office), **DIB/BMP**. Paketlenmiş nesnede (`Ole10Native`) BMP, PNG ve JPEG de okunur.
- EMF ve WMF resme çevrilmez; çizgi, dolgu ve yazı olarak çizilir. Bu yüzden yakınlaştırınca bulanıklaşmaz, PDF'te vektör kalır.
- Renkler nesnenin kendi renkleridir. Koyu arka planda da beyaz zemin üzerinde görünür (AutoCAD gibi). Siyah-beyaz PDF'te renkler gri tonlara çevrilir.
- Çerçeve çizgisi ekranda görünür ama çizdirilmez (AutoCAD `OLEFRAME = 2` gibi).
- Önizleme okunamazsa (bozuk, çok büyük ya da tanınmayan veri) eski yer tutucu çizilir.
- Önizleme yalnız görüntüdür. OLE verisi hiç değiştirilmez, kayıtta bayt bayt aynı yazılır. Önizleme çizgileri DXF'e yazılmaz, `EXPLODE` ile parçalanmaz.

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
- **DWG → DXF kodları:** <!-- geliştirici -->`100 AcDbOle2Frame`, `70` sürüm, `3` program adı, `10/20/30` sol üst, `11/21/31` sağ alt, `71` tür (1 bağlantı, 2 gömülü, 3 statik), `72` alan (0 model, 1 kâğıt), `90` bayt sayısı, `310` satırları (en çok 127 bayt), `1 "OLE"`. Kayıt `ENTITIES` sonuna taşınır, çünkü libredwg-web tanımadığı varlıkta okumayı keser.<!-- /geliştirici -->
- **Etiket:** program adı ya da verideki "Excel" / "Word" adıyla seçilir. Etiket çizime yazılan dilde çıkar (`tOut`).
- **Kök sözlük:** Tarama ilk `OBJECTS` nesnesini kök sözlük kabul eder. VoltCAD'in kendi kurduğu girdiler dışındaki girdilerin alt ağaçları saklanır. Yazımın başında tanıtıcıları ayrılır, tüm sonlandırıcılardan sonra (`extW.late`) yazılır. O ana kadar aynı adla eklenmiş bir girdi varsa atlanır. `.vcad` projesinde de taşınır.
- **Önizleme yolu (Ü2.2):** OLE başlığından sonra gömülü CFB aranır (`D0 CF 11 E0…`, [MS-CFB]). Kök depolamada ve bir alt düzeyde `\x02OlePresNNN` sunum akışları okunur ([MS-OLEDS] 2.3.4: pano biçimi, hedef aygıt, boyut, veri). Seçim sırası EMF > WMF > DIB. Sunum akışı yoksa `\x01Ole10Native` ve `CONTENTS` taranır; CFB yoksa ham veride EMF/WMF/BMP/PNG/JPEG imzası aranır. Önizleme çerçevesi (EMF: `rclFrame`; WMF: ilk pencere, yoksa yerleştirilebilir başlık) OLE'nin dört köşesine eşlenir; döndürülmüş ve taşınmış OLE'de de doğru durur.
- **Güvenlik sınırları:** en çok 48 MB OLE verisi, akış başına 32 MB, 8192 dizin girdisi; sektör zincirinde döngü denetimi; metadosyada en çok 500 000 kayıt, 20 000 öğe, 400 000 nokta; resim en çok 4 M piksele seyreltilir. Bozuk veri hata atmaz, yer tutucuya döner. Sonuç OLE verisine göre önbelleğe alınır (taşımada yeniden çözülmez).
- **Desteklenmeyenler:** kırpma bölgeleri, taramalı/desenli fırçalar (dolgu çizilmez), EMF+ yalnız dosyalar (EMF+ kayıtları yok sayılır; Office çift kip yazdığı için GDI kayıtları yeterlidir).
- Dosyalar: `src/ole/cfb.js` (CFB okuyucu), `src/ole/wmf.js`, `src/ole/emf.js`, `src/ole/gdi.js` (ortak çizim parçaları), `src/ole/dib.js` (bit eşlem), `src/ole/preview.js` (arama, önbellek, çerçeveye yerleştirme), `src/ole/pdfimage.js` (PDF resmi), `src/ole.js` (OLE mantığı), `src/lossreport.js` (rapor mantığı), `src/ext/lossreport.js` (arayüz), `src/dxfpass.js`, `src/dxf2004.js`, `src/geometry.js`.

## Sınırlar

- Önizleme AutoCAD'in sakladığı son görüntüdür. Excel verisi düzenlenemez; Excel'de değiştirilen tablo AutoCAD'de güncellenmeden VoltCAD'de de güncellenmez.
- DWG'den gelen ACIS SAB verisi DXF'e SAT olarak çevrilir; çevrilemeyen katı raporda görünür ([uyum-ikinci-tur-b.md](uyum-ikinci-tur-b.md)). Proxy varlıklar korunur: [proxy-grafik.md](proxy-grafik.md).
- `ACAD_TABLE` hâlâ düzenlenebilir tablo olarak yazılmaz: bloklu tablo `INSERT` + anonim blok, bloksuz tablo çizgi + yazı olur. `TABLESTYLE` ve tablo–`DATALINK` bağı düzenlenemez.
- DWG (R2000) kaydı OLE, proxy ve ACIS nesnelerini korumayabilir. AutoCAD'e DXF ile dönmek daha güvenlidir. DWG kaydında yerel MLEADER, `MLEADERDXF` ne olursa olsun LEADER + MTEXT olarak yazılır (R2000'de MULTILEADER yok).
- Eski R13 OLE nesnesi (`OLEFRAME`) DWG'den geldiğinde OLE2 başlığı ve köşeleri taşımaz: yer tutucu çizilmez, DXF'e yazılmaz, kayıt raporunda "kaybolur" görünür. DXF'ten gelen `OLEFRAME` ham olarak korunur.
- DXF R12 kaydında OLE yazılmaz; taşınmış ya da döndürülmüş OLE'nin yer tutucusu da (çerçeve, köşegenler, etiket) dosyaya geometri olarak girmez.
- `DXFPASS = 0` iken ham saklanan ama VoltCAD'in çizebildiği türler patlatılarak yazılır; kayıt raporu bunları "dönüştürülür", çizilemeyenleri "kaybolur" sayar.
- `IMAGE` ve `IMAGEDEF` nesne olarak korunur (Ü2.4, `docs/features/resimler.md`).
- OLE2FRAME DXF kod sırası AutoCAD DXF başvurusuna göre yazıldı. AutoCAD ve ODA FileConverter ile doğrulama yapılmadı (Ü2.11).

## Testler

`tests/u2-2-ole-onizleme.test.js`: CFB (mini ve normal akış, alt depolama, döngülü/kesik/yanlış imzalı dosya); DIB (24/8/1/32 bit, RLE8, seyreltme); WMF ve EMF yorumlama (eşleme, kalem/fırça/yazı tipi, opak zeminli yazı, Bezier yolu, StretchDIBits); sunum akışı seçimi ve yedekler; rastgele bozulmuş veriyle bulanık deneme; OLE2FRAME tesselasyonu (çerçeveye yerleştirme, taşıma, yer tutucuya dönüş); kayıtta OLE baytlarının korunması; PDF'te resim XObject'i. Örneklerin tümü `tests/ole-fixtures.js` ile test içinde üretilir.


`tests/u2-1-ole.test.js`: OLE başlığı ve dönüşümü; içerik türü ve etiket; sentetik DXF (OLE2FRAME, TOLERANCE, PDFUNDERLAY + tanım, proxy, özel varlığın 360 nesnesi, yabancı XDATA, NOD sözlükleri) için iki kuşak gidiş-dönüş; taşınan OLE'nin bloğa sarılmaması; DWG OLE2FRAME → DXF ve LibreDWG ile geri okuma; bloksuz ve bloklu ACAD_TABLE; açılış ve kayıt raporu; `DXFPASS = 0` (çizilebilen ham tür "dönüştürülür"); `MLEADERDXF` varsayılanı; `.vcad` ile NOD taşıma; DWGOUT yolunda yerel MLEADER → LEADER + MTEXT (R2000 öz denetimi); DXF R12'de taşınan OLE yer tutucusunun yazılmaması; DWG `OLEFRAME`'in kayıp sayılması.
