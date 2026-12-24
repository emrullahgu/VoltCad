# Ölçü komutları: DLI, DAL, DRA, DDI, DAN, DAR, DOR

Kod: `src/commands/dims.js` · nesne kurucuları `src/smartdim.js` · test: `tests/olcu-komutlari.test.js`

Komutlar AutoCAD'in istem sırasıyla çalışır. Ölçülen değer komut satırına yazılır. Ölçü stili varsa stil, yoksa çizimdeki ilk ölçünün yazı yüksekliği kullanılır; böylece yakınlaştırma değişse de ölçüler aynı boyda olur.

| Komut | İstem sırası |
|---|---|
| DIMLINEAR (`DLI`) | ilk uzatma çizgisi ya da Enter: nesne seç → ikinci uzatma çizgisi → ölçü çizgisi konumu veya [Mtext/Text/Horizontal/Vertical/Rotated] |
| DIMALIGNED (`DAL`) | ilk uzatma çizgisi ya da Enter: nesne seç → ikinci uzatma çizgisi → konum veya [Mtext/Text] |
| DIMRADIUS (`DRA`), DIMDIAMETER (`DDI`) | yay ya da daire → konum veya [Mtext/Text] |
| DIMANGULAR (`DAN`) | yay, daire, çizgi ya da Enter: köşe → ikinci kol → konum veya [Mtext/Text/Quadrant] |
| DIMARC (`DAR`) | yay ya da polyline yayı → konum veya [Mtext/Text] |
| DIMORDINATE (`DOR`) | özellik noktası (`O`: yeni orijin) → kılavuz ucu veya [Xdatum/Ydatum/Mtext/Text] |

Döndürülmüş UCS'te DIMORDINATE, UCS X ve Y koordinatını ölçer; kılavuz ve yazı UCS eksenlerine göre çizilir.

Yazı seçeneğinde `<>` ölçülen değerin yerine geçer (`4x<>`). Açısal ölçülerde de geçerlidir.

DONUT (`DO`): iç çap → dış çap → merkez (Enter'a kadar yinelenir). Çaplar hatırlanır.

## Farklar ve eksikler

- **Angle** (yazı açısı) seçeneği yok.
- **Mtext** seçeneği düzenleyici açmaz, Text gibi tek satır sorar.
- DIMARC'ta **Partial** ve **Leader** yok.
