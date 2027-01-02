# 3B modelleme: yükseklik/kalınlık, EXTRUDE, 3DFACE, görsel stiller

Basit 3B yapı (duvar, kolon, kanal, pano gövdesi vb.) için AutoCAD'in klasik "2½B" yöntemi: nesnelere yükseklik (Z) ve kalınlık (Z yönünde yükseltme) verilir, kapalı profiller yükseltilir, serbest yüzler 3DFACE ile çizilir; sonuç 3B görüntüleyicide incelenir. Kod: `src/model3d.js` (saf geometri), `src/ext/model3d.js` (komutlar, Özellik paneli), `src/view3d.js` + `src/view3d-tools.js` (görüntüleyici).

## Komutlar
- **ELEV** (`ELEVATION`, `YUKSEKLIK`): yeni çizilen nesnelerin varsayılan yüksekliği ve 3B kalınlığı (Enter: değeri korur). Çizgi/daire/yay/polyline'a kalınlık; çizgi, daire, yay, elips, polyline, yazı, MTEXT, blok, nokta, spline'a yükseklik uygulanır. Değerler Özellik panelinde (seçim yokken) "3B" bölümünden de girilir.
- **Özellik paneli → 3B**: seçili nesnelerin "Yükseklik (Z)" ve "3B kalınlık" değerleri (geri alınabilir; aynı değer yeniden girilirse geri al adımı oluşmaz). Farklı değerlerde `*Farklı*` görünür. 3B nesnelerde (3DFACE, 3B polyline, spline) tüm noktalar birlikte kaydırılır, eğim korunur. Değerler WCS'dedir: OCS'si ters (ekstrüzyon 0,0,−1) nesnelerde saklanan OCS değerinin işareti çevrilerek gösterilir/yazılır (+ kalınlık her zaman yukarı).
- **EXTRUDE** (`EXT`) artık katı (VSOLID) üretir: bkz. kernel3d.md. Aşağıdaki kalınlık / yüz ağı aracı **EXTRUDEAG** (`EXTRUDEMESH`) adıyla ya da EXTRUDE içinde `Kalınlık` / `yüz Ağı` seçeneğiyle açılır.
- **EXTRUDEAG**: seçili kapalı LWPOLYLINE / daire. Yükseklik yazılır (WCS Z yönünde, eksi: aşağı; OCS'si ters profilde de + yukarıdır) veya iki nokta gösterilir (yükseklik = iki nokta arası 3B mesafe, her zaman +). Yükseklik isteminde virgül ondalık ayırıcıdır (`2,5` = 2,5); ilk nokta yazılacaksa `x;y` ya da `x,y,z`, 2. nokta isteminde `x,y` nokta olarak okunur. `K` = 3B kalınlık (DXF 39; varsayılan), `A` = 3DFACE ağı (yan yüzler; profil değişmez), `P` = alt/üst kapak aç/kapat (kulak kırpma üçgenlemesi), `B32` = daire bölüm sayısı (4'ün katı, varsayılan 64).
- **3DFACE** (`3F`): 3 veya 4 köşe; `x,y,z` ve `@dx,dy,dz` yazılabilir, Z yazılmazsa geçerli yükseklik. `G` sonraki kenarı görünmez yapar. `@dx,dy` (Z'siz göreli giriş) önceki köşenin Z'sini korur. 4. köşeden sonra AutoCAD'deki gibi devam eder: önceki yüzün 3. ve 4. köşesi sırasıyla yeni yüzün 1. ve 2. köşesi olur (merdiven düzeni P1 P2 P3 P4 → P3 P4 P5 P6); ortak kenar önceki yüzde `G` ile gizlendiyse yeni yüzde de gizlidir. 3 köşede Enter üçgen yüz verir (kapanış kenarı DXF'te 4. kenar: bayrak 8).
- **VSCURRENT** (`VS`): 3B görünümü açar; `T` tel kafes, `G` gölgeli, `K` gölgeli+kenar, `S` gizli çizgi; `D` dik, `P` perspektif. `SHADEMODE` ve `VISUALSTYLES` (`VSM`) aynı komuttur.
- **VPOINT** (`-VP`, `DDVPOINT`, `3BGORUNUS`): hazır görünüş (Üst, Alt, ÖN, ARka, SOl, SAğ, GB / GD / KD / KB izometrik) ya da `x,y,z` bakış doğrultusu.
- **HIDE** (`HI`): gizli çizgi stili.
- **3DPOLY** (`3P`): Z'li köşelerle 3B polyline; `Geri al`, `Kapat`. Z yazılmazsa önceki köşenin kotu.
- Çizim değişince (geri al dahil) açık 3B görünüm kendiliğinden yenilenir; kamera, stil ve kesit korunur. Kurulması 1,5 saniyeyi aşan modelde yenileme elle yapılır ("Yenile"); süre her kurulumda yeniden ölçülür. Kamera, nesne eski yerinden uzağa taşınsa da korunur. GPU tamponları yerel orijine göredir: UTM koordinatlarında titreme / yuvarlama olmaz.
- **3B görünümde seçim** (`src/pick3d.js`, `src/ext/pick3d.js`): komut yokken ve "Nesneleri seçin" isteminde tıklama nesneyi seçer (Shift çıkarır); öndeki yüz ya da 5 px içindeki kenar alınır, kesitle gizlenen taraf atlanır, tel kafeste yalnız çizgiler seçilir. Seçim 2B ile ortaktır, mavi çizgiyle gösterilir. Blok içeriği blok başvurusunu seçer. Komut nokta istiyorsa tıklama imlece en yakın 3B köşeyi (12 px, yeşil kutu) `x, y, z` olarak verir: 3DMOVE, 3DROTATE, 3DALIGN, SLICE… 3B görünümde kullanılabilir. Sürükleme her zaman görünümü döndürür.
- **3B görüntüleyici alt çubuğu**: Stil seçimi, Perspektif/Dik geçişi (görünen boyut korunur), Z kesit (kaydırıcının üstündeki geometri kırpılır, mavi düzlem gösterilir), **Ölç (3B)**: iki köşeye tıklanır (12 px yakalama; üst üste düşen köşelerde kameraya yakın olan), sonuç `Mesafe, ΔX, ΔY, ΔZ, XY` (mm/cm çizimlerde 2, m/ft/inç çizimlerde 4, birimsizde 3 ondalık). Nesneler kendi renkleriyle (ACI / gerçek renk / ByBlock; ByLayer'da katman rengi) çizilir.

- **3DORBIT** (`3B`, `ORBIT`): 3B görünümü açar veya kapatır. Sol düğmeyle sürükleme döndürür, sağ düğmeyle sürükleme kaydırır, tekerlek yakınlaştırır.
- **3B taşıma tutamaçları** (`src/grip3d.js`): seçimin ortasındaki X, Y veya Z düğmesini sürükleyin. Mavi çizgiler önizlemeyi, sayı dünya eksenindeki uzaklığı gösterir. Bırakınca tek geri alma adımı oluşur. Esc, işaretçi yakalamasının kaybı veya çizim değişikliği sürüklemeyi iptal eder. Bakış doğrultusuna yakın eksen gizlenir.
- Tutamaçlar VSOLID, LINE, 3DFACE, POLYLINE3D, SPLINE ve INSERT seçimlerinde çalışır. `GRIPS`, `GRIPOBJLIMIT` ve `GRIPSIZE` geçerlidir. Kilitli katman, inceleme modu, etkin komut, ölçüm veya kesitte gizlenir.

## Bağıntılar
- Profil alanı (Gauss/shoelace): A = ½ Σ (xᵢ·yᵢ₊₁ − xᵢ₊₁·yᵢ); işaret yönü verir (CCW +). Kapak normalleri: alt −Z, üst +Z; yan yüzler dışa bakar.
- Kulak kırpma: basit (kendini kesmeyen, deliksiz) n köşeli çokgen n−2 üçgene ayrılır (doğrusal ara köşeler alan katkısı olmadığından atlanır); üçgen alanları toplamı çokgen alanına eşittir (testlerde doğrulanır).
- 3DFACE alanı: ½|AB × AC| + ½|AC × AD|. 3B mesafe: d = √(Δx² + Δy² + Δz²).
- DXF grup kodları (AutoCAD DXF Reference, ENTITIES): 39 kalınlık (LINE, CIRCLE, ARC, LWPOLYLINE; R12'de POLYLINE), 38 LWPOLYLINE yüksekliği, 210/220/230 ekstrüzyon yönü, 70 3DFACE görünmez kenar bayrakları (1, 2, 4, 8 = 1.–4. kenar). Hem DXF 2004 hem R12 (AC1009) çıktısı ezdxf `recover` denetiminde 0 hata / 0 düzeltme verir ve değerler geri okunur.
- OCS (AutoCAD DXF Reference, Arbitrary Axis Algorithm): N = (0,0,−1) için OCS X = (−1,0,0), Y = (0,1,0) → WCS (x, y, z) = (−x, y, −z). CIRCLE/ARC/LWPOLYLINE/TEXT/INSERT/SOLID noktaları ve yüksekliği OCS'de, LINE/ELLIPSE/MTEXT/POINT/SPLINE/3DFACE noktaları WCS'dedir; kalınlık her türde ekstrüzyon yönünde uzanır. 3B görünüm (bloklar dahil: x aynalanır, Z işaret değiştirir), Özellik paneli ve EXTRUDE bu dönüşümü uygular; taşı/döndür vb. dönüşümlerde (`normalizeOcs`) yükseklik ve kalınlığın işareti de çevrilir, 3B konum korunur.

## Blok parçalama (EXPLODE, BURST, parçalayarak INSERT)
Parçalar 3B konumunu korur (`src/explodez.js`): WCS z′ = zScale·(z − taban Z) + ekleme Z; kalınlık zScale ile çarpılır, ters OCS'li (0,0,−1) blok aynalanır. VSOLID her ölçekte katı kalır. ACIS katısı Z'si değişmiyorsa ham kalır, değişiyorsa üçgen ağı katısına (VSOLID), ham ağ (POLYFACE, MESH) 3DFACE'lere çevrilir. Ağa çevrilemeyen ACIS katısı içeren blok parçalanmaz, ileti nedenini söyler. Eşit olmayan XY ölçeğinde elipse dönen daire ve yayın kalınlığı saklanamaz.

## Kabuller
- Daire 64 kenarlı düzgün çokgenle, polyline yayları kirişlerle yaklaşık alınır (çokgen alanı gerçek alandan biraz küçüktür).
- Ağda düşey kenarlar yalnız polyline köşelerinde ve dairenin çeyrek noktalarında görünür (AutoCAD ISOLINES=4 benzeri); kapak köşegenleri görünmez, sınır kenarları görünür.
- ELEV değerleri oturum boyunca geçerlidir (çizim dosyasına yazılmaz) ve şu komutların yeni nesnelerine uygulanır: çizim araçları, BOUNDARY, LISP `(command ...)`. Yükseklik nesnenin Z'sine eklenir (çizim araçlarında Z = 0 olduğundan Z = yükseklik). Kopya/dizi/yapıştır, LISP `entmake` ve 3DFACE (Z'yi kendisi alır) etkilenmez. DIVIDE/MEASURE noktaları ve blokları bölünen nesnenin yüksekliğine konur.

## Sınırlamalar
- Delikli profil (iç halka) ve kendini kesen profil kapağı EXTRUDEAG'de üretilmez (uyarı verilir); delikli profil için EXTRUDE (katı) kullanılır.
- Gizli çizgi stili bir yaklaşımdır: yalnız yüzler (3DFACE, kalınlık yan yüzleri, SOLID) örter; kalınlıksız 2B nesneler örtmez. Z kesitinde kesit yüzeyi doldurulmaz.
- DWG/DXF açılırken LINE/CIRCLE/ARC kalınlığı okunamaz; LWPOLYLINE kalınlık/yüksekliği ve 3DFACE bayrakları okunur. Tüm değerler `.vcad`, DXF 2004 ve DXF R12 çıktısında korunur.
- 3B görünümde pencereyle seçim ve kenar ortası / merkez yakalaması yoktur. Nokta yalnız köşeden verilir. Tutamaçlar seçimi taşır.
- 3B ölçüm yalnız köşelere yakalar (kenar ortası/kesişim yok). EXTRUDE yalnız Z yönünde (WCS) yükseltir; eğik ekstrüzyon yönlü (210 ≠ 0,0,±1) nesneler 3B görünümde XY düzleminde kabul edilir.
- Paftada (kâğıt alanı) EXTRUDEAG/3DFACE çalışır, ancak 3B görünüm yalnız Model'i gösterir.
