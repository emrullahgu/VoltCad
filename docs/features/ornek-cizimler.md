# Örnek çizimler ve hızlı tur

**Dosyalar:** `src/samples/` (üreticiler), `src/ext/welcome.js` (başlangıç ekranı, tur), `tools/ornek-cizimler.mjs` (dosyaya yazma). Test: `tests/yardim-ornek.test.js`.

## Komutlar

| Komut | İş |
|---|---|
| `ORNEK`, `SAMPLE` | Örnek seçme penceresi |
| `TUR`, `TOUR` | Hızlı tur |

## Örnekler

| Örnek | İçerik |
|---|---|
| Konut elektrik planı | İki yatak odalı daire (cm): priz, anahtar, armatür, sekiz devre, linyeler, DP-1 pano cetveli, iki A3 pafta |
| Pano tek hat şeması | Atölye (mm): 250 kVA trafo, ana pano ve iki tali pano, kolon şeması, dört A3 pafta |
| Güneş enerjisi santrali | 246,4 kWp arazi santrali (m): 448 modül, 32 dizi, 4 evirici, DC/AC tek hat, iki A3 pafta |

Çizimler hazır dosya değildir; programın kendi sembolleri ve hesaplarıyla açılış anında üretilir. Örnek kaydedilmemiş yeni çizim olarak açılır, açık çizimlerin yerine geçmez. <!-- geliştirici -->Dosyaya yazmak için: `node tools/ornek-cizimler.mjs <dizin>`.<!-- /geliştirici -->

## Hızlı tur

Altı adımlı küçük bir karttır. Çizimi engellemez, odağı almaz; adım yapılınca kendiliğinden ilerler, "Turu kapat" ya da kart odaktayken Esc ile kapanır. Yalnız ilk kullanımda, başlangıç ekranı açıkken ve pencere en az 900 piksel genişken kendiliğinden görünür; bir kez kapatılınca yinelenmez.

## Sınırlar

- Projeler kurgusaldır. Eşzamanlılık, uzunluk ve cihaz değerleri örnek kabullerdir, gerçek projede kullanılmaz.
- GES örneğinde korunan donanımın darbe dayanım gerilimi (Uw) girilmediği için aşırı gerilim koruma denetiminin bu satırı "kontrol edilemedi" kalır.
- Örnekler yalnız kendi PDF çıktımızda gözle denetlendi; DXF hâlleri AutoCAD'de açılmadı.
- Metinler açılıştaki çıktı diliyle üretilir; dil sonradan değişince çizimdeki yazılar değişmez.
