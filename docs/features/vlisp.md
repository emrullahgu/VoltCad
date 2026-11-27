# Visual LISP: vlax-curve-* ve VLA nesne özellikleri

AutoLISP yorumlayıcısına (src/lisp.js) `registerLispInstaller` ile Visual LISP (ActiveX) alt kümesi eklenir.
Mantık `src/vlisp.js` (DOM yok), kayıt `src/ext/vlisp.js`. Testler: `tests/vlisp.test.js`.

**Eğri işlevleri** (ename ya da VLA-OBJECT alır; LINE, ARC, CIRCLE, LWPOLYLINE/POLYLINE2D, ELLIPSE, SPLINE):
`vlax-curve-getStartPoint/getEndPoint/getStartParam/getEndParam/getDistAtParam/getParamAtDist/getPointAtDist/getPointAtParam/getDistAtPoint/getParamAtPoint/getClosestPointTo` (3. bağımsız değişken: uzatma), `getArea`, `getFirstDeriv`, `isClosed`.
Parametre kuralları (AutoCAD): LINE → başlangıçtan uzaklık (0…L); ARC → başlangıç/bitiş açısı rad, bitiş < başlangıç ise +2π;
CIRCLE → 0…2π; LWPOLYLINE → köşe indisi + kesir (yaylı parçada kesir taranan açıyla orantılı, kapalıda bitiş = köşe sayısı);
ELLIPSE → parametrik açı (P = C + M·cos t + m·sin t, m = oran·(Z×M)); SPLINE → NURBS düğüm parametresi (curves.js `nurbsOf`).

**Bağıntılar:** bulge parçası θ = 4·atan(b), R = c / (2·sin(θ/2)), yay uzunluğu R·|θ|. Alan Green teoremi ½∮(x dy − y dx):
açık eğri uçlarını birleştiren kirişle kapatılır; yay/bulge parçası kiriş–yay alanı R²/2·(θ − sin θ), elips yayı ab/2·(Δ − sin Δ).
`getFirstDeriv` = dP/dt (LINE'da birim yön vektörü, yayda büyüklüğü R, bulge parçasında R·θ). ELLIPSE ve SPLINE uzunluğu 5 noktalı
Gauss–Legendre ile parça parça sayısal integral (elips 512, spline düğüm aralığı başına 16 parça); uzaklık → parametre Newton + ikiye bölme;
en yakın nokta örnekleme + altın oran + Newton (rasyonel NURBS türevi homojen koordinatlarda analitik). Uzatma: LINE sonsuz doğru,
ARC tam daire, ELLIPSE yayı tam elips, açık LWPOLYLINE ilk/son parça (doğru → ışın, yay → tam daire).

**VLA nesneleri:** `vlax-ename->vla-object`, `vlax-vla-object->ename`, `vla-get-X` / `vla-put-X`, `vlax-get-property` / `vlax-put-property`,
`vlax-get` / `vlax-put` (doğal LISP değerleri), `vlax-property-available-p`, `vla-delete`, `vlax-erased-p`, `vlax-release-object` (boş işlem), `vl-load-com` (boş işlem).
Özellikler: Layer, Color (AcColor 0…256), Linetype, Lineweight (AcLineWeight: −1/−2/−3 ve 0, 5, 9 … 211 — 1/100 mm), ObjectName (AcDbLine, AcDbArc, AcDbPolyline …),
Handle, StartPoint/EndPoint (LINE; ARC ve ELLIPSE'te salt okunur), Center, Radius, Length (LINE, LWPOLYLINE), ArcLength, Circumference, Area
(CIRCLE'da yazılabilir), TextString, Height, InsertionPoint, Rotation (TEXT/MTEXT/INSERT), Closed (:vlax-true/:vlax-false), Coordinates (LWPOLYLINE, POINT).
Her `put` bir `doc.modifyIds` → `doc.commit` adımıdır (GERİ AL ile geri alınır); kilitli katmandaki nesne değiştirilemez.
**Sarmalayıcılar:** `vlax-3D-point`, `vlax-make-variant`, `vlax-variant-value`, `vlax-variant-type`, `vlax-make-safearray`, `vlax-safearray-fill`,
`vlax-safearray->list`, `vlax-safearray-get/put-element`, `-get-dim`, `-get-l-bound`, `-get-u-bound`, `vlax-safearray-type`;
`vlax-vb*` sabitleri COM VARTYPE değerleridir (vbLong 3, vbDouble 5, vbString 8, vbBoolean 11, vbArray 8192 …). `type` → VLA-OBJECT / VARIANT / SAFEARRAY.

**Kabuller ve sınırlamalar:**
- "Eğri üzerinde" toleransı 1e-8 × ölçek (ölçek = max(1, uzunluk, uç koordinatları)); dışındaki noktada getParamAtPoint/getDistAtPoint nil döner.
- Aralık dışı parametre/uzaklık → nil. Eğri olmayan nesnede vlax-curve-* hata verir.
- isClosed: kapalı bayrağı ya da başlangıç = bitiş (geometrik kapalılık). OCS z = −1 daire/yay/çoklu çizgi WCS'e çevrilerek değerlendirilir.
- LINE dışındaki eğriler XY'ye paralel düzlemde kabul edilir (z = merkez z'si / elevation). SPLINE için uzatma yapılmaz.
- Uydurma noktalı SPLINE parametresi VoltCAD'in Catmull-Rom → Bezier dönüşümünün düğümleridir (AutoCAD kiriş parametrelemesinden farklıdır).
- POLYLINE2D'de eğri uydurma köşeleri olduğu gibi kullanılır, spline kontrol köşeleri (bayrak 16) atlanır; POLYLINE3D desteklenmez.
- Gerçek renkli nesnede Color en yakın ACI'yi döndürür (VoltCAD kabulü). ObjectName eşlemesi bilinmeyen türlerde AcDbEntity'dir.
- Tutamacı olmayan (VoltCAD'de yeni çizilmiş) nesneye ilk Handle sorgusunda benzersiz bir tutamaç atanır; DXF 2004 yazıcısı tutamaçları
  yeniden numaralandırdığından kayıtta korunmaz. TEXT'te InsertionPoint değişince hizalama noktası da aynı ötelemeyle taşınır.
- Nesne ekleme (vla-addLine vb.), ModelSpace/ActiveDocument nesneleri ve reaktörler kapsam dışıdır.
