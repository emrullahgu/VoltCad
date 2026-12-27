# Komut denetimiyle eklenen komutlar

Bu sayfadaki komutlar AutoCAD'in 2B komut listesiyle karşılaştırılarak eklendi.
<!-- geliştirici -->AutoCAD'in 2B komut, takma ad ve sistem değişkeni listesine karşı yapılan denetimin sonucu
[docs/arastirma/2026-12-24-komut-denetimi.md](../arastirma/2026-12-24-komut-denetimi.md) dosyasındadır. Tablo
`node tools/komut-denetimi.mjs --write` ile her adı gerçekten çalıştırarak yeniden üretilir.<!-- /geliştirici -->

## Çizim

| Komut | Ne yapar |
|---|---|
| `REVCLOUD` | Dikdörtgen, çokgen, serbest çizim ya da var olan nesneden revizyon bulutu. Yay uzunluğu (0: görünüme göre), normal / kaligrafi stil, yönü ters çevirme. Sonuç REVİZYON katmanına gider. Düzenle (Modify): var olan bulutun ya da polyline'ın bir bölümünü yeni çizilen sınırla değiştirir; uçlar en yakın köşeye oturur, yeni yaylar eskilerin boyundadır. |
| `ADDSELECTED` (`SECILENIEKLE`, sağ tık: Seçileni ekle) | Seçilen nesnenin türünden, onun katman, renk, çizgi tipi, ölçü stili, yazı yüksekliği ya da desen ayarlarıyla yeni nesne çizer. Geçerli katman ve özellikler değişmez. Blokta ölçek ve açı korunur, nokta art arda sorulur. |
| `DONUT` | İç çap, dış çap, art arda merkez; çaplar `DONUTID` / `DONUTOD` içinde kalır. İç çap 0 dolu dairedir. |
| `SKETCH` | Tıkla: kalem iner, imleç izi kaydedilir, tıkla: kalkar, Enter: kaydeder. Tür (çizgi / polyline / spline), artım, tolerans: `SKPOLY`, `SKETCHINC`, `SKTOLERANCE`. |
| `SOLID` (`SO`) | Dolu dörtgen / üçgen. 3. ve 4. nokta AutoCAD'deki gibi çapraz sıradadır. |
| `PTYPE` | Nokta stili penceresi (`PDMODE`, `PDSIZE`). |

## Görüntü kipleri ve seçim

- `FILL` (`FILLMODE`): kapalıyken taramalar gizlenir, dolu alan ve geniş polyline yalnız kenar çizgisiyle çizilir. `QTEXT`
  (`QTEXTMODE`): yazı yerine çerçevesi çizilir. İkisi de ekranı, PDF ve SVG çıktısını birlikte değiştirir, çizimle saklanır
  (DXF başlığı); değişince çizim kaydedilmemiş sayılır. Bu değerlerle kaydedilmiş dosyalar açılınca aynı kip uygulanır. Nesneler değişmez.
- `FASTSEL` (`FS`): gösterilen nesneye değen ya da onu kesen nesneleri seçer; `FSMODE` 1 zincirleme sürdürür.
- Ctrl + ok tuşları (komut yokken): seçimi 2 piksel, SNAP açıksa yakalama aralığı kadar kaydırır. Kilitli katman atlanır; her
  basış ayrı geri alınır.
- Kısa adlar: `RECTANGLE`, `DDVIEW`, `DDINSERT`, `DDATTE`, `DDUNITS`, `DDGRIPS`, `DDSELECT`, `RTPAN`, `QUICKCALCCLOSE`, `AI_DESELECT`.

## Express araçları

| Komut | Ne yapar |
|---|---|
| `BREAKLINE` | Kesme çizgisi; Boyut ve Uzantı seçenekleri (`BRKLINESIZE`, `BRKLINEEXT`). |
| `TCIRCLE` | Yazıların çevresine daire, yuva ya da dikdörtgen; döndürülmüş yazıda çerçeve de döner. |
| `ARCTEXT` | Yazıyı bir yay ya da daire üzerine, dıştan ya da içten yerleştirir. |
| `TCOUNT` | Seçilen yazılara X, Y ya da seçim sırasıyla numara: üzerine yaz, ön ek, son ek ya da bulunan metnin yerine. |
| `FLATTEN` | Seçilenleri Z = 0 düzlemine indirir; kot ve kalınlığı sıfırlar. |
| `COPYM` | Çoklu kopya: Yinele (son ötelemeyi sürdürür), Böl (aralığı eşit böler), Ölç (belli aralıkla doldurur), Dizi (satır × sütun), Geri al. Bir adımda en çok 100 000 nesne. |
| `MOCORO` | Seçimi tek komutta taşır, kopyalar, döndürür, ölçekler; baz noktası nesneyle birlikte gider. |
| `EXTRIM` | Seçilen kenarın (çizgi, polyline, daire, yay, elips, spline) gösterilen yanındaki her şeyi kenara kadar kırpar. Kenara değmeyen nesne kalır. |

## Düzenleme ve görünürlük

- `SPLINEDIT` (`SPE`): kapat / aç, birleştir, uydurma verisi (ekle, sil, taşı, boşalt, teğetler), köşe düzenle (ekle, sil, taşı,
  derece yükselt, ağırlık), polyline'a dönüştür, ters çevir, geri al. Denetim noktası eklemek eğrinin biçimini değiştirmez.
- `-ARRAY` (`-AR`): komut satırından dikdörtgen (aralık ya da birim hücre) ve dairesel dizi; sonuç bağımsız kopyalardır.
- `MULTIPLE`: adı verilen komutu Esc'e ya da başka bir komuta kadar yineler. İstem göstermeyen komut bir kez çalışır.
- `UCSICON`: UCS simgesini açar / kapatır, orijinde ya da köşede gösterir. `WIPEOUTFRAME`: bütün maskelerin çerçevesi, geri alınabilir.
- `PLINEGEN` 1 iken yeni polyline, dikdörtgen ve çokgende çizgi tipi köşelerde kesilmez. `THICKNESS`, `ELEVATION` değişken olarak da verilir.
- `DXFIN` (Aç penceresi), `DXFOUT` (DXF 2004 kopyası), `IMPORT` (PDF / DXF-DWG / IFC seçtirip ilgili komutu açar).

- `OOPS` son silinen nesneleri geri getirir; silmeden sonra yapılan işler kalır (U'dan farkı budur). Nesneler çizim sırasındaki eski
  yerlerine döner; SİL geri alınırsa (U) OOPS ondan önceki silmeye döner. Tanımı bu arada temizlenmiş (PURGE) blok geri gelmez.
- `MREDO` birden çok adımı yineler.
- `ISOLATEOBJECTS`, `HIDEOBJECTS`, `UNISOLATEOBJECTS`: nesneleri geçici gizler. Gizli nesne seçilmez, yakalanmaz ve
  **yazdırılmaz**; dosyaya her zaman yazılır. Geri alınabilir.
- `GEOMCONSTRAINT`, `DIMCONSTRAINT`: kısıtı tek komuttan seçtirir.
- `DATAEXTRACTION`, `EATTEXT`: Veri tablosu penceresini açar (XLSX / CSV çıktısı oradadır).

## Görünümler

`VIEW` (`V`) yöneticisi, `-VIEW` komut satırı (?, Sil, Geri çağır, Kaydet, Pencere) ve `VIEWGO`. Görünümler .vcad'de ve DXF'in
VIEW tablosunda saklanır; kaynak DXF ve DWG'deki görünümler okunur, dokunulmayanlar aynen korunur.

## Bilgi

`TIME` (oluşturma, son değişiklik, düzenleme süresi, kronometre), `STATUS` (nesne sayısı, uzam, geçerli ayarlar), `REGENAUTO`.
LISP rutinleri için değişkenler: `DATE`, `TDCREATE`, `TDUPDATE`, `TDINDWG`, `TDUSRTIMER`, `VIEWSIZE`, `SCREENSIZE`, `CMDNAMES`,
`CMDACTIVE`, `LIMMIN`, `LIMMAX`, `WORLDUCS`, `UCSORG`, `UCSXDIR`, `UCSYDIR`, `PLATFORM`, `LOCALE`. LISP komut motoru çalışırken `CMDACTIVE` ve `CMDNAMES` onun durumunu verir. `ATTREQ` 0 iken `-INSERT` öznitelik sormaz.

`CMDECHO`, `CMDDIA`, `EXPERT`, `ATTDIA`, `HIGHLIGHT`, `BLIPMODE`, `NOMUTT`, `DRAGMODE`, `MENUECHO`, `REGENMODE`,
`PLINETYPE`, `SPLFRAME`, `SORTENTS`, `UCSFOLLOW`, `TEXTEVAL`, `ISAVEPERCENT`, `WHIPARC`, `ACADLSPASDOC`, `COORDS`, `AUDITCTL`, `DWGCHECK`,
`XLOADCTL`, `DEMANDLOAD`, `RASTERPREVIEW`, `TREEDEPTH`, `INDEXCTL` yalnız değer olarak saklanır: `(setvar "CMDECHO" 0)` yazan rutinler hata vermez, ama VoltCAD'in davranışı değişmez.

## Sınırlar

- REVCLOUD Düzenle yeni sınırı yalnız var olan köşelere bağlar (kenar ortasına değil) ve her seferinde bir bölümü değiştirir.
- ADDSELECTED: tabloda pencere açılır, yalnız katman ve genel özellikler taşınır; gradyan renkleri taşınmaz; blok öznitelikleri tanımdaki varsayılan değerleri alır;
  görüntü, altlık ve 3B katılar eklenmez. Tarama kaynağında deseni HPNAME, HPSCALE, HPANG üzerinden verir ve bu değerler sonra da kalır.
- FILL / QTEXT 3B görünümü ve sürükleme önizlemesini etkilemez; gizli tarama gösterilen noktadan yine seçilebilir.
- SKETCH'te silme / bağlama alt kipleri yoktur; 80 noktadan uzun spline izinde
  tolerans uygulanmaz, eğri her noktadan geçer.
- ARCTEXT harfleri ayrı TEXT nesneleridir (AutoCAD'in ArcAlignedText nesnesi değil); sonradan tek yazı gibi düzenlenmez.
- TCIRCLE'da sabit genişlik ve sabit yükseklik ayrı seçilemez; ikisi birlikte sabittir.
- SPLINEDIT'te köşe noktası (kink) yoktur. Ayrıntı: [duzenleme-secenekleri.md](duzenleme-secenekleri.md).
- WIPEOUTFRAME'in 2 (görünür, yazdırılmaz) değeri yoktur. UCSICON yalnız model alanındaki 2B simgeyi yönetir.
- FLATTEN 3B katı / ağları, eğik düzlemdeki nesneleri ve blokların içini değiştirmez; atlananların sayısını bildirir.
- VIEW: UCS, katman durumu ve görsel stil saklanmaz; 3B ya da döndürülmüş görünüm listelenir ama 2B tuvalde geri çağrılmaz.
  DWG'deki görünümler okunur, ama libredwg yeni sürüm (R2018) kaydını çözemeyebilir: o görünüm listelenmez. DWG çıktısına VoltCAD'de eklenen görünüm yazılmaz.
- Nesne yalıtımı oturumla sınırlıdır; dosyaya yazılmaz (`OBJECTISOLATIONMODE` 0).
- TIME: DXF / DWG'nin oluşturma ve son kayıt tarihi ile düzenleme süresi okunur; VoltCAD'de geçen süre yalnız .vcad'de saklanır.
  VoltCAD'in yeni yazdığı DXF gerçek tarih taşımaz, oluşturma "bilinmiyor" görünür.

## Düzeltilen açılış hataları

- Ekstrüzyonu ters (0,0,-1) olan AÇIK LWPOLYLINE, DWG / DXF açılışında kapalı oluyordu.
- Polyline'ın "çizgi tipi üretimi" bayrağı (DXF 70: 128) açılışta ve DXF kaydında kayboluyordu.
