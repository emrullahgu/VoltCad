# Geometri araçları: BOUNDARY, WIPEOUT, MEASUREGEOM, gelişmiş MATCHPROP

Kod: `src/boundtools.js`, `src/wipeout.js`, `src/measuregeom.js`, `src/matchprop.js` (saf hesap) · `src/ext/geomtools.js` (komutlar, kaplama, iletişim kutusu) · testler `tests/geomtools*.test.js`. Menü: **Araçlar ▾**.

## Komutlar
- **BO / BOUNDARY / SINIR** — iç noktaya tıklayın, bölge yeşil önizlenir; Enter ile kapalı LWPOLYLINE(ler) geçerli katmanda oluşur. `A` ada algılama AÇIK/KAPALI (açıkken iç kapalı halkalar — kolon, şaft — ayrı polyline olur ve net alandan düşülür), `G` son seçimi geri alır. Ekrandaki çizimden yay/daire parçaları bulge'lı yay olarak geri kazanılır (daire → 2 yarım yay).
- **WIPEOUT / MASKE** — noktalar (Enter: oluştur, `G` geri al) veya `P` / Enter ile kapalı polyline'dan (silinsin mi? `E`/`H`). `Ç` → çerçeveler `A` Açık / `K` Kapalı: çizimdeki ve blok tanımlarındaki tüm maskeler (geri alınabilir); yeni maske mevcut ayarı izler.
- **MEA / MEASUREGEOM** — `M` Mesafe (`Ç` çoklu nokta, toplam uzunluk), `Y` Yarıçap (daire, yay, polyline yayı), `A` Açı (yay; daire + ikinci nokta; iki çizgi; Enter: köşe + iki uç), `L` Alan (köşeler, `N` nesne, `E` ekle, `Ç` çıkar, `G` son ölçümü geri al), `X` çık. Sonuçlar kaplamada (eklenen yeşil, çıkarılan kırmızı) ve mesajda; birim biliniyorsa m² karşılığı.
- **MA / MATCHPROP** — kaynak → hedefler (tıklama veya boş alandan pencere: soldan sağa içinde kalan, sağdan sola kesişen). `A` **Ayarlar**: Katman, Renk, Çizgi tipi, Çizgi tipi ölçeği, Çizgi kalınlığı (lineweight), Kalınlık (thickness), Yazı yüksekliği + stili, Ölçü stili özellikleri, Tarama deseni/ölçek/açı onay kutuları (tarayıcıda saklanır). Her uygulama tek geri alma adımıdır.

## Bağıntılar
- Alan (Gauss/ayakkabı bağı) A = ½ Σ(xᵢyᵢ₊₁ − xᵢ₊₁yᵢ); bulge (DXF grup kodu 42) b = tan(θ/4) → r = c / (2 sin(θ/2)), yay boyu |rθ|, kiriş–yay arası alan ½r²(θ − sin θ) (yaylı polyline alanı tam hesaplanır).
- Daire πr², 2πr; elips πab, çevre ∫√(a²sin²t + b²cos²t)dt (Simpson, tur başına 2048 aralık); yay/elips yayı kirişle kapalı (Green teoremi).
- Mesafe d = √(Δx²+Δy²), XY açısı atan2(Δy, Δx); iki çizgi arası açı kesişimden seçim noktası tarafındaki ışınlar arasıdır (0–180°), yay açısı 0–360°.
- m² dönüşümü tanım gereği kesin çarpanlarla: mm 10⁻⁶, cm 10⁻⁴, in 0,0254² , ft 0,3048².
- BOUNDARY: görünür parçalar kesişim ve eş doğrultulu çakışma noktalarında bölünür, sarkan kenarlar budanır, tüm yüz çevrimleri izlenir; noktayı içeren en küçük CCW çevrim dış sınır, aynı bileşende olmayan ve başka adanın içinde kalmayan CW çevrimler adadır.
- WIPEOUT: sınır piksel koordinatında (sol üst orijin, y aşağı), W = konum + u(px+0,5) + v(H−py−0,5) (ezdxf `boundary_path_wcs` ile aynı); VoltCAD maskeleri 1×1 piksel, sınır −0,5…0,5.

## Kabuller ve sınırlamalar
- AutoCAD AREA kabulü: açık nesne uçlarını birleştiren kirişle kapalı sayılır, kiriş uzunluğu çevreye katılmaz. Spline vb. alanlar çizim çokgeninden yaklaşık ("yaklaşık" olarak etiketlenir).
- BOUNDARY yalnız ekranda görünen ve tamamen kapalı bölgeyi arar (boşluk toleransı yok); XLINE/RAY, yazı ve desenli tarama sınır sayılmaz; köprü çizgiyle duvara bağlı kolon ada değil sınırın parçası olur. Yay–doğru kesişim köşeleri çizim parçalamasının hassasiyetindedir (≤ R·(1 − cos 1,875°) ≈ 5,4·10⁻⁴·R).
- WIPEOUT ekranda (çizim sırasına göre, blok içinde de) ve PDF'te kâğıt rengiyle örter; SVG dışa aktarımı örtmez. Polyline yayları maskede parçalanır. DXF 2004'e gerçek `AcDbWipeout` + CLASSES + `ACAD_WIPEOUT_VARS` (WIPEOUTVARIABLES 70 = çerçeve) yazılır, ezdxf recover denetimi 0 hata/0 düzeltme; DWG/DXF açılırken WIPEOUTVARIABLES okunmaz (çerçeve açık kabul edilir).
- MATCHPROP: yazı/ölçü/tarama/kalınlık yalnız uygun türler arasında uygulanır. DWG'den gelen ölçüler blok görünümünü korur (yalnız stil adı değişir); kalınlık (39) ve yazı stili adı mevcut DXF 2004 yazıcısında dışa aktarılmaz (.vcad'de korunur). Saydamlık, çizim stili ve polyline genişliği ayarlarda yoktur.
- Komut aracı ESC ile iptal edilir; son ölçüm kaplamada ESC'ye kadar kalır.
