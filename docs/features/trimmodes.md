# KIRP (TRIM) / UZAT (EXTEND) — AutoCAD seçenekleri

`TR`/`TRIM`/`KIRP` ve `EX`/`EXTEND`/`UZAT` komutları. İki kip vardır (TRIMEXTENDMODE; `O` Mod seçeneği): **Hızlı** (varsayılan) tüm görünür nesneleri kesici/sınır kenarı sayar; **Standart** önce kenarları sorar (Enter: tümü). Hiçbir kesiciyle (iç noktada) kesişmeyen nesneye KIRP'ta tıklanırsa nesne tümden silinir. Hızlı kipte boş alana iki tık, iki noktalı çittir. İstem sırası: [komut-esligi.md](komut-esligi.md).

| Seçenek | Ne yapar |
|---|---|
| `K` (ya da `T`, `B`) Kenarlar | Kesici/sınır kenarlarını seçtirir: nesneye tıklama, boş alanda iki köşeyle pencere (sağdan sola: kesişen), Shift+tık: çıkar, `U`: son seçimi geri al. Enter ile biter; seçim yoksa yeniden tüm nesneler. Seçili kenarlarla kesişmeyen nesne kırpılmaz (AutoCAD standart modu); kırpılan kenarın parçaları kenar kümesinde kalır. Komuttan önce seçili nesneler varsa doğrudan kenar kümesi olur (istemde "N seçili" yazar; `K` + Enter ile tüm nesnelere dönülür). |
| `Ç` (ya da `F`) Çit | Çoklu noktalı çit; Enter ile uygulanır, `G` son çit noktasını siler. KIRP: çitin kestiği her nesnede, kesişim noktasını içeren (iki kesişim arası) parçalar silinir. UZAT: çite değen her nesnenin kesişim noktasına yakın ucu uzar (her uç bir kez). Tüm çit işlemi tek geri alma adımıdır. |
| `E` kenar uZantısı | [Uzat/uzatMa] sorar (EDGEMODE). "Uzat"ta sınır/kesici kısa olsa da sanal uzantısı kullanılır: çizgi → sonsuz doğru, yay → tam çember, açık polyline'ın uç parçaları kendi doğrultusunda/çemberinde, elips yayı → tam elips. Ayar KIRP ve UZAT için ortaktır ve kalıcıdır. |
| `C` keSişen | İki köşeyle kesişen pencere: pencere kenarlarının kestiği parçalar kırpılır (UZAT'ta uçlar uzar). |
| `R` siL | KIRP'tan çıkmadan seçilen nesneleri siler. |
| `P` İzdüşüm | PROJMODE'u saklar; 2B çizimde etkisizdir. |
| `G` (ya da `U`) Geri al | Komuttan çıkmadan bu komuttaki son kırpma/uzatma işlemini geri alır (araç dışında çizim değişmişse reddeder). Kırpılan kenarın parçaları kenar kümesinden çıkarılıp eski nesne geri konur; araya K ile yeni kenar seçimi girdiyse yeni küme korunur. |
| Shift+tık | KIRP içinde uzatır, UZAT içinde kırpar (aynı kenar kümesiyle). Shift, çit ve kesişen pencerenin son noktasında ya da Enter'da basılıysa bütün işlem öteki komutunki olur. |

İmleç nesnenin üzerindeyken sonuç önizlenir: KIRP'ta silinecek parça kırmızı, UZAT'ta uzamış nesne vurgulu. 20 000'den çok nesneli çizimde sınır seçilmemişse UZAT önizlemesi kapalıdır.

UZAT artık **açık LWPOLYLINE'ın yay uç parçasını** kendi çemberi üzerinde uzatır (önceden reddediliyordu); ilk ya da son parça olabilir, yön (CW/CCW) korunur. Uçtaki tekrarlı (sıfır uzunluklu) köşe atlanır, uzatma bir önceki gerçek parçanın doğrultusunda yapılır.

Sınır ve silinecek nesne seçiminde `L` (son), `P` (önceki) ve `ALL` (tümü) yazılabilir.

## Bağıntılar
- Çizgi–çizgi: P + s·D = A + v·E → s = (W×E)/(D×E), v = (W×D)/(D×E), W = A − P (2B çapraz çarpım); |D×E| ≤ 10⁻¹²·|D||E| ise paralel/çakışık sayılır ve kesişim alınmaz.
- Çizgi–çember: merkezin doğru üzerindeki izdüşümü t₀, uzaklık d; h = √(r² − d²), s = (t₀ ± h)/|D|.
- Çember–çember: a = (r₁² − r₂² + d²)/(2d), h = √(r₁² − a²); eş merkezli çemberlerde kesişim yok sayılır.
- Polyline yayı: açıklık θ = 4·atan(bulge) — AutoCAD DXF Reference, VERTEX grup kodu 42 tanımı: bulge, yay parçasının kapsadığı açının dörtte birinin tanjantıdır, yay başlangıçtan bitişe saat yönündeyse negatiftir; LWPOLYLINE grup kodu 42 aynı büyüklüktür; uzatmada yeni açıklık θ' = θ + sgn(θ)·Δ, yeni bulge = tan(θ'/4), Δ < 2π − |θ|.
- Örnek (testte): merkez (10,110), R=10 yay ucu y=115 sınırına uzar → sin φ = 5/10, φ = 30°, uç (10+5√3, 115), bulge = tan 30° = 0,57735.

- Uzatmada ucun zaten üzerinde olduğu sınır sayılmaz: uç–sınır uzaklığı ≤ 16·ε·M (M: en büyük mutlak koordinat, ε = 2,2·10⁻¹⁶). Harita koordinatında (≈ 4 300 000 m) bu pay ~15 nm'dir; ucun birkaç mm ötesindeki sınır atlanmaz.
- Sınırın ucundaki pay kenar boyunun 10⁻⁹'udur, ama 32·ε·M'nin (harita koordinatında ~30 nm) altına inmez: kısa bir sınırın tam ucuna ya da köşeye gelen çizgi UZAT'ta ve KIRP'ta sınırı bulur.

## Kabuller ve sınırlamalar
- Çizgi, yay, daire ve (LW)POLYLINE kenarları analitik. ELLIPSE/SPLINE (hedef ya da kenar) gerçek eğri denklemiyle (curves.js) çözülür: eğri 256–4096 noktada örneklenip işaret değişimi aranır, kök gerçek eğri üzerinde ikiye bölmeyle (60 adım) bulunur; eğri–eğri kesişimi örnek çokgenlerinden başlatılıp Newton (2×2) ile iyileştirilir. Bir örnek aralığında iki kez kesen (çok sığ) ya da yalnız teğet değen kesişimler bulunamayabilir.
- XLINE ve RAY hem kenar hem hedeftir: kırpılan XLINE RAY (ya da LINE), kırpılan RAY LINE olur. UZAT yalnız RAY'in başlangıcını geriye uzatır; XLINE uzatılamaz (`docs/features/xline-ray.md`).
- Blok, ölçü, katı dolgu gibi diğer kenarlar çizim ilkelleriyle (doğru parçaları) temsil edilir. Yazı ve çok satırlı yazı, satırlarını saran ve yazıyla dönen kutusuyla kenardır; genişlik yazı tipi ölçüsünden kestirilir. Blok ve ölçü içindeki yazı kenar değildir.
- Polyline kendini kestiği yerden de kırpılır: Hızlı kipte her zaman, kenar seçiliyse yalnız kendisi de kenarsa. 2000 ve üzeri parçalı polyline'da, kendini kesen spline'da ve UZAT'ta kendisi kenar sayılmaz. Çakışık (üst üste) doğrular kesişim üretmez.
- Kenar seçiminde (K) yalnız iç noktada kesişim sayılır; kenara yalnız ucuyla değen nesne kırpılmaz. Kilitli katmandaki nesneler tıklanarak kenar seçilemez ve çitle kırpılmaz/uzatılmaz; hızlı modda yine kesici/sınırdır.
- Çitle kırpmada kenarlar işlem öncesi çizimden alınır: aynı çitle kırpılan nesneler birbirine ilk hâlleriyle kesicidir.
- Kenar uzantısı "Uzat"ta SPLINE kenarı uzatılmaz (yalnız çizgi, yay, açık polyline uç parçaları ve elips yayı). Tüm çizim taranır (sınır kutusuyla süzülmez); çok büyük çizimlerde tıklama başına süre artabilir.
- Kırpılan nesne silinip kalan parçalar yeni nesne olarak eklenir (DXF tanıtıcısı yenilenir); POLYLINE2D kırpılınca LWPOLYLINE olur; köşe bazlı genişlikler orantılı bölünür. Yay ya da spline uydurulmuş polyline uzatılınca çizilen eğri kalır, uydurma çerçevesi düşer.
- Kod: `src/trimmodes.js` (saf geometri), `src/ext/trimmodes.js` (araçlar); testler `tests/trimmodes.test.js`, `tests/trimmodes-tool.test.js`.
