# Visual LISP: vlax-curve-* ve VLA nesne özellikleri

AutoLISP yorumlayıcısına <!-- geliştirici -->(src/lisp.js) `registerLispInstaller` ile <!-- /geliştirici -->Visual LISP (ActiveX) alt kümesi eklenir.
<!-- geliştirici -->Mantık `src/vlisp.js` (DOM yok), kayıt `src/ext/vlisp.js`.<!-- /geliştirici --> Testler: `tests/vlisp.test.js`, `tests/vlisp-edge.test.js`.

**Eğri işlevleri** (ename ya da VLA-OBJECT alır; LINE, ARC, CIRCLE, LWPOLYLINE/POLYLINE2D, ELLIPSE, SPLINE):
`vlax-curve-getStartPoint/getEndPoint/getStartParam/getEndParam/getDistAtParam/getParamAtDist/getPointAtDist/getPointAtParam/getDistAtPoint/getParamAtPoint/getClosestPointTo` (3. bağımsız değişken: uzatma), `getArea`, `getFirstDeriv`, `isClosed`. Girdi/çıktı noktaları WCS'tedir (AutoCAD'deki gibi; UCS dönüşümü için `trans`).
Parametre kuralları (AutoCAD): LINE → başlangıçtan uzaklık (0…L); ARC → DXF 50/51 açıları (OCS, rad), bitiş < başlangıç ise +2π;
CIRCLE → 0…2π; LWPOLYLINE → köşe indisi + kesir (yaylı parçada kesir taranan açıyla orantılı, kapalıda bitiş = köşe sayısı);
ELLIPSE → parametrik açı (P = C + M·cos t + m·sin t, m = oran·(N×M)); SPLINE → NURBS düğüm parametresi (curves.js `nurbsOf`).

**Bağıntılar:** bulge parçası θ = 4·atan(b), R = c / (2·sin(θ/2)), yay uzunluğu R·|θ|. Alan Green teoremi ½∮(x dy − y dx), büyük (UTM)
koordinatlarda sadeleşme olmasın diye ilk köşeye göre: açık eğri uçlarını birleştiren kirişle kapatılır; yay/bulge parçası kiriş–yay alanı R²/2·(θ − sin θ), elips yayı ab/2·(Δ − sin Δ).
`getFirstDeriv` = dP/dt: yayda büyüklüğü R, bulge parçasında R·θ, doğru parçasında Q − P, LINE'da birim yön vektörü (parametre = uzaklık).
Autodesk belgeleri türevin büyüklüğünü tanımlamaz; LINE için AutoCAD'in (bitiş − başlangıç) döndürdüğünü bildiren forum gözlemleri vardır
ve doğrulanamamıştır — LISP kodunda türevin yalnız yönü kullanılmalıdır. ELLIPSE ve SPLINE uzunluğu 5 noktalı Gauss–Legendre ile parça parça
(elips 512, spline düğüm aralığı başına 16 parça); uzaklık → parametre Newton + ikiye bölme; en yakın nokta örnekleme + altın oran + Newton
(rasyonel NURBS türevi homojen koordinatlarda analitik). Uzatma: LINE sonsuz doğru, ARC tam daire, ELLIPSE yayı tam elips,
açık LWPOLYLINE ilk/son parça (doğru → ışın, yay → tam daire).

**VLA nesneleri:** `vlax-ename->vla-object`, `vlax-vla-object->ename`, `vla-get-X` / `vla-put-X`, `vlax-get-property` / `vlax-put-property`,
`vlax-get` / `vlax-put` (doğal LISP değerleri), `vlax-property-available-p`, `vla-delete`, `vlax-erased-p`, `vlax-release-object` ve `vl-load-com` (boş işlem).
Özellikler: Layer, Color (AcColor 0…256), Linetype, Lineweight (AcLineWeight: −1/−2/−3 ve 0, 5, 9 … 211 — 1/100 mm), ObjectName (AcDbLine, AcDbArc, AcDbPolyline …),
Handle, StartPoint/EndPoint (LINE; ARC ve ELLIPSE'te salt okunur), Center, Radius, Length (LINE, LWPOLYLINE), ArcLength, Circumference, Area
(CIRCLE'da yazılabilir), TextString, Height, InsertionPoint, Rotation (TEXT/MTEXT/INSERT; MTEXT'te yön vektörü DXF 11 ile birlikte), Closed (:vlax-true/:vlax-false), Coordinates (LWPOLYLINE, POINT).
Her `put` bir `doc.modifyIds` → `doc.commit` adımıdır (GERİ AL / YİNELE ile geri alınır); kilitli katmandaki nesne değiştirilemez/silinemez.
**Sarmalayıcılar:** `vlax-3D-point`, `vlax-make-variant`, `vlax-variant-value`, `vlax-variant-type`, `vlax-make-safearray`, `vlax-safearray-fill`, `vlax-safearray->list`,
`vlax-safearray-get/put-element`, `-get-dim`, `-get-l-bound`, `-get-u-bound`, `vlax-safearray-type`; `vlax-vb*` sabitleri COM VARTYPE değerleridir
(vbLong 3, vbDouble 5, vbString 8, vbBoolean 11, vbArray 8192 …). ActiveX sayılamaları: `acByBlock` 0, `acRed`…`acWhite` 1…7, `acByLayer` 256,
`acLnWtByLayer` −1, `acLnWtByBlock` −2, `acLnWtByLwDefault` −3, `acLnWt000`…`acLnWt211`. `type` → VLA-OBJECT / VARIANT / SAFEARRAY.

**Kabuller ve sınırlamalar:**
- "Eğri üzerinde" toleransı 1e-8 × ölçek (ölçek = max(1, uzunluk, uç koordinatları)); dışındaki noktada getParamAtPoint/getDistAtPoint nil döner.
- Aralık dışı parametre/uzaklık → nil. Eğri olmayan nesnede vlax-curve-* hata verir. OCS z = −1 nesneler: WCS = (−x, y, −z); yay/daire parametresi saklanan OCS açısıdır.
- LINE dışındaki eğriler XY'ye paralel düzlemde kabul edilir (z = merkez z'si / elevation). SPLINE için uzatma yapılmaz.
- Uydurma noktalı SPLINE parametresi VoltCAD'in Catmull-Rom → Bezier dönüşümünün düğümleridir (AutoCAD kiriş parametrelemesinden farklıdır).
- POLYLINE2D'de eğri uydurma köşeleri olduğu gibi kullanılır, spline kontrol köşeleri (bayrak 16) atlanır; POLYLINE3D desteklenmez.
- Gerçek renkli nesnede Color en yakın ACI'yi döndürür (VoltCAD kabulü); bilinmeyen türlerde ObjectName AcDbEntity'dir. SAFEARRAY en çok 10⁷ eleman (VoltCAD kabulü).
- Tanıtıcısı olmayan nesneye ilk Handle sorgusunda benzersiz tanıtıcı atanır (geri alma adımı değildir; DXF 2004 yazıcısı tanıtıcıları yeniden numaralandırır). TEXT'te InsertionPoint değişince hizalama noktası da aynı ötelemeyle taşınır.
- Pafta (layout) modunda da LISP yorumlayıcısı model belgesiyle çalışır<!-- geliştirici --> (lisp.js ile aynı)<!-- /geliştirici -->.

**Belge ve koleksiyonlar** (`src/vlaapp.js`, `src/vlamore.js`): `vlax-get-acad-object` → ActiveDocument, ModelSpace, Layers, Blocks, Linetypes, TextStyles, Layouts, Utility, ActiveLayer, ActiveSelectionSet (son `ssget` sonucu); `vlax-for`, `vlax-map-collection`, `vlax-invoke(-method)`, `vlax-method-applicable-p`, `vlax-dump-object`.
- Ekleme (ModelSpace ve blok tanımı): AddLine, AddCircle, AddArc, AddPoint, AddText, AddMText, AddLightWeightPolyline, AddPolyline, Add3DPoly, AddEllipse, AddXline, AddRay, AddSolid, AddSpline, AddHatch (AppendOuterLoop / AppendInnerLoop: tek kapalı nesne ya da uç uca çizgi ve yaylar), AddDimAligned, AddDimRotated, InsertBlock.
- Nesne: Move, Rotate, ScaleEntity, Mirror, Copy, Offset, Explode, Delete, TransformBy (yalnız XY düzleminde düzgün ölçek), ArrayRectangular, ArrayPolar, IntersectWith, GetBoundingBox, GetAttributes, GetBulge / SetBulge, GetWidth / SetWidth, AddVertex, GetXData / SetXData.
- Belge: StartUndoMark / EndUndoMark, Regen, GetVariable / SetVariable, HandleToObject, ObjectIdToObject, SendCommand (`(command …)` ile aynı izinler), PurgeAll, Save.
- Reaktörler (`src/lispreact.js`): komut, düzenleyici, LISP, sistem değişkeni, veritabanı ve nesne reaktörlerinin temel olayları; desteklenmeyen tür ya da olay hata verir. Geri al / yinele de silindi, geri geldi ve değişti olaylarını üretir (yaratması geri alınan nesne silinmiş sayılır); bu olaylara yanıt veren işlev çizimi değiştiremez, çünkü yeni bir adım yineleme geçmişini silerdi.
- **Yok:** dış COM (`vlax-create-object` nil döner: Excel, FileSystemObject …), PaperSpace, TrueColor nesnesi, SelectionSets koleksiyonu, Dictionaries / uzantı sözlüğü nesneleri, dinamik blok özellikleri, AddTable, AddLeader / AddMLeader, AddRegion, `vlax-queueexpr`. Tablo kaydı (katman, blok) `vla-delete` ile silinmez; PURGE kullanın.
