# Komut eşliği: AutoCAD istem sırası ve seçenekleri

Kod: `src/commands/` (`draw.js`, `modify.js`, `corner.js`, `blend.js`, `explode.js`, `pedit.js`, `array.js`, `inquiry.js`, `polypath.js`, `kw.js`, `util.js`) · `src/ext/offset2d.js`, `src/ext/trimmodes.js`, `src/ext/geomtools.js` (MATCHPROP) · `src/cmdvars.js` (hatırlanan değerler) · `src/cmdgeom.js` (saf geometri). Testler: `tests/u1-komut-esligi.test.js`, `tests/u3-duzen-komut.test.js`. İstem API'si: [prompt-api.md](prompt-api.md). Plan: `docs/arastirma/2026-12-21-urunlesme-plani.md` §8.1 Ü1.10.

Çekirdek çizim, düzenleme ve sorgu komutları AutoCAD'in sorduğu sırayla sorar. Seçenekler, `<varsayılan>` değerler ve hatırlanan ayarlar da AutoCAD'dekiler gibidir.

Bütün 2B komut, takma ad ve değişkenlerin çalıştırılmış durumu: [komut denetimi](../arastirma/2026-12-24-komut-denetimi.md). REVCLOUD, DONUT, SKETCH, VIEW, TIME ve Express araçları: [komut-denetimi.md](komut-denetimi.md).

## Kullanım

- Seçenekler AutoCAD harfiyle ya da Türkçe karşılığıyla yazılır. Türkçe arayüzde de **AutoCAD harfi her zaman kendi seçeneğini seçer**. Bu yüzden bazı Türkçe seçeneklerin kısaltması ilk harf değildir: PLINE'da `U` Geri al kalsın diye Uzunluk `Z`'dir (`uZunluk`).
- Kısaltma, istemde büyük yazılan harflerdir. `YArım genişlik` için `YA` yazılır.
- Enter ya da Boşluk `<…>` içindeki değeri kabul eder.
- Mesafe ve açı istemlerinde (yarıçap, dönme açısı…) `a,b` ondalık ayırıcısı virgül olan dillerde (Türkçe) sayıdır, ötekilerde AutoCAD'deki gibi noktadır. Türkçede `0,0`, `30.5,40` ve `10,-5` her zaman noktadır; kesin nokta için `#30,40` ya da `@dx,dy` yazın. Virgüllü sayı ilk kez okunduğunda komut satırı bunu bildirir.
- PLINE iki noktadan sonra **Kapat** sunar. BREAK'te ikinci nokta dairenin üstüne tıklanınca Merkez yakalaması yok sayılır, imlecin yeri alınır.
- ZOOM ölçeği kesirli yazılabilir: `1/50XP`, `1/2X`. Betikte ve LISP `command` içinde de bütün seçenekler geçerlidir.
- `ALANIC` (`AN`) kapalı bir alanın içine tıklanınca alanını ve çevresini yazar; köşe köşe ölçmek için `AREA` kullanılır.
- Çok adımlı komutlarda `U` (Geri al) komuttan çıkmadan son adımı geri alır.

## Komut tablosu

Durum: **tam** — istem sırası ve seçenekler karşılandı. **kısmi** — farkı "Farklar ve eksikler" bölümünde yazılı.

İstemler AutoCAD'in İngilizce metniyle verilmiştir. `→` sonraki istem demektir.

### Çizim

| Komut | AutoCAD istem sırası | Durum |
|---|---|---|
| LINE | Specify first point (Enter: son çizgi/yaydan devam) → Specify next point or [Close/Undo] | tam |
| PLINE | Specify start point → Specify next point or [Arc/Close/Halfwidth/Length/Undo/Width] · yay kipinde: Specify endpoint of arc or [Angle/CEnter/CLose/Direction/Halfwidth/Line/Radius/Second pt/Undo/Width] | kısmi |
| CIRCLE | Specify center point or [3P/2P/Ttr] → Specify radius or [Diameter] `<son>` | tam |
| ARC | Specify start point or [Center] (Enter: son uca teğet) → second point or [Center/End] → end point · merkezli yolda [Angle/chord Length] · bitişli yolda center point or [Angle/Direction/Radius] | tam |
| ELLIPSE | Specify axis endpoint or [Arc/Center] → other endpoint of axis → distance to other axis or [Rotation] · yayda: start angle or [Parameter] → end angle or [Parameter/Included angle] | kısmi |
| RECTANG | Specify first corner point or [Chamfer/Elevation/Fillet/Thickness/Width] → other corner point or [Area/Dimensions/Rotation] | tam |
| POLYGON | Enter number of sides `<4>` → center of polygon or [Edge] → [Inscribed in circle/Circumscribed about circle] `<I>` → radius of circle | tam |
| SPLINE | Specify first point or [Method/Knots/Object] → next point or [start Tangency/toLerance] → next point or [end Tangency/toLerance/Undo/Close] · CV yönteminde [Method/Degree/Object] ve [Close/Undo] | kısmi |
| XLINE | Specify a point or [Hor/Ver/Ang/Bisect/Offset] → through point (Enter'a kadar) | tam |
| RAY | Specify start point → through point (Enter'a kadar) | tam |
| POINT | Specify a point (PDMODE ve PDSIZE bildirilir) | tam |
| DIVIDE | Select object to divide → Enter the number of segments or [Block] · Block: name → Align block with object? `<Y>` → number of segments | tam |
| MEASURE | Select object to measure → Specify length of segment or [Block] | tam |

### Komut satırı sürümleri ve özellikler

Kod: `src/ext/klasikcli.js`, `src/ext/propcmds.js`. Sınama: `tests/komut-satiri-surumleri.test.js`. Ayrıca [bloklar](blocks.md), [tarama](hatch3.md), [yazı](text-editor.md), [pafta](pafta.md).

| Komut | AutoCAD istem sırası | Durum |
|---|---|---|
| -ARRAY | Select objects → [Rectangular/Polar] `<R>` → rows `<1>` → columns `<1>` → distance between rows or unit cell → distance between columns · polar: center or [Base] → items (Enter: atla) → angle to fill `<360>` → [angle between items] → Rotate? `<Y>` (No: son seçilen nesnenin merkezi, başlangıcı ya da ekleme noktası döner) | tam |
| SOLID | first → second → third → fourth `<exit>`; Enter: üçgen | tam |
| COLOR, CECOLOR | 1–255, ByLayer, ByBlock, renk adı, R,G,B, #rrggbb | tam |
| CHPROP | [Color/LAyer/LType/ltScale/LWeight/Thickness/TRansparency] | kısmi: Material, Plotstyle, Annotative yok |
| CHANGE | Specify change point or [Properties] | kısmi: değişim noktası yalnız çizgi ve dairede |
| SETBYLAYER | Select objects → Change ByBlock to ByLayer? `<Y>` | kısmi: Settings yok; blok içine işlemez |
| SELECT | Select objects (sonraki komutta `P`) | tam |
| MREDO | Enter number of actions or [All/Last] | tam |
| OOPS | — (son ERASE ya da -BLOCK nesneleri, aradaki işlemler korunarak döner) | tam |

Nesne seçtiren tekil istemlerde (PEDIT, DIVIDE, BREAK…) `L` son çizilen nesneyi seçer.

### Düzenleme

| Komut | AutoCAD istem sırası | Durum |
|---|---|---|
| OFFSET | Specify offset distance or [Through/Erase/Layer] `<Through>` → Select object to offset or [Exit/Undo] `<Exit>` → point on side or [Exit/Multiple/Undo] `<Exit>` | tam |
| TRIM | Hızlı: Select object to trim or shift-select to extend or [cuTting edges/Crossing/mOde/Project/eRase/Undo] · Standart: Select cutting edges or [mOde] `<select all>` → [Fence/Crossing/Project/Edge/eRase/Undo] | kısmi |
| EXTEND | Hızlı: Select object to extend or shift-select to trim or [Boundary edges/Crossing/mOde/Project/Undo] · Standart: Select boundary edges or [mOde] `<select all>` → [Fence/Crossing/Project/Edge/Undo] | kısmi |
| FILLET | Select first object or [Undo/Polyline/Radius/Trim/Multiple] → second object or shift-select to apply corner or [Radius] | tam |
| CHAMFER | Select first line or [Undo/Polyline/Distance/Angle/Trim/mEthod/Multiple] → second line or shift-select to apply corner or [Distance/Angle/Method] | tam |
| MOVE | Select objects → base point or [Displacement] `<Displacement>` → second point `<use first point as displacement>` | tam |
| COPY | Select objects → base point or [Displacement/mOde] (Mod Tek iken [Displacement/mOde/Multiple]) → second point or [Array] → second point or [Array/Exit/Undo] `<Exit>` · Array: number of items → second point or [Fit] | tam |
| ROTATE | Select objects → base point → rotation angle or [Copy/Reference] `<son>` | tam |
| SCALE | Select objects → base point → scale factor or [Copy/Reference] | tam |
| MIRROR | Select objects → first point → second point of mirror line → Erase source objects? `<No>` | kısmi |
| STRETCH | Select objects (kesişen pencere, Enter) → base point or [Displacement] → second point | tam |
| ARRAY | Select objects → Enter array type [Rectangular/PAth/POlar] `<Rectangular>` | tam |
| ARRAYRECT | [ASsociative/Base point/COUnt/Spacing/COLumns/Rows/eXit] `<eXit>` | kısmi |
| ARRAYPATH | Select path curve → [ASsociative/Method/Base point/Tangent direction/Items/Rows/Align items/eXit] `<eXit>` | kısmi |
| ARRAYPOLAR | Specify center point or [Base point] → [ASsociative/Base point/Items/Angle between/Fill angle/ROWs/ROTate items/eXit] `<eXit>` | kısmi |
| BREAK | Select object → second break point or [First point] (`@`: aynı nokta) | tam |
| BREAKATPOINT | Select object → Specify break point | tam |
| BLEND | Select first object or [CONtinuity] → Select second object · CONtinuity: [Tangent/Smooth] | tam |
| BURST | Select objects | tam |
| JOIN | Select source object or multiple objects → Select objects to join (yay ve elips yayı kaynakta [cLose]) | tam |
| EXPLODE | Select objects | tam |
| PEDIT | Select polyline or [Multiple] → (turn it into one? `<Y>`) → [Close(Open)/Join/Width/Edit vertex/Fit/Spline/Decurve/Ltype gen/Reverse/Undo] · Multiple'da [Close/Open/Join/Width/Fit/Spline/Decurve/Ltype gen/Reverse/Undo], Join: fuzz distance or [Jointype] `<0>` · köşede [Next/Previous/Break/Insert/Move/Regen/Straighten/Tangent/Width/eXit] | kısmi |
| SPLINEDIT | Select spline → [Close(Open)/Join/Fit data/Edit vertex/convert to Polyline/Reverse/Undo/eXit] · Fit data: [Add/Close(Open)/Delete/Move/Purge/Tangents/eXit] · Edit vertex: [Add/Delete/Elevate order/Move/Weight/eXit] | kısmi (Kink, toLerance yok) |
| OOPS | — | tam |
| LENGTHEN | Select an object to measure or [DElta/Percent/Total/DYnamic] `<Total>` → Select an object to change or [Undo] · DElta ve Total'de [Angle] | tam |
| ALIGN | Select objects → first source/destination → second source/destination → third source point `<continue>` → Scale objects? `<No>` | kısmi |
| ERASE | Select objects | tam |
| MATCHPROP | Select source object → Select destination object(s) or [Settings] | tam |

### Sorgu

| Komut | AutoCAD istem sırası | Durum |
|---|---|---|
| LIST | Select objects | tam |
| DIST | Specify first point → second point or [Multiple points] · Multiple: next point or [Arc/Close/Length/Undo/Total] `<Total>` | tam |
| AREA | Specify first corner point or [Object/Add area/Subtract area] `<Object>` → next point or [Arc/Length/Undo/Total] `<Total>` | tam |
| ID | Specify point | tam |

Yalnız VoltCAD'de: `ALANIC` (`AN`) tıklanan iç noktayı çevreleyen kapalı bölgenin alanını verir, `ZE` tüm çizimi ekrana sığdırır.

## Hatırlanan değerler

Hepsi komut satırına adı yazılarak ya da SETVAR ile okunur ve değiştirilir.

| Saklandığı yer | Değişkenler |
|---|---|
| Çizim (`.vcad` ve DXF/DWG başlığı) | FILLETRAD, CHAMFERA, CHAMFERB, CHAMFERC, CHAMFERD, PLINEWID, PDMODE, PDSIZE, MIRRTEXT, SPLINESEGS, SPLINETYPE |
| Çizim (yalnız `.vcad`) | PELLIPSE (DXF başlığında karşılığı yok) |
| Kullanıcı (uygulama kapansa da kalır) | OFFSETGAPTYPE, TRIMMODE, TRIMEXTENDMODE, EDGEMODE, PROJMODE, ARRAYTYPE, ARRAYASSOCIATIVITY, PEDITACCEPT |
| Oturum | OFFSETDIST (eksi: Noktadan geçen), CIRCLERAD, POLYSIDES, CHAMMODE, COPYMODE, SPLMETHOD, SPLKNOTS, SPLDEGREE; son dönme açısı, ölçek çarpanı, yer değiştirme, DİKDÖRTGEN ayarları, LENGTHEN değerleri, dizi adetleri |
| Salt okunur sonuç | AREA, PERIMETER, DISTANCE |

Çizimde saklanan değişkenler DXF ve DWG açılırken dosyanın başlığından okunur. Geçersiz bir değer (ör. PDMODE 7) yok sayılır ve varsayılan kullanılır.

PDMODE nokta görünümünü seçer: 0 nokta, 1 yok, 2 artı, 3 çarpı, 4 çizgi; 32 eklenirse daire, 64 eklenirse kare çizilir. VoltCAD'de 0 küçük bir artı olarak görünür (tek piksel seçilemeyecek kadar küçüktür).

## Farklar ve eksikler

- **Ölçü komutları ve yazılan koordinatlar.** Ayrı belgelerde: [olcu-komutlari.md](olcu-komutlari.md), [koordinat-girisi.md](koordinat-girisi.md).
- **PLINE, PEDIT genişliği.** Parça başına değişen genişlik ekranda çizilir ve `.vcad`'de saklanır. JOIN, BREAK, TRIM, FILLET, CHAMFER ve REVERSE genişlikleri korur; kesilen parçada genişlik orantılı bölünür. Birleşen polyline'ların hepsi aynı sabit genişlikteyse çizgi ve yaylar da o genişliği alır, değilse 0 kalır. Sabit ve değişen genişlik DXF'e yazılır.
- **Kot (Z).** POINT, LINE, 3DPOLY, CIRCLE, ARC, ELLIPSE, SPLINE, XLINE, RAY, TEXT, MTEXT, INSERT, SOLID ve 3DFACE yazılan ya da yakalanan Z'yi saklar. PLINE, RECTANG, POLYGON, DONUT ve REVCLOUD düzlemseldir: ilk noktanın Z'si nesnenin kotu olur. `ELEVATION` yalnız Z verilmeyen noktaya uygulanır, yazılan Z'ye eklenmez. XLINE ve RAY yönü yatay kalır. INSERT'te ve betikte açıkça yazılan 0, verilmemiş sayılır ve `ELEVATION` değerini alır.
- **RECTANG.** Area'da uzunluk ya da genişlik girilince dikdörtgen hemen çizilir: ilk köşeden +X/+Y yönünde, döndürme açısı varsa döndürülmüş eksenlerde. Köşe noktasını yalnız Dimensions sorar.
- **ELLIPSE.** [Isocircle] (İzodaire) yalnız izometrik kipte (`ISODRAFT`) sorulur, bkz. [polar-otrack.md](polar-otrack.md). Yazılan yay açıları ilk gösterilen eksen ucundan ölçülür. Bu başlangıç yönü AutoCAD'le karşılaştırılmadı; nokta gösterilirse fark olmaz.
- **SPLINE.** Teğet verilmeyen uçlar doğal uçtur (ikinci türev sıfır). AutoCAD uçta çok az farklı bir eğri çizebilir. toLerance, eğriyi tolerans içinde tutarak gereksiz ara noktaları atar.
- **TRIM, EXTEND.** PROJMODE saklanır ama 2B çizimde etkisizdir. İki kipte de öteki kipin seçenekleri istemde görünmese de yazılabilir (Hızlı'da `F` Çit ve `E` kenar uzantısı).
- **FILLET, CHAMFER, LENGTHEN, JOIN, BLEND, EXPLODE.** Kurallar ve sınırlamalar: [duzenleme-secenekleri.md](duzenleme-secenekleri.md).
- **MIRROR.** MIRRTEXT 0 (varsayılan: yazı okunur kalır) ve 1 (yazı da aynalanır) desteklenir: [text-editor.md](text-editor.md) ("Ters ve baş aşağı TEXT").

- **ARRAY.** Yol ve polar diziler ayrı nesnelerdir; ilişkili dizi yalnız dikdörtgendir. Levels, Z direction, Axis of rotation ve Expression yok. ARRAYPATH yolun tıklanan uca yakın ucundan başlar. Eski diyalog ARRAYRECTDLG komutunda ve **Değiştir → Dizi** menüsündedir.
- **DIVIDE, MEASURE.** Noktalar yay, elips ve spline'ın tam üstündedir; aralık gerçek eğri uzunluğudur. MEASURE açık nesnede seçime yakın uçtan başlar.
- **Kilitli katman.** Nesneyi yalnız okuyan tekil seçimler (DIVIDE, MEASURE, CIRCLE teğeti, AREA, MEASUREGEOM, LENGTHEN ölçümü, MATCHPROP kaynağı, dizi yolu) kilitli katmanda da çalışır; seçim kümeleri kilitli nesneyi almaz.
- **JOIN.** Birlikte seçilen nesnelerde seçim sırası önemsizdir: önce uç uca zincirler, sonra kalan eşdoğrusal çizgiler ve aynı çemberdeki yaylar kendi içinde birleşir (değen yaylar tam kapladıkları yay olur; aradaki boşluk ilk yaydan saat yönünün tersine dolar) (tek geri alma adımı). Spline, elips yayı ve 3B polyline içeren zincirler önce birleşir.
- **PEDIT.** 3B polyline ve ağ düzenlenmez. Fit ve Spline'ın özgün köşeleri DXF'e yazılmaz; DXF'e eğrinin kendisi gider ve Decurve o dosyada geri dönemez.
- **ALIGN.** Üçüncü nokta çifti yalnız 3B'de anlamlıdır; istem sorulur, nokta kabul edilmez.
- **Seçim istemi.** Select objects isteminin seçenekleri (W, C, F, WP, CP, ALL, P, L, R, A, U) için bkz. [secim.md](secim.md).
- **Eylem kaydedici.** ESNET ve PEDIT önceden seçili nesnelerle başlatılırsa makro seçimi kaydetmez. Kayıtta önce komutu yazıp sonra seçin.

## Eski VoltCAD yazımları

Tek satırlık kısayollar sürer: DAİRE'de `D20`, YUVARLA'da `R5`, PAH'ta `U5/3` ya da `D5/3`, UZUNLUK DEĞİŞTİR'de `DE5`, `P150`, `T2500`. Değişenler:

| Komut | Önce | Şimdi |
|---|---|---|
| ELLIPSE | ilk nokta merkezdi | ilk nokta eksen ucudur; merkez için `C` ya da `M` |
| POLYGON | varsayılan 6 kenar | varsayılan 4; yazılan yarıçapta alt kenar yataydır |
| PEDIT | `T` ters çevir, `G5` genişlik | `R` ters çevir, `W` ya da `GE` sonra değer |
| RECTANG | Alan'dan sonra köşe noktası sorulurdu | dikdörtgen hemen çizilir |
| STRETCH | pencereden sonra Enter gerekmezdi | seçim Enter ile biter; birden çok pencere verilebilir |
| ARRAYPATH | `A5`, `M10`, `E`, `R` | `I` (öğeler), `M` (yöntem), `R` satırlar |
| TRIM, EXTEND | `E` kenar kipini değiştirirdi | `E` sonra `E` (Uzat) ya da `N` (uzatma) |

## Geliştirici için

- `polyPath` (`src/commands/polypath.js`) PLINE, AREA ve DIST'in ortak doğru/yay istem motorudur. Önizleme ile nokta kabulü aynı işlevi kullanır.
- `askObjects` (`src/commands/util.js`) araç içindeki "Nesneleri seçin" istemidir (BİRLEŞTİR, PEDIT): Ü3.2 seçim motorunu kullanır, W/C/F/P/L… seçenekleri çalışır; bkz. [secim](secim.md).
- `inputKind: 'pick'` nesne seçme istemidir. Nokta kabul eder ama DYN X/Y alanlarını göstermez.
- Yeni bir seçenek `KW` tablosuna ve `KW_SETS` kümesine eklenir. Test, AutoCAD harfinin iki arayüz dilinde de doğru seçeneği seçtiğini denetler.
- PEDIT Fit ve Spline, POLYLINE2D köşe bayraklarını kullanır (1 uydurma, 8 spline, 16 kontrol çerçevesi). Çerçeve köşeleri nesneyle birlikte taşınır; çizim ve hesaplar onları atlar.
