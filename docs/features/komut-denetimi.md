# Komut denetimiyle eklenen komutlar

AutoCAD'in 2B komut, takma ad ve sistem değişkeni listesine karşı yapılan denetimin sonucu
[docs/arastirma/2026-12-24-komut-denetimi.md](../arastirma/2026-12-24-komut-denetimi.md) dosyasındadır. Tablo
`node tools/komut-denetimi.mjs --write` ile her adı gerçekten çalıştırarak yeniden üretilir.

## Çizim

| Komut | Ne yapar |
|---|---|
| `REVCLOUD` | Dikdörtgen, çokgen, serbest çizim ya da var olan nesneden revizyon bulutu. Yay uzunluğu (0: görünüme göre), normal / kaligrafi stil, yönü ters çevirme. Sonuç REVİZYON katmanına gider. |
| `DONUT` | İç çap, dış çap, art arda merkez; çaplar `DONUTID` / `DONUTOD` içinde kalır. İç çap 0 dolu dairedir. |
| `SKETCH` | Tıkla: kalem iner, imleç izi kaydedilir, tıkla: kalkar, Enter: kaydeder. Tür (çizgi / polyline / spline), artım, tolerans: `SKPOLY`, `SKETCHINC`, `SKTOLERANCE`. |
| `SOLID` (`SO`) | Dolu dörtgen / üçgen. 3. ve 4. nokta AutoCAD'deki gibi çapraz sıradadır. |
| `PTYPE` | Nokta stili penceresi (`PDMODE`, `PDSIZE`). |

## Express araçları

| Komut | Ne yapar |
|---|---|
| `BREAKLINE` | Kesme çizgisi; Boyut ve Uzantı seçenekleri (`BRKLINESIZE`, `BRKLINEEXT`). |
| `TCIRCLE` | Yazıların çevresine daire, yuva ya da dikdörtgen; döndürülmüş yazıda çerçeve de döner. |
| `ARCTEXT` | Yazıyı bir yay ya da daire üzerine, dıştan ya da içten yerleştirir. |
| `TCOUNT` | Seçilen yazılara X, Y ya da seçim sırasıyla numara: üzerine yaz, ön ek, son ek. |
| `FLATTEN` | Seçilenleri Z = 0 düzlemine indirir; kot ve kalınlığı sıfırlar. |

## Düzenleme ve görünürlük

- `OOPS` son silinen nesneleri geri getirir; silmeden sonra yapılan işler kalır (U'dan farkı budur).
- `MREDO` birden çok adımı yineler.
- `ISOLATEOBJECTS`, `HIDEOBJECTS`, `UNISOLATEOBJECTS`: nesneleri geçici gizler. Gizli nesne seçilmez, yakalanmaz ve
  **yazdırılmaz**; dosyaya her zaman yazılır. Geri alınabilir.
- `GEOMCONSTRAINT`, `DIMCONSTRAINT`: kısıtı tek komuttan seçtirir.
- `DATAEXTRACTION`, `EATTEXT`: Veri tablosu penceresini açar (XLSX / CSV çıktısı oradadır).

## Görünümler

`VIEW` (`V`) yöneticisi, `-VIEW` komut satırı (?, Sil, Geri çağır, Kaydet, Pencere) ve `VIEWGO`. Görünümler .vcad'de ve DXF'in
VIEW tablosunda saklanır; kaynak DXF'teki görünümler okunur, dokunulmayanlar aynen korunur.

## Bilgi

`TIME` (oluşturma, son değişiklik, düzenleme süresi, kronometre), `STATUS` (nesne sayısı, uzam, geçerli ayarlar), `REGENAUTO`.
LISP rutinleri için değişkenler: `DATE`, `TDCREATE`, `TDUPDATE`, `TDINDWG`, `TDUSRTIMER`, `VIEWSIZE`, `SCREENSIZE`, `CMDNAMES`,
`CMDACTIVE`, `LIMMIN`, `LIMMAX`, `WORLDUCS`, `UCSORG`, `UCSXDIR`, `UCSYDIR`, `PLATFORM`, `LOCALE`.

`CMDECHO`, `CMDDIA`, `EXPERT`, `ATTREQ`, `ATTDIA`, `HIGHLIGHT`, `BLIPMODE`, `NOMUTT`, `FILLMODE`, `QTEXTMODE`, `DRAGMODE`, `MENUECHO`,
`REGENMODE` yalnız değer olarak saklanır: `(setvar "CMDECHO" 0)` yazan rutinler hata vermez, ama VoltCAD'in davranışı değişmez.

## Sınırlar

- REVCLOUD'un Değiştir (Modify) seçeneği yoktur. SKETCH'te silme / bağlama alt kipleri yoktur; 80 noktadan uzun spline izinde
  tolerans uygulanmaz, eğri her noktadan geçer.
- ARCTEXT harfleri ayrı TEXT nesneleridir (AutoCAD'in ArcAlignedText nesnesi değil); sonradan tek yazı gibi düzenlenmez.
- TCIRCLE'da sabit genişlik ve sabit yükseklik ayrı seçilemez; ikisi birlikte sabittir.
- FLATTEN 3B katı / ağları, eğik düzlemdeki nesneleri ve blokların içini değiştirmez; atlananların sayısını bildirir.
- VIEW: UCS, katman durumu ve görsel stil saklanmaz; 3B ya da döndürülmüş görünüm listelenir ama 2B tuvalde geri çağrılmaz.
  DWG dosyasındaki görünümler okunmaz; DWG çıktısına VoltCAD'de eklenen görünüm yazılmaz.
- Nesne yalıtımı oturumla sınırlıdır; dosyaya yazılmaz (`OBJECTISOLATIONMODE` 0).
- TIME: DXF / DWG'den açılan çizimin oluşturma tarihi okunmaz, "bilinmiyor" yazar; süre bilgisi yalnız .vcad'de saklanır.
