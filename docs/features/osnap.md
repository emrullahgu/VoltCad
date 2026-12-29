# Nesne yakalama (OSNAP) türleri

**Dosyalar:** `src/snaps.js` (saf geometri: dik, teğet, en yakın, görünür kesişim, uzantı, paralel, ortak teğet, ertelenmiş çözüm, işaret çizimi), `src/ext/osnap.js` (arayüz ve kayıtlar), `tests/snaps.test.js`, `tests/osnap-u17.test.js` (Ü1.7). <!-- geliştirici -->Çekirdekte küçük kancalar: `editor.js` (`snapFilter`, `snapExtra`, `snapOverride`, `drawSnapGlyph`, `inputHook`), `lisp.js` (`OSMODE` sistem değişkeni gerçek maskeyi okur/yazar), `cmdengine.js` (betikte `OSNAP END,MID,PER`).<!-- /geliştirici -->

## Ne yapar
Önceden yalnız uç, orta, merkez, çeyrek, kesişim, ekleme ve düğüm yakalaması vardı. Şimdi AutoCAD'deki eksik türler de var:

| Tür | Kısaltma | Türkçe sözcük | İşaret | Davranış |
|---|---|---|---|---|
| Dik | `PER` | `DIK` | ⊥ köşe | Son noktadan doğruya/yaya/daireye/elipse dik ayak. Doğruda ayak uzantıda da olabilir. |
| Teğet | `TAN` | `TEGET` | çember + üst çizgi | Son noktadan daire/yay/elipse teğet temas noktası (imlece yakın olan). |
| En yakın | `NEA` | `YAKIN` | kum saati | İmlecin altındaki nesnede en yakın nokta. En düşük önceliklidir. |
| Görünür kesişim | `APP`, `APPINT` | `GKES` | kare içinde X | Doğrular sonsuz, yaylar tam daire sayılarak kesişim (uzatılmış kesişim). |
| Uzantı | `EXT` | `UZANTI` | artı + halka | Uç noktada kısa süre (≈0,3 sn) bekleyin, sonra uzantı doğrultusunda ilerleyin. İki edinilmiş uzantının kesişimi de yakalanır. |
| Paralel | `PAR` | `PARALEL` | // | Bir doğrunun üzerinde kısa süre bekleyin, son noktadan ona paralel ilerleyin. |
| İki nokta ortası | `M2P`, `MTP` | `IKIORTA` | — | Tek seferlik: iki nokta sorar, ortasını verir. |
| Bazdan | `FROM` | `BAZDAN` | — | Tek seferlik: baz noktası sorar, sonra `@dx,dy` / `@L<açı` ötelemesiyle noktayı verir. |

Var olan türler de AutoCAD benzeri işaret ve küçük bir ipucu etiketiyle (sol altta) gösterilir. Durum çubuğu yeni türlerin adını da yazar.

- `CIRCLE 3P` ve `2P` istemlerinde `TAN` ertelenir: üç (ya da iki) nesneye teğet daire çizilir; bkz. [koordinat-girisi](koordinat-girisi.md).
- Nesne seçme istemlerinde sürekli yakalama tıklanan yeri kaydırmaz.

### AutoCAD eşliği
- **Blok içi geometri kesin:** INSERT içindeki doğru, yay, daire, elips ve polyline dünya koordinatına kesin olarak dönüştürülür (ölçek, dönme, taban noktası, dizi, iç içe blok, OCS aynası, görünürlük durumu). Eşit olmayan ölçekte daire elips olur. Böylece elektrik sembollerinde (bloklar) **CEN, QUA, TAN, PER, NEA, INT** kesin çalışır. Spline, ölçü gibi türler çizim parçalarıyla yaklaşıktır; tarama ve yazı yakalama geometrisi vermez (AutoCAD `OSNAPHATCH = 0`).
- **CEN imleç eğrinin üzerindeyken:** AutoCAD'deki gibi dairenin/yayın/elipsin üzerinden geçince merkez önerilir; açıklıkta uç, kesişim, çeyrek gibi gerçek bir nokta varsa her zaman o seçilir, merkez yalnız başka nokta yokken görünür (Tab ile yine seçilebilir).
- **Kesin INT:** doğru–doğru, doğru–yay/daire (ikinci derece), daire–daire, doğru–elips (afin indirgeme) kesin; elips–daire ve elips–elips sayısal (720 aralık + ikiye bölme). Spline kesişimleri çizim parçalarından yaklaşıktır. Görünür kesişim (APP) artık elipsi de kapsar.
- **INS / NOD / GCEN:** INS blok, yazı, çok satırlı yazı, öznitelik ve öznitelik tanımının ekleme noktası. NOD nokta nesnesi (blok içindekiler dahil; nokta artık END vermez), ölçü tanım noktaları ve ölçü yazı orijini. **GCEN** (geometrik merkez, OSMODE 1024): kapalı polyline/spline'ın ağırlık merkezi; kenarın üzerinden geçince de önerilir.
- **Tab döngüsü:** imleç altında birden çok aday varsa **Tab** sıradakine, **Shift+Tab** öncekine geçer. İpucu "(2/5)" gibi sırayı gösterir. Seçilen aday fare açıklık içinde oynadıkça korunur; imleç açıklıktan uzaklaşınca döngü sıfırlanır.
- **TT (geçici iz noktası):** nokta isteminde `TT` yazın (ya da menüden seçin), bir nokta belirtin. O nokta OTRACK kapalı olsa da yatay/düşey hiza verir. Yalnız sonraki nokta için geçerlidir: nokta verilince silinir.
- **Nokta süzgeçleri:** `.X`, `.Y`, `.Z`, `.XY`, `.XZ`, `.YZ`. Örnek: `.X` → bir nokta (X alınır) → "(YZ gerekli)" → ikinci nokta (Y alınır). `.XY` sonrasında AutoCAD gibi "(Z gerekli)" sorulur; 2B çizimde verilen Z yok sayılır. İstemde başka bir süzgeç yazılabilir; süzgeçle birlikte `END` gibi tek seferlik yakalama da çalışır.
- **Shift+sağ tık menüsü** AutoCAD sırasıyla: Geçici iz noktası, Bazdan, İki nokta ortası, nokta süzgeçleri satırı, uç … GCEN … en yakın, Yok, ayarlar.
- **DSETTINGS penceresi** sekmeli: Yakalama ve Izgara, Kutupsal İzleme (artım açısı), Nesne Yakalama (F3, F11, AutoCAD'in iki sütunlu tür düzeni ve işaretleri), Dinamik Giriş, **AutoSnap** (işaret, mıknatıs, ipucu, açıklık kutusu, işaret rengi ve boyutu, açıklık boyutu). `DSETTINGS`/`DS`/`SE` son kullanılan sekmeyle, `OSNAP`/`OS`/`DDOSNAP` Nesne Yakalama sekmesiyle açılır. Yakalama ve Izgara ile Kutupsal İzleme sekmelerinin ayrıntıları (Ü1.8): [polar-otrack](polar-otrack.md).
- **Sistem değişkenleri:** `APERTURE` (1–50 piksel, varsayılan 10; yakalama toleransı), `APBOX` (0/1), `AUTOSNAP` 1 işaret, 2 ipucu, 4 mıknatıs bitleri artık gerçekten çalışır (8 polar, 16 OTRACK eskisi gibi). Mıknatıs kapalıyken imleç yerinde kalır, tıklama yine yakalanan noktayı verir.

### Sürekli yakalama ve ayarlar
- **F3** ve durum çubuğundaki **OSNAP** düğmesi eskisi gibi yakalamayı açıp kapatır.
- **OSNAP** düğmesine sağ tık yakalama türlerinin listesini açar (işaretliler açık; tıklamak türü açar/kapatır, listenin sonunda **Nesne yakalama ayarları…**; <!-- geliştirici -->Ü1.9, <!-- /geliştirici -->bkz. [context-menus](context-menus.md)). `OSNAP` / `OS` / `DSETTINGS` / `DS` / `SE` / `DDOSNAP` / `NESNEYAKALAMA` / `YAKALAMA` komutu veya **Araçlar → Nesne yakalama ayarları** pencereyi açar. Pencerede her tür için onay kutusu (işaretiyle birlikte), "Tümünü seç / Tümünü temizle / Varsayılan" düğmeleri ve OSNAP aç/kapa kutusu vardır.
- `-OSNAP` (`-OS`, `-YAKALAMA`): komut satırından tür listesi, örneğin `END,MID,INT,PER` ya da `NONE` (kapatır).
- Varsayılan sürekli türler AutoCAD ile aynıdır: uç, merkez, kesişim, uzantı (OSMODE 4133). Seçim tarayıcıda (`voltcad.osnap`) saklanır; kayıtlı seçimi olan kullanıcının seçimi korunur.
- LISP `(getvar "OSMODE")` gerçek maskeyi döndürür, F3 kapalıyken 16384 biti eklenir; `(setvar "OSMODE" n)` maskeyi ve aç/kapa durumunu ayarlar. Betikte `OSNAP END,MID,PER` sürekli türleri ayarlar.

### Tek seferlik geçersiz kılma
Bir komut nokta isterken:
- komut satırına `PER`, `TAN`, `NEA`, `APP`, `EXT`, `PAR`, `END`, `MID`, `CEN`, `NOD`, `QUA`, `INT`, `INS`, `M2P`/`MTP`, `FROM` ya da `NON`/`NONE` yazın (başa `_` konabilir; Türkçe sözcükler de geçer), veya
- **Shift + sağ tık** (ya da **Ctrl + sağ tık**) ile açılan yakalama menüsünden seçin.

Geçersiz kılma yalnız bir sonraki nokta için geçerlidir ve F3 kapalıyken de çalışır. Seçilen türde nokta bulunamazsa nokta reddedilir ("… noktası bulunamadı") ve geçersiz kılma düşer. Yazılan koordinatlar her zaman olduğu gibi kabul edilir. `NONE` bir sonraki noktada yakalamayı kapatır.

### Ertelenmiş dik / teğet (AutoCAD "deferred")
Henüz son nokta yokken (`ÇİZGİ`'nin ilk noktası gibi) `TAN` veya `PER` ile bir nesne seçilirse nokta ertelenir: ikinci nokta belirlenince ilk nokta yeniden hesaplanır ve önizleme canlı güncellenir. İkinci noktadan teğet ya da dik çizilemiyorsa (ör. nokta dairenin içinde) nokta kabul edilmez, istem sürer.
- `TAN` + `TAN`: iki daire/yay arasındaki ortak teğet (dış veya iç; seçtiğiniz taraflara en yakın olan).
- `TAN` + `PER`: daireye teğet, doğruya dik çizgi. `PER` + `TAN`: doğruya dik, daireye teğet.
- `TAN`/`PER` + herhangi bir nokta: o noktadan teğet / dik.

<!-- geliştirici -->Tutamaç kipleri (ESNET → TAŞI → …) Ü3.3 ile ayrı modüle taşındı: [tutamac.md](tutamac.md).<!-- /geliştirici -->

## Algoritmalar ve bağıntılar
- **Dik ayak (doğru):** `F = A + ((Q−A)·d)·d`, `d = (B−A)/|B−A|`. **Daire/yay:** `F = C ± r·(Q−C)/|Q−C|` (yayda kapsam içindekiler).
- **Elipse dik / en yakın:** `P(t) = C + m·cos t + n·sin t`, `n = (−mᵧ, mₓ)·oran`; `f(t) = (P(t)−Q)·P'(t) = 0` kökleri 144 aralıkta işaret değişimi + ikiye bölme (60 adım) ile bulunur.
- **Teğet (daire):** `t = φ ± arccos(r/|Q−C|)`, `φ = atan2(Q−C)`; Q daire içindeyse teğet yoktur.
- **Teğet (elips):** `Q−C = u·m + v·n` ile birim çembere afin indirgeme (teğetlik afin dönüşümde korunur): `t = atan2(v,u) ± arccos(1/√(u²+v²))`.
- **Ortak teğet:** `n·(C₂−C₁) = r₁ − s·r₂` (`s = +1` dış, `−1` iç), `c = (r₁ − s·r₂)/d`, `n = (vₓc − k·h·vᵧ, vᵧc + k·h·vₓ)`, `h = √(1−c²)`, `k = ±1`; temas noktaları `C₁ + r₁n`, `C₂ + s·r₂n`. <!-- geliştirici -->Yöntem QCAD `scripts/ShapeAlgorithms.js` `getTangents` (GPL-3.0-or-later) yaklaşımı izlenerek JavaScript'te baştan yazıldı; kod kopyalanmadı.<!-- /geliştirici -->
- **Görünür kesişim:** doğru–doğru (sonsuz), doğru–çember (ikinci derece denklem), çember–çember (`a = (r₁²−r₂²+d²)/2d`). İmlece tolerans içindeki kesişimler; `APP` geçersiz kılmasında ayrıca önce üzerinden geçilen nesneyle uzak kesişim (AutoCAD "uzatılmış görünür kesişim").
- **Uzantı:** doğru ucunda dış yönlü ışın `p + s·d` (`s > 0`), yayda yayın devamı olan çember parçası. İki doğrusal uzantının kesişimi `s = ((P₂−P₁)×d₂)/(d₁×d₂)`.
- **Öncelik:** imlece 0,6·tolerans içindeki nokta yakalamaları (uç, orta, kesişim…) dik/teğetten önce gelir; dik/teğet en yakından (0,92·tol), uzantıdan (0,8·tol) ve paralelden (0,85·tol) önce gelir. Eğri üzerinden önerilen merkez ve GCEN, merkez açıklıktaysa `|C−Q|`, değilse `tol·(1−10⁻⁶)` skorunu alır (açıklıktaki her gerçek nokta adayının gerisinde). Blok içi geometride kapalı/dondurulmuş katmandaki nesneler yakalanmaz ('0' katmanındakiler INSERT katmanını devralır); 5000 şekli aşan bloklarda yakalama blokların tessellate edilmiş ilkellerine döner. Tolerans `APERTURE` piksel (varsayılan 10).
- **Afin dönüşümde konik (Ü1.7):** `P(t) = C + U cos t + V sin t` için asal eksen `t₀ = ½·atan2(2U·V, |U|²−|V|²)`, `M' = U cos t₀ + V sin t₀`, `N' = −U sin t₀ + V cos t₀`, oran `|N'|/|M'|`. `U×V < 0` (aynalı) ise parametre `σ = t₀ − t` olur; oran 1 ise yay/daire.
- **Doğru–elips:** `w = P − C → (w·m/|m|², w·n/|n|²)` ile elips birim çembere, doğru doğruya gider; doğru–çember kökleri geri dönüştürülür.
- **Elips–daire/elips:** `g₂(P₁(t)) = 0`, `g` örtük işlev (daire `(|p−c|²−r²)/r²`, elips `|yerel|²−1`).
- **Geometrik merkez:** çokgen ağırlık merkezi `C = Σ(pᵢ+pᵢ₊₁)(pᵢ×pᵢ₊₁) / (3·Σ pᵢ×pᵢ₊₁)` (yaylı parçalar tessellate edilmiş ilkelden).

## Ek yakalama kuralları
- **Uç nokta:** tam daire ve tam elips END vermez (AutoCAD). **Orta nokta:** yayda açıdan kesin; elips yayında yay uzunluğunun yarısı.
- **Büyük koordinat:** kesişim, teğet ve "eğri üzerinde mi" denetimlerinin payı koordinat büyüklüğüyle ölçeklenir (≈ 1,8·10⁻¹⁵·|koordinat|); UTM koordinatlarında T kesişimleri ve teğetler kaçmaz. Doğru–daire: ayak noktası `± √((r−h)(r+h))`.
- **Çeyrek:** dairede etkin UCS'nin eksenlerine göre; döndürülmüş bloktaki dairede blokla döner.
- **Pafta (kâğıt alanı):** görünüm penceresinden görünen model geometrisine tüm türler yakalanır; pencerede dondurulmuş katman ve pencere dışı hariç (nesneye değince önerilen uzak uç, orta, çeyrek ve merkez de pencerenin içinde olmalıdır). Pencere çerçevesinin köşeleri ve kenarları da yakalanır (`src/vpsnap.js`).
- **İç içe girdi:** FROM, M2P, TT ve nokta süzgeçleri birbirinin içinde kullanılabilir (FROM ↵ M2P ↵ …). Süzgeçler etkin UCS koordinatını alır.
- **UCS** her alana özgüdür: modelin ve her paftanın kendi UCS'si vardır; dosyaya model UCS'si yazılır (pafta UCS'si oturumluktur).
- **LISP** `(osnap nokta "_end,_mid")` gerçek yakalama yapar; nokta yoksa `nil`. `ENTSEL` seçim kutusuyla sorar, nokta tıklanan yerdir.
- **Nesneye değmek yeter:** imleç nesnenin üzerindeyse noktası açıklık dışında olsa da en yakın END/MID/QUA (ve üzerindeki yazı/bloğun INS'i, eğrinin CEN'i) önerilir. Açıklıktaki her aday önce gelir; Ortho, polar, iz yolu ve ızgara da bu uzak öneriye üstündür (CEN/GCEN dışında). Uzak öneri OTRACK noktası olarak edinilmez. Skor `tol·(1 − 10⁻⁶/(1 + uzaklık/tol))` (`src/pathsnap.js`, `snaps.farD`).
- **Nesne seçme istemi** (OFSET, KIRP, YUVARLA, ÖLÇ Alan › Nesne…): yakalama, Ortho, polar ve ızgara çalışmaz, imleç seçim kutusudur, altındaki nesne vurgulanır. Araç `inputKind: 'pick'` ya da `picking` ile bildirir; bildirmeyen araçta `hitTest` yakalanan noktayı değil tıklanan yeri kullanır. Tek seferlik geçersiz kılma yazılırsa yakalama yine çalışır.
- **İç nokta tıklatan araçlar** (TARAMA, SINIR, ALAN iç nokta, AYDINLATMA, ODA, EXBOLGE) ile kısıt, açısal/yay/yarıçap ölçüsü ve UCS Nesne'nin nesne seçimi de yakalamasızdır: duvara yakın tıklama köşeye çekilmez, kısıtta tıklanan kenar ya da gövde seçilir.
- **Yol ∩ nesne:** INT açıkken polar/iz yolunun ve uzantının (EXT) ya da paralelin (PAR) nesneyi kestiği nokta tam bulunur ("Polar: 50 < 0°, Kesişim"). Uzantı ayrıca polar, Ortho ve iz yollarıyla kesişir.
- **INS:** ortalanmış/sağa yaslı yazıda hizalama noktası, −Z yönlü (aynalı) blok ve yazıda gerçek yeri, blok içindeki yazı ve bloklarda da.

## Sınırlamalar
- Teğet ve tam dik hesabı LINE, XLINE, RAY, CIRCLE, ARC, ELLIPSE ve bulge'lı 2B polyline için kesindir; <!-- geliştirici -->Ü1.7'den beri <!-- /geliştirici -->blok içinde de. Spline, ölçü vb. için çizim parçaları (tessellate edilmiş doğrular) kullanılır: bunlarda NEA/PER/APP/INT yaklaşık çalışır, TAN çalışmaz. XCLIP'li bloklarda kırpılmış çizim parçaları kullanılır (yaklaşık). Blok içinde kapalı/dondurulmuş katmandaki geometri yakalanmaz (r6).
- Yapı çizgisi (XLINE) ve ışın (RAY) ekranda, PDF ve SVG çıktısında görünür alana kırpılarak çizilir; tıklama, kesişen pencere, çit ve kesişen çokgenle seçilir (soldan sağa pencere sonsuz çizgiyi kapsayamaz). XLINE kök noktası MID, RAY başlangıcı END verir (r6). KIRP'ta kesici kenar, UZAT'ta sınır olurlar ([xline-ray](xline-ray.md)).
- Elips–daire ve elips–elips kesişimi sayısaldır. Uzantı elips ve spline için yoktur. Spline orta noktası çizim parçalarından yaklaşıktır.
- Pencereden yakalamada pencerenin ölçeği ve dönüşü hesaba katılır; 3B bakış yönü katılmaz (böyle pencereler plan olarak çizilir). `DIMASSOC` 2 iken bütün noktaları aynı penceredeki model geometrisinde olan doğrusal, hizalı ve açısal ölçü model uzunluğunu gösterir. Öteki ölçüler kâğıt birimindedir; bunlar için DIMLFAC kullanın ya da `MSPACE` ile pencerenin içinde ölçülendirin ([pafta](pafta.md)).
- GCEN biti 1024 AutoCAD 2016+ OSMODE tanımına göredir; eski AutoCAD'lerde bu bit "hızlı" bayrağıydı.
- PolarSnap, F9 yakalama ve iz yolunda mesafe girişi: [polar-otrack](polar-otrack.md). 3B (Z) görünür kesişim yoktur — tüm hesaplar XY düzlemindedir.
- Ertelenmiş dik/teğet yalnız tek seferlik geçersiz kılmayla başlar (sürekli modda son nokta yoksa PER/TAN önerilmez). Çözüm, noktayı aracın sakladığı diziyi yerinde güncelleyerek uygular; noktayı kopyalayan araçlarda ilk nokta seçilen yerde kalır. PER + PER çifti desteklenmez.
- Yakalanan noktanın kotu (Z) çizim araçlarına ve INSERT'e geçer; eğimli çizgide ara nokta için kot hesaplanır. MOVE, COPY ve ölçü komutları yakalanan kotu almaz: yer değiştirme yatay kalır, düşey pay için `@dx,dy,dz` yazın. M2P (iki kotun ortası), FROM (bazın kotu) ve `.Z` süzgeci de kotu taşır.
- Alınan kot geçerli yükseklikten farklıysa komut satırında bir kez yazılır. Düz planda kotlu bir nesneye yakalanırken Z almamak için `OSNAPZ` değişkenini 1 yapın: çizilen nokta geçerli yükseklikte (`ELEVATION`) kalır. Başlangıç değeri 0’dır. Aynı noktada birkaç nesne bitiyorsa geçerli yükseklikteki yeğlenir.
- DIST, MEASUREGEOM ve LIST plan uzunluğunu verir; uçların kotu farklıysa ΔZ ve eğik uzunluk da yazılır. Metraj çizgiyi eğik uzunluğuyla sayar.
- Uzantı/paralel edinimi imleç uç noktada / doğru üzerinde ≈0,3 sn bekleyince olur; aynı uca yeniden beklemek edinimi kaldırır. Edinimler araç bitince silinir.
- Ayarlar penceresindeki tür yerleşimi AutoCAD'in iki sütununu izler; OSMODE bit değerleri aynıdır (END 1, MID 2, CEN 4, NOD 8, QUA 16, INT 32, INS 64, PER 128, TAN 256, NEA 512, GCEN 1024, APP 2048, EXT 4096, PAR 8192, kapalı 16384). İşaret rengi ve boyutu AutoCAD'deki gibi sistem değişkeni değildir; tarayıcıda (`voltcad.osnap`) saklanır.
