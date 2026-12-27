# Özel ölçek listesi (SCALELISTEDIT)

AutoCAD'deki SCALELISTEDIT gibi, her çizimin kendi ölçek listesi vardır. Liste ölçekli PDF / yazdırma diyaloğunda ve pafta görünüm penceresi ölçeği diyaloğunda (VPSCALE) seçilir.

## Komutlar

| Komut | Ne yapar |
|---|---|
| `SCALELISTEDIT`, `OLCEKLISTESI`, `ÖLÇEKLİSTESİ`, `OLCEKLER` | Ölçek listesini düzenler: ekle, güncelle, sil, yukarı/aşağı taşı, varsayılanlara dön. Ayrıca **Görünüm** ve **Biçim** menülerinde "Ölçek listesi". |
| `VPSCALE` / `VPS` (pafta sekmesinde) | Pencerenin içine tıklayınca açılan diyalogda ölçek listeden ya da "Özel…" ile seçilir. |
| `PLOT` (ölçekli PDF) | "Ölçek" seçicisinde "Kâğıda sığdır", listedeki ölçekler ve "Özel…" bulunur. |

## Ölçek tanımı

Her ölçek **kâğıt birimi = çizim birimi** oranıdır ve bir adı vardır:

- `1 = 50` → 1:50
- `1 = 33,3` → 1:33,3 (ondalık virgül ya da nokta)
- `2 = 1` → 2:1 (detay büyütmesi)

Çizim birimi, model biriminden bağımsız olarak gerçek milimetredir: model metre ile çizilmiş olsa bile 1:50, kâğıttaki 1 mm'nin gerçekte 50 mm olduğu anlamına gelir.

"Özel…" kutusuna `1:75`, `1/75`, `75` (= 1:75) ya da `2:1` yazılabilir. "Listeye ekle" düğmesi yazılan ölçeği çizimin listesine kalıcı olarak ekler.

## Varsayılan liste

1:1, 1:2, 1:5, 1:10, 1:20, 1:25, 1:50, 1:75, 1:100, 1:200, 1:250, 1:500, 1:1000, 1:2000, 1:5000, 2:1, 5:1, 10:1.

## Nerede saklanır

Liste `.vcad` dosyasında `scalelist` belge verisi olarak saklanır. Liste varsayılanla aynıysa hiçbir şey yazılmaz. En çok 200 ölçek tutulur; aynı ad iki kez kullanılamaz.

DXF'e `ACAD_SCALELIST` sözlüğü olarak yazılır (Ü2.10b). Dosyadaki liste kayıtta korunur ama çizimin listesinin yerine geçmez: yalnız açıklamalı nesnelerin kullandığı ve VoltCAD'in adından çözemediği ölçekler (ör. "Detay") listeye eklenir.

## Görüntü biçimi

Büyütme ölçekleri (N < 1) PDF'te `2:1`, antette `2/1` olarak yazılır. Küçültme ölçekleri eskisi gibi `1:N` / `1/N` biçimindedir. PDF dosya adına ölçek `1-50` ya da `2-1` olarak eklenir.

## Sınırlamalar

- Ek açıklama ölçeği (CANNOSCALE) ve ek açıklamalı yazı/ölçü/MLEADER nesneleri ayrı bir modüldedir: [annoscale](annoscale.md). Ek açıklamalı nesnelerin ölçekleri bu listedeki ADLARLA tutulur; bir ölçeğin adı listeden silinirse ad "1:N" biçimindeyse yine çözülür, değilse o ölçek nesnede karşılıksız kalır. Ek açıklamalı olmayan yazı ve ölçülerin boyu ölçeğe göre kendiliğinden değişmez.

Saf mantık: `src/scalelist.js`. Arayüz: `src/ext/scalelist.js`. Testler: `tests/scalelist.test.js`.
