# Ölçü komutları: DLI, DAL, DRA, DDI, DAN, DAR, DOR

Kod: `src/commands/dims.js` · nesne kurucuları `src/smartdim.js` · test: `tests/olcu-komutlari.test.js`

Komutlar AutoCAD'in istem sırasıyla çalışır. Ölçülen değer komut satırına yazılır. Ölçü stili varsa stil, yoksa çizimdeki ilk ölçünün yazı yüksekliği kullanılır; böylece yakınlaştırma değişse de ölçüler aynı boyda olur.

| Komut | İstem sırası |
|---|---|
| DIMLINEAR (`DLI`) | ilk uzatma çizgisi ya da Enter: nesne seç → ikinci uzatma çizgisi → ölçü çizgisi konumu veya [Mtext/Text/Angle/Horizontal/Vertical/Rotated] |
| DIMALIGNED (`DAL`) | ilk uzatma çizgisi ya da Enter: nesne seç → ikinci uzatma çizgisi → konum veya [Mtext/Text/Angle] |
| DIMRADIUS (`DRA`), DIMDIAMETER (`DDI`) | yay ya da daire → konum veya [Mtext/Text/Angle] |
| DIMJOGGED (`DJO`) | yay ya da daire → merkez yerine geçecek konum → ölçü çizgisi konumu → kırığın konumu veya [Mtext/Text/Angle] |
| DIMANGULAR (`DAN`) | yay, daire, çizgi ya da Enter: köşe → ikinci kol → konum veya [Mtext/Text/Angle/Quadrant] |
| DIMARC (`DAR`) | yay ya da polyline yayı → konum veya [Mtext/Text/Angle/Partial] |
| DIMORDINATE (`DOR`) | özellik noktası (`O`: yeni orijin) → kılavuz ucu veya [Xdatum/Ydatum/Mtext/Text/Angle] |

Döndürülmüş UCS'te DIMORDINATE, UCS X ve Y koordinatını ölçer; kılavuz ve yazı UCS eksenlerine göre çizilir.

DIMORDINATE'in **O** (orijin) seçeneğiyle verilen nokta aynı UCS ve aynı alan (model / pafta) içinde geçerlidir; UCS değişince ölçüm yeni UCS orijinindendir.

Yazı seçeneğinde `<>` ölçülen değerin yerine geçer (`4x<>`). Açısal ölçülerde de geçerlidir. **Angle** (Açı) ölçü yazısının açısını sorar; boş Enter yazıyı ölçüye göre kendiliğinden yönlendirir. DIMARC'ta **Partial** (Kısmi) yay üzerinde iki nokta sorar ve yalnız aradaki parçayı ölçer.

DONUT (`DO`): iç çap → dış çap → merkez (Enter'a kadar yinelenir). Çaplar hatırlanır.

## Farklar ve eksikler

- **Mtext** seçeneği düzenleyici açmaz, Text gibi tek satır sorar.
- DIMARC'ta **Leader** yok.
