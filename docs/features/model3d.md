# 3B modelleme: yükseklik/kalınlık, EXTRUDE, 3DFACE, görsel stiller

Basit 3B yapı (duvar, kolon, kanal, pano gövdesi vb.) için AutoCAD'in klasik "2½B" yöntemi: nesnelere yükseklik (Z) ve kalınlık (Z yönünde yükseltme) verilir, kapalı profiller yükseltilir, serbest yüzler 3DFACE ile çizilir; sonuç 3B görüntüleyicide incelenir. Kod: `src/model3d.js` (saf geometri), `src/ext/model3d.js` (komutlar, Özellik paneli), `src/view3d.js` + `src/view3d-tools.js` (görüntüleyici).

## Komutlar
- **ELEV** (`ELEVATION`, `YUKSEKLIK`): yeni çizilen nesnelerin varsayılan yüksekliği ve 3B kalınlığı (Enter: değeri korur). Çizgi/daire/yay/polyline'a kalınlık; çizgi, daire, yay, elips, polyline, yazı, MTEXT, blok, nokta, spline'a yükseklik uygulanır. Değerler Özellik panelinde (seçim yokken) "3B" bölümünden de girilir.
- **Özellik paneli → 3B**: seçili nesnelerin "Yükseklik (Z)" ve "3B kalınlık" değerleri (geri alınabilir; aynı değer yeniden girilirse geri al adımı oluşmaz). Farklı değerlerde `*Farklı*` görünür. 3B nesnelerde (3DFACE, 3B polyline, spline) tüm noktalar birlikte kaydırılır, eğim korunur.
- **EXTRUDE** (`EXT`): seçili kapalı LWPOLYLINE / daire. Yükseklik yazılır (eksi: aşağı) veya iki nokta gösterilir. `K` = 3B kalınlık (DXF 39; varsayılan), `A` = 3DFACE ağı (yan yüzler; profil değişmez), `P` = alt/üst kapak aç/kapat (kulak kırpma üçgenlemesi), `B32` = daire bölüm sayısı (4'ün katı, varsayılan 64).
- **3DFACE** (`3F`): 3 veya 4 köşe; `x,y,z` ve `@dx,dy,dz` yazılabilir, Z yazılmazsa geçerli yükseklik. `G` sonraki kenarı görünmez yapar. 4. köşeden sonra yeni yüz önceki yüzün 4. ve 3. köşesiyle devam eder; 3 köşede Enter üçgen yüz verir.
- **VSCURRENT** (`VS`): 3B görünümü açar; `T` tel kafes, `G` gölgeli, `K` gölgeli+kenar, `S` gizli çizgi; `D` dik, `P` perspektif.
- **3B görüntüleyici alt çubuğu**: Stil seçimi, Perspektif/Dik geçişi (görünen boyut korunur), Z kesit (kaydırıcının üstündeki geometri kırpılır, mavi düzlem gösterilir), **Ölç (3B)**: iki köşeye tıklanır (12 px yakalama; üst üste düşen köşelerde kameraya yakın olan), sonuç `Mesafe, ΔX, ΔY, ΔZ, XY`.

## Bağıntılar
- Profil alanı (Gauss/shoelace): A = ½ Σ (xᵢ·yᵢ₊₁ − xᵢ₊₁·yᵢ); işaret yönü verir (CCW +). Kapak normalleri: alt −Z, üst +Z; yan yüzler dışa bakar.
- Kulak kırpma: basit (kendini kesmeyen, deliksiz) n köşeli çokgen n−2 üçgene ayrılır; üçgen alanları toplamı çokgen alanına eşittir (testlerde doğrulanır).
- 3DFACE alanı: ½|AB × AC| + ½|AC × AD|. 3B mesafe: d = √(Δx² + Δy² + Δz²).
- DXF grup kodları (AutoCAD DXF Reference, ENTITIES): 39 kalınlık (LINE, CIRCLE, ARC, LWPOLYLINE), 38 LWPOLYLINE yüksekliği, 70 3DFACE görünmez kenar bayrakları (1, 2, 4, 8 = 1.–4. kenar). DXF 2004 çıktısı ezdxf `recover` denetiminde 0 hata verir.

## Kabuller
- Daire 64 kenarlı düzgün çokgenle, polyline yayları `bulgePts` örneklemesiyle yaklaşık alınır (çokgen alanı gerçek alandan biraz küçüktür).
- Ağda düşey kenarlar yalnız polyline köşelerinde ve dairenin çeyrek noktalarında görünür (AutoCAD ISOLINES=4 benzeri); kapak köşegenleri görünmez, sınır kenarları görünür.
- ELEV değerleri oturum boyunca geçerlidir (çizim dosyasına yazılmaz) ve yalnız çizim araçlarıyla oluşturulan nesnelere uygulanır; kopya/dizi/yapıştır/LISP `entmake` etkilenmez.

## Sınırlamalar
- Delikli profil (iç halka) ve kendini kesen profil kapağı üretilmez (uyarı verilir); EXTRUDE katı (3DSOLID/ACIS) üretmez.
- Gizli çizgi stili bir yaklaşımdır: yalnız yüzler (3DFACE, kalınlık yan yüzleri, SOLID) örter; kalınlıksız 2B nesneler örtmez. Z kesitinde kesit yüzeyi doldurulmaz.
- libredwg-web 0.9.4, DWG/DXF açılırken LINE/CIRCLE/ARC kalınlığını (BT tipli alan) aktarmaz; LWPOLYLINE kalınlık/yüksekliği ve 3DFACE bayrakları okunur. Tüm değerler `.vcad` ve DXF 2004 çıktısında korunur; DXF R12 çıktısı kalınlık yazmaz.
- OCS'si ters (ekstrüzyon Z = −1) nesnelerde panelde gösterilen yükseklik OCS değeridir. 3B ölçüm yalnız köşelere yakalar (kenar ortası/kesişim yok).
