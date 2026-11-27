# KIRP (TRIM) / UZAT (EXTEND) — AutoCAD seçenekleri

`TR`/`TRIM`/`KIRP` ve `EX`/`EXTEND`/`UZAT` komutları. Varsayılan **hızlı mod** korunur: tüm görünür nesneler kesici/sınır kenarıdır, hiçbir kesiciyle (iç noktada) kesişmeyen nesneye KIRP'ta tıklanırsa nesne tümden silinir.

| Seçenek | Ne yapar |
|---|---|
| `K` (ya da `T`) Kenarlar | Kesici/sınır kenarlarını seçtirir: nesneye tıklama, boş alanda iki köşeyle pencere (sağdan sola: kesişen), Shift+tık: çıkar, `G`: son seçimi geri al. Enter ile biter; seçim yoksa yeniden tüm nesneler. Seçili kenarlarla kesişmeyen nesne kırpılmaz (AutoCAD standart modu); kırpılan kenarın parçaları kenar kümesinde kalır. |
| `Ç` (ya da `F`) Çit | Çoklu noktalı çit; Enter ile uygulanır, `G` son çit noktasını siler. KIRP: çitin kestiği her nesnede, kesişim noktasını içeren (iki kesişim arası) parçalar silinir. UZAT: çite değen her nesnenin kesişim noktasına yakın ucu uzar (her uç bir kez). Tüm çit işlemi tek geri alma adımıdır. |
| `E` Kenar modu | Uzat ↔ Uzatma yok (AutoCAD EDGEMODE). "Uzat"ta sınır/kesici kısa olsa da sanal uzantısı kullanılır: çizgi → sonsuz doğru, yay → tam çember, açık polyline'ın uç parçaları kendi doğrultusunda/çemberinde, elips yayı → tam elips. Ayar oturum boyunca KIRP ve UZAT için ortaktır. |
| `G` (ya da `U`) Geri al | Komuttan çıkmadan bu komuttaki son kırpma/uzatma işlemini geri alır (araç dışında çizim değişmişse reddeder). |
| Shift+tık | KIRP içinde uzatır, UZAT içinde kırpar (aynı kenar kümesiyle). |

UZAT artık **açık LWPOLYLINE'ın yay uç parçasını** kendi çemberi üzerinde uzatır (önceden reddediliyordu); ilk ya da son parça olabilir, yön (CW/CCW) korunur.

## Bağıntılar
- Çizgi–çizgi: P + s·D = A + v·E → s = (W×E)/(D×E), v = (W×D)/(D×E), W = A − P (2B çapraz çarpım); |D×E| ≤ 10⁻¹²·|D||E| ise paralel/çakışık sayılır ve kesişim alınmaz.
- Çizgi–çember: merkezin doğru üzerindeki izdüşümü t₀, uzaklık d; h = √(r² − d²), s = (t₀ ± h)/|D|.
- Çember–çember: a = (r₁² − r₂² + d²)/(2d), h = √(r₁² − a²); eş merkezli çemberlerde kesişim yok sayılır.
- Polyline yayı: açıklık θ = 4·atan(bulge) (AutoCAD DXF Reference, LWPOLYLINE grup kodu 42); uzatmada yeni açıklık θ' = θ + sgn(θ)·Δ, yeni bulge = tan(θ'/4), Δ < 2π − |θ|.
- Örnek (testte): merkez (10,110), R=10 yay ucu y=115 sınırına uzar → sin φ = 5/10, φ = 30°, uç (10+5√3, 115), bulge = tan 30° = 0,57735.

## Kabuller ve sınırlamalar
- Çizgi, yay, daire ve (LW)POLYLINE kenarları analitik; ELLIPSE/SPLINE hedefler ve blok, yazı, ölçü, SPLINE gibi kenarlar çizim ilkelleri / örneklenmiş doğru parçalarıyla (yaylar 1°'lik parçalarla) temsil edilir.
- Nesnenin kendisiyle kesişimi kesici sayılmaz (önceki davranış). Çakışık (üst üste) doğrular kesişim üretmez.
- Kenar seçiminde (K) yalnız iç noktada kesişim sayılır; kenara yalnız ucuyla değen nesne kırpılmaz. Kilitli katmandaki nesneler tıklanarak kenar seçilemez ve çitle kırpılmaz/uzatılmaz; hızlı modda yine kesici/sınırdır.
- Çitle kırpmada kenarlar işlem öncesi çizimden alınır: aynı çitle kırpılan nesneler birbirine ilk hâlleriyle kesicidir.
- Kenar modu "Uzat"ta tüm çizim taranır (sınır kutusuyla süzülmez); çok büyük çizimlerde tıklama başına süre artabilir.
- Kırpılan nesne silinip kalan parçalar yeni nesne olarak eklenir (DXF tanıtıcısı yenilenir); POLYLINE2D kırpılınca LWPOLYLINE olur, köşe bazlı genişlikler korunmaz (önceki davranış).
- Kod: `src/trimmodes.js` (saf geometri), `src/ext/trimmodes.js` (araçlar); testler `tests/trimmodes.test.js`, `tests/trimmodes-tool.test.js`.
