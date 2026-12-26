# AYD: odaya armatür yerleştirme (lümen yöntemi)

Odanın içine tıklanır; hedef aydınlık düzeyi için gereken armatür sayısı bulunur ve armatürler ızgara düzeninde yerleştirilir. Ayrı hesap olarak noktasal aydınlık düzeyi için FOTOMETRİ, seçili odalara doğrulanmış yerleşim için ARMYERLES kullanılır.

## Komutlar

| Komut | İş |
|---|---|
| `AYD`, `AYDINLATMA`, `LUX` | Oda içine tıklayın ya da oda sınırını (kapalı polyline) seçin; pencerede değerleri girip **Armatürleri yerleştir** düğmesine basın |

## Hesap

- Armatür sayısı: N = E·A / (Φ·UF·MF). Pencere ayrıca oda indeksini k, ulaşılan Ē değerini, W/m² ve W/m²/100 lx değerlerini gösterir.
- UF armatür üreticisinin tablosundan alınmalıdır; hedef değer proje şartnamesiyle doğrulanır. Yöntem ortalama değer verir; düzgünlük ve kamaşma için fotometrik hesap gerekir.
- Armatürler `E-AYDINLATMA`, özet yazısı `E-HESAP` katmanına tek geri alma adımında yazılır.

## Özet yazısının güncelliği

Yazının dayandığı armatürler ve oda sınırı çizimle saklanır. Armatür taşınır, silinir, odaya yenisi eklenir ya da oda çizgisi değişirse MESAJLAR yazıyı **BAYAT** diye bildirir. Oda sınırı tek bir kapalı çizgi değil duvar çizgilerinden bulunmuşsa yalnız armatür değişikliği anlaşılır. Eski sürümde yazılmış özetler denetlenmez.
