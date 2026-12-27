# ÖTELE (OFFSET) — yayları koruyan, kendini kesmeyen öteleme

`O` / `OFFSET` / `OTELE` komutu. LWPOLYLINE ve POLYLINE (2B) artık **yaylarıyla birlikte** (bulge korunarak, çokgene
çevrilmeden) ötelenir; ötelemede oluşan kendi kendini kesen döngüler atılır. Bir polyline birden çok parçaya
ayrılabilir (ör. dar boyunlu bir yuvanın içe ötelemesi iki kapalı polyline verir). LINE, ARC ve CIRCLE kendi
türünde, ELLIPSE ve SPLINE önceki gibi uydurma SPLINE olarak ötelenir.

## İstemler ve seçenekler (AutoCAD harfleri + Türkçe karşılıklar)

| İstem | Giriş | Ne yapar |
|---|---|---|
| Mesafe | sayı (`2,5` ya da `2.5`) | Öteleme mesafesi; bir sonraki komutta varsayılan olur. |
| Mesafe | iki nokta | İki tıklama arasındaki uzaklık mesafe olur (ikinci noktada sayı yazmak da mesafedir). |
| Mesafe | Enter | Varsayılan (`<…>` içinde yazan) mesafe ya da Noktadan geçen. |
| Mesafe | `T` (ya da `N`) **Noktadan geçen** (Through) | Her ötelemenin mesafesi tıklanan geçiş noktasından ölçülür: LINE, XLINE ve RAY için sonsuz doğruya dik uzaklık (AutoCAD gibi), ARC/CIRCLE için merkeze göre radyal fark, polyline/elips/spline için en kısa uzaklık. Sonraki komutta varsayılan "Noktadan geçen" olur (OFFSETDIST = −1; oturumun ilk varsayılanı da budur). |
| Mesafe | `E` (ya da `S`) **Sil** (Erase) | "Öteledikten sonra kaynak nesne silinsin mi?" — `E`/`Y` Evet, `H`/`N` Hayır (AutoCAD OFFSETERASE). Kaynak, ötelemeyle aynı geri alma adımında silinir. |
| Mesafe | `L` (ya da `K`) **Katman** (Layer) | `G`/`C` **Geçerli**: sonuç geçerli katmana konur (renk, çizgi tipi gibi diğer özellikler kaynaktan gelir); `K`/`S` **Kaynak** (varsayılan): kaynağın katmanı. |
| Nesne | tıklama | Ötelenecek nesne (kapalı katmandakiler seçilemez; kilitli katmandaki seçilmez, nedeni söylenir). |
| Nesne | `E`/`B` Bitir, Enter | Komuttan çıkar. |
| Nesne / Taraf | `U` (ya da `G`) **Geri al** | Bu komuttaki son ötelemeyi geri alır (araç dışında çizim değişmişse reddeder). |
| Taraf | tıklama | Ötelenecek taraf (Noktadan geçen modunda geçiş noktası). Önizleme imleçle güncellenir. |
| Taraf | `M` (ya da `Ç`) **Çoklu** (Multiple) | Aynı nesneden art arda öteleme: her yeni öteleme bir önceki sonuçtan yapılır (birden çok parça çıktıysa tıklanan noktaya en yakın parçadan). Noktadan geçen modunda her geçiş noktası ilk seçilen nesneye göre ölçülür. Enter: sonraki nesne. |
| Taraf | `E`/`B` Bitir, Enter | Komuttan çıkar (Çoklu modda Enter sonraki nesneye geçer). |

İstem satırının başında geçerli ayarlar gösterilir: `(Sil=Hayır, Katman=Kaynak, OFFSETGAPTYPE=0)`.
Ayarlar oturum boyunca, OFFSETGAPTYPE uygulama kapansa da korunur.

### OFFSETGAPTYPE

`OFFSETGAPTYPE` (ya da `OTELEBOSLUK`) komutuyla polyline'ın dışbükey köşelerinde ötelemenin açtığı boşluğun nasıl
doldurulacağı seçilir (AutoCAD sistem değişkeniyle aynı değerler):

| Değer | Dolgu |
|---|---|
| `0` (varsayılan) | Komşu parçalar kendi doğrultusunda (yay ise kendi çemberinde) uzatılıp kesiştirilir: keskin köşe. |
| `1` | Özgün köşe merkezli, öteleme mesafesi yarıçaplı yay. Sonucun her noktası özgüne tam d uzaklıktadır. |
| `2` | Pah: köşe yayının orta noktasındaki teğet doğru; pah doğrusunun özgün köşeye uzaklığı tam d'dir. |

## Algoritma

Yöntem CavalierContours'un paralel öteleme algoritmasıdır (Jedidiah Buck McCready, MIT lisansı,
`include/cavc/polylineoffset.hpp`; Rust sürümü `cavalier_contours`). <!-- geliştirici -->Kod kopyalanmadı; `src/offset2d.js` içinde
yeniden yazıldı.<!-- /geliştirici --> Polyline `(x, y, bulge)` dizisidir; bulge = tan(θ/4), θ yay açıklığı (DXF grup kodu 42, CCW > 0).

1. **Ham öteleme parçaları.** Her doğru, birim yönü (uₓ, u_y) için sol normal (−u_y, uₓ) yönünde d kadar kayar.
   Yay merkezi (c) ve yarıçapı (r): kiriş k, θ = 4·atan(b) için r = k / (2·sin(θ/2)); ötelenen yayın yarıçapı
   CCW yayda r − d, CW yayda r + d olur; açıklık (bulge) değişmez. Yarıçap ≤ 0 ise yay "çöker" (uçları birleştiren
   doğru olur; sonra geçersiz dilim olarak atılır).
2. **Birleştirme.** Ardışık ham parçalar gerçek kesişim noktalarında kırpılır (doğru–doğru, doğru–çember,
   çember–çember; iki kesişimde özgün köşeye yakın olanı). Kırpılan yayın yeni bulge değeri yönlü açıklıktan
   (0…2π) hesaplanır: b' = tan(θ'/4). Dışbükey köşedeki boşluk özgün köşe merkezli |d| yarıçaplı yayla
   doldurulur. Kesişim parçalardan birinin dışında kalıyorsa (ör. kısa kenar) iki parça tam bırakılıp kirişle
   bağlanır; kiriş geçersiz dilim olarak atılır (CavalierContours burada parçayı uzatıp kırpar; bu, sınırın
   gerçek parçalarını kesebildiğinden değiştirildi).
   **Neredeyse teğet köşeler.** Gerçek çizimlerde teğet olması gereken yay–doğru ya da yay–yay geçişleri bulge'ın
   8 haneyle saklanması veya koordinatların 3–6 ondalığa yuvarlanması yüzünden ~10⁻⁷…10⁻⁴ rad kırılır. Bu
   köşelerde iki ham parçanın uçları arasındaki boşluk (≈ |d|·θ) toleranslarla aynı büyüklüktedir ve kesişim/köşe
   yayı hesabı kötü koşulludur. Kırılma θ ≤ min(10⁻³, √(2·ε/|d|)) ise (ε: uzaklık toleransı) iki uç, özgün köşeye
   tam |d| uzaklıktaki açıortay noktasında birleştirilir; bu noktanın gerçek ötelemeden sapması |d|·θ²/8 ≤ ε/4'tür.
   Aynı nedenle merkez ve yarıçap farkı toplamı 10⁻⁷·S altındaki iki çember aynı çember, uçları birbirinin
   doğrusuna 10⁻¹⁰·S'den yakın iki doğru parçası çakışık sayılır; dilim noktasında kalan kırıntı yay parçası komşu
   yayla birleştirilir.
3. **Dilim noktaları.** Ham ötelemenin kendi kesişimleri ve "uzaklık düzey eğrileri" ile kesişimleri bulunur.
   Düzey eğrileri, özgün polyline'a uzaklığın tam |d| olabildiği eğrilerdir: her özgün parçanın iki yandaki
   ötelemesi ve her köşenin normal konisindeki |d| yarıçaplı yay (açık polyline uçlarında yarım daire).
   Bu noktalar arasında uzaklık − |d| işaret değiştirmez. Aramalar paketli R-ağacıyla (STR) yapılır.
4. **Doğrulama.** Her dilimin ara örnek noktalarının özgün polyline'a uzaklığı |d| ± ε olmalı ve dilim özgünü
   kesmemelidir; aksi hâlde atılır. Kaynağına göre ters yönde ilerleyen ham doğru parçaları da atılır.
5. **Dikiş.** Geçerli dilimler uç uca eklenir (aynı noktadan çıkan birden çok dilimde ham öteleme boyunca ileride
   olan seçilir); kapalı girdide halkalar kapanır, kapanmayan parçalar atılır. Dilim noktalarında aynı doğru ya da
   aynı çember üzerinde devam eden parçalar birleştirilir.
6. **OFFSETGAPTYPE.** 0 ve 2'de kalan köşe yayları (dilimlenip sivri uçta buluşan yay parçaları dahil) komşu
   parçaların uzatılmasıyla keskin köşeye ya da pah doğrusuna çevrilir. Yay parçası en çok 90° uzatılır. Yeni
   parça özgüne |d|'den yaklaşıyor, özgünü ya da sonucun başka bir parçasını kesiyorsa o köşede yay kalır.

Taraf seçimi: tıklanan noktaya en yakın parçadaki normal ile (nokta − en yakın nokta) vektörünün işareti;
en yakın nokta bir köşeyse iki komşu parçanın normallerinin toplamı (açıortay) kullanılır — kapalı basit
polyline'da iç/dış ayrımıyla aynı sonucu verir.

Toleranslar çizim boyutuna (S) göre ölçeklenir: konum 10⁻⁹·S, dikiş ve uzaklık 10⁻⁷·S. Hesap ilk köşe
orijin olacak şekilde yerel koordinatta yapılır (UTM gibi büyük koordinatlarda duyarlılık korunur).

## Sonuç varlığı

Polyline sonucu LWPOLYLINE'dır: katman (Katman seçeneğine göre), renk, çizgi tipi ve ölçeği, sabit genişlik
(grup kodu 43), yükseklik, çizgi tipi üretimi bayrağı (70 & 128) korunur; kapalılık bayrağı (70 & 1) sonuca
göre yazılır. Z− yönlü (OCS) polyline önce WCS'ye çevrilir, sonuç Z+ yönlüdür. Yeni nesnelere yeni DXF tanıtıcısı
verilir.

## Kabuller ve sınırlamalar

- Köşe bazlı genişlikler (40/41) aktarılmaz; sabit genişlik (43) korunur. POLYLINE (2B) sonuç LWPOLYLINE olur
  (önceki davranış); spline çerçeve köşeleri (70 & 16) yok sayılır.
- Yay köşesinde neredeyse 180° dönüp kendi üzerine katlanan (iki yayın sivri uçta birbirinin tarafına geçtiği)
  girdilerde, kapalı sonuç kapanamazsa o halka atılabilir.
- Kendini kesen kapalı polyline'larda sonuç, özgüne tam d uzaktaki geçerli parçalardan oluşur; AutoCAD'den farklı
  parçalanabilir.
- OFFSETGAPTYPE 0'da çok dar açılı köşeler uzun sivri uç üretir (AutoCAD gibi; sınır yok). Pah (2) yalnız tek
  yaydan oluşan köşelere uygulanır; dilimlenip sivri uçta birleşen köşe yaylarında yay kalır.
- `modify.js` `offsetEntity()` geriye uyum için polyline'da yalnız ilk parçayı döndürür; tüm parçalar için
  `offsetEntities()` kullanılır. LISP/betik yolu değişmedi.
- Keskin köşeli SPLINE'da (başlangıcı köşe olan kapalı eğri ya da tam katlı iç düğüm) düzgün parçalar ayrı ötelenir: açılan köşeye
  d yarıçaplı yay girer, kapanan köşe kesişme noktasında kırpılır. OFFSETGAPTYPE spline köşelerine uygulanmaz.
- Noktadan geçen, Sil ve Katman ayarları oturumluktur; OFFSETGAPTYPE kullanıcı tercihi olarak saklanır. Hiçbiri çizime ya da projeye yazılmaz.
- 10 000 köşeli polyline bir ötelemede 0,2–1 sn sürer (pah en yavaşı); önizleme taraf değişmedikçe yeniden
  hesaplanmaz.

Kod: `src/offset2d.js` (saf geometri), `src/ext/offset2d.js` (ÖTELE ve OFFSETGAPTYPE araçları);
testler `tests/offset2d.test.js`, `tests/offset2d-tool.test.js`.
