# BÖLGE (REGION), 2B boolean ve kütle özellikleri (MASSPROP)

Kapalı yaylı sınırlardan (bulge'lı polyline halkaları) oluşan, delik ve ada taşıyabilen **bölge** nesnesi.
Bölgeler AutoCAD'deki gibi birleştirilir, birbirinden çıkarılır, kesiştirilir; alan, çevre, ağırlık merkezi ve
atalet momentleri **yaylar dahil tam formülle** hesaplanır. Bölgeler taramasız (hatch'siz) alan hesabının temelidir:
oda/pano/kablo kanalı kesiti gibi alanlar bir kez bölge yapılıp delikleriyle birlikte ölçülür.

Kod: `src/region.js` (saf geometri, DOM yok), `src/ext/region.js` (komutlar, çizim, DXF), testler
`tests/region.test.js`.

## Komutlar

| Komut (AutoCAD) | Kısaltma | Türkçe | Ne yapar |
|---|---|---|---|
| `REGION` | `REG` | `BOLGE` / `BÖLGE` | Seçili kapalı nesnelerden bölge oluşturur. |
| `UNION` | `UNI` | `BIRLESIM` / `BİRLEŞİM` | Seçili bölgeleri birleştirir. |
| `SUBTRACT` | `SU` | `FARK` / `CIKAR` / `ÇIKAR` | Önce çıkarılacağı bölgeler (seçim), Enter; sonra çıkarılacak bölgeler, Enter. Hemen önceki bölge komutunun seçili kalan sonuçları ön seçim sayılmaz: çıkarılacağı bölgeler yeniden sorulur. |
| `INTERSECT` | `IN` | `KESISIM` / `KESİŞİM` | Seçili bölgelerin ortak alanı. |
| `MASSPROP` | – | `KUTLEOZ` / `KÜTLEÖZ` | Kütle (alan) özellikleri penceresi; `Dosyaya yaz (.mpr)` ve `Kopyala` düğmeleri. |
| `EXPLODE` | `X` | `PARCALA` | Bölge → her halkası için bir kapalı LWPOLYLINE (yaylar korunur). |

Komutlar seçim ister; seçim yoksa önce nesne seçimi istenir (Enter ile devam). Menüdeki yerleri: REGION `Çiz`; UNION, SUBTRACT ve INTERSECT `Değiştir → Bölge (REGION) işlemleri`; EXPLODE `Değiştir` ("Parçala"); MASSPROP `Araçlar → Ölç ve sorgula`.

### REGION
- Kaynak türleri: kapalı `LWPOLYLINE`/`POLYLINE` (2B), `CIRCLE`, tam `ELLIPSE`, kapalı `SPLINE`; ayrıca **uç uca
  bağlanan** `LINE`, `ARC`, açık polyline, elips yayı ve açık spline'lar zincirlenip halka olur (uç eşleme toleransı
  çizim boyutu × 10⁻⁶; ters yönlü parçalar çevrilir). Zincirleme **seçim sırasından bağımsızdır**: uç noktalar
  düğüm, nesneler kenar olan bir çizgede önce ucu boşta kalan kenarlar (sarkan çizgi, köşeye değen duvar çizgisi)
  yinelemeli budanır, sonra kalan çizge kenar-ayrık döngülere ayrıştırılır (yol üzerinde bir düğüme geri
  dönülünce o döngü ayrılır; çıkmaza giren kenar kullanılmaz). Döngüye girmeyen nesneler seçimde kalır.
- <!-- geliştirici -->Sıfır alan ve köşe temizleme sınamaları halkanın **kendi boyutuna** göredir (büyük nesnelerle birlikte seçilen
  küçük daire de bölge olur).<!-- /geliştirici --> Kendini kesme denetiminde komşu parçaların ortak köşesi uzaklıkla tanınır.
- **Her halka ayrı bir bölgedir** (AutoCAD gibi): iç içe iki daireden iki bölge çıkar; delik için `SUBTRACT` kullanılır.
- Kendini kesen ya da alanı sıfır olan halkalar reddedilir ve iletide sayılır. Bölgeye çevrilemeyen nesneler
  seçimde olduğu gibi kalır.
- Bölge, kaynağın katmanını, rengini, çizgi tipini ve kalınlığını alır. Halkalar CCW (iç bölge solda) saklanır.
- İleti AutoCAD ile aynı biçimdedir: `2 döngü çıkarıldı. 2 bölge oluşturuldu.`
- `DELOBJ` (AutoCAD sistem değişkeni, varsayılan 3): `0` kaynak nesneleri korur, `1…3` siler.
- `VCREGIONTOL` (VoltCAD): elips ve spline sınırlarının yaklaşım toleransı (çizim birimi). `0` = otomatik
  (çizim boyutu × 10⁻⁴). Elips/spline sınırı yay parçalarına bölünür; çeyrek noktaların yaya uzaklığı
  toleransın yüzde birinin altında kalana kadar ikiye ayrılır. İleti yaklaşım yapıldığını söyler.

### UNION / SUBTRACT / INTERSECT
- Yalnız bölgeler işlenir; seçimdeki diğer nesneler atlanır. `UNION`/`INTERSECT` en az iki bölge ister.
- Sonuç **ilk seçilen bölgeye** yazılır (kimliği ve kalıcı UID'si korunur, `checkout`/`.vcad` ilişkileri bozulmaz);
  diğer işlenen bölgeler silinir. Tüm işlem **tek geri alma adımıdır**.
- `SUBTRACT`: ilk küme önce birleştirilir, sonra ikinci kümedeki her bölge çıkarılır (AutoCAD davranışı). İkinci
  kümede ilk kümedeki bir bölge seçilirse yok sayılır.
- Sonuç boşsa (ör. ortak alanı olmayan bölgelerin kesişimi) AutoCAD'deki gibi bölgeler silinir ve bildirilir.
- Her adımın alanı tamamlayıcı işlemle denetlenir: |A∪B| + |A∩B| = |A| + |B| ve |A−B| + |A∩B| = |A|. Tutmazsa (ör.
  köşeleri bölge boyutuna göre kaba yuvarlanmış küçük bölgeler) sonuç kullanılmaz, bölgeler silinmez ve "Bölge işlemi
  doğrulanamadı" iletisi çıkar.
- Ayrık parçalar tek bölgede kalır (AutoCAD'de de birleşim tek bölgedir); delikler ve deliklerin içindeki adalar
  desteklenir. Yalnız bir noktada değen parçalar ayrı halka olur.
- `src/region.js` ayrıca simetrik farkı (XOR = (A − B) ∪ (B − A)) sağlar; AutoCAD'de karşılığı olmadığından komut yok.

### MASSPROP
Çıktı (AutoCAD "REGIONS" raporunun Türkçe karşılığı; değerler çizim biriminde, WCS'ye göre):

| Alan | Tanım |
|---|---|
| Alan | A = ∬ dA (deliklerin alanı düşülür) |
| Çevre | tüm halkaların uzunluğu (yay: r·\|θ\|) |
| Sınır kutusu | yay uç noktaları ve eksen kesişimleriyle tam |
| Ağırlık merkezi | x̄ = ∬x dA / A, ȳ = ∬y dA / A |
| Atalet momentleri (orijine göre) | X: Iₓ = ∬y² dA, Y: I_y = ∬x² dA (AutoCAD gibi WCS orijinine göre) |
| Çarpım ataleti | XY: Iₓᵧ = ∬xy dA |
| Eylemsizlik yarıçapları | kₓ = √(Iₓ/A), k_y = √(I_y/A) |
| Asal momentler ve yönleri | ağırlık merkezinden: I₁,₂ = (Iₓc + I_yc)/2 ± √(((Iₓc − I_yc)/2)² + Iₓᵧc²); yön θ = ½·atan2(−2Iₓᵧc, Iₓc − I_yc) |

Ağırlık merkezine göre değerler paralel eksen (Steiner) bağıntısıyla: Iₓc = Iₓ − A·ȳ², I_yc = I_y − A·x̄²,
Iₓᵧc = Iₓᵧ − A·x̄·ȳ. Birden çok bölge seçilirse her biri ayrı ve toplam olarak verilir; toplamda integraller
toplanır (AutoCAD de eş düzlemli bölgeleri toplar) — örtüşen bölgeler iki kez sayılır, gerekiyorsa önce `UNION`.

## Formüller

Halka gösterimi `(x, y, b)`; b = tan(θ/4), θ yayın işaretli açıklığı (DXF grup kodu 42, CCW > 0). Kiriş k,
yarıçap r = k / (2·|sin(θ/2)|).

**Alan ve momentler (Green teoremi).** ∬f dA, sınır boyunca çizgi integraline çevrilir; her parça bağımsız katkı verir.
- Doğru parçası P₀→P₁ (c = x₀y₁ − x₁y₀): orijin–P₀–P₁ üçgeninin integralleri
  A = c/2, ∬x = (x₀+x₁)c/6, ∬y = (y₀+y₁)c/6, ∬x² = (x₀²+x₀x₁+x₁²)c/12, ∬y² = (y₀²+y₀y₁+y₁²)c/12,
  ∬xy = (2x₀y₀ + x₀y₁ + x₁y₀ + 2x₁y₁)c/24 (çokgen moment formülleri; bkz. Steger, *On the Calculation of
  Arbitrary Moments of Polygons*, 1996).
- Yay parçası: kirişin katkısı + yay ile kiriş arasındaki **daire kesmesinin** integralleri, bulge işaretiyle (CCW yay
  bölgeye ekler, CW çıkarır). Kesme, yay merkezinde, u ekseni açıortay boyunca olan yerel eksenlerde
  (α = |θ|/2 yarım açı):
  A_s = r²(α − sinα·cosα), ∬u = ⅔·r³·sin³α, ∬v = 0, ∬uv = 0,
  ∬u² = r⁴/8·(2α + sin2α) − ½·r⁴·cos³α·sinα, ∬v² = r⁴/8·(2α − sin2α) − ⅙·r⁴·sin³α·cosα
  (daire dilimi eksi merkez üçgeni; α > π/2'de cosα < 0 olduğundan üçgen kendiliğinden eklenir — yarım daireden
  büyük yaylar da aynı formülle). Genel eksenlere dönme (φ: açıortay açısı) ve ötelemeyle (merkez cₓ, c_y) geçilir:
  ∬x = cₓA_s + cosφ·∬u, ∬x² = cₓ²A_s + 2cₓcosφ·∬u + cos²φ·∬u² + sin²φ·∬v², ∬xy = cₓc_yA_s + (cₓsinφ + c_ycosφ)·∬u
  + sinφcosφ·(∬u² − ∬v²) (y için simetrik).
- Sayısal doğruluk için tüm integraller sınır kutusunun ortasına taşınmış koordinatlarla hesaplanır, sonuç geri
  ötelenir (UTM gibi büyük koordinatlarda sadeleşme hatası olmaz; 4,4·10⁶ koordinatta göreli hata < 10⁻⁸).

**Doğrulama (testler).** Yuvarlatılmış dikdörtgen A = wh − (4 − π)r²; iki eşit dairenin kesişimi (mercek)
A = 2r²·acos(d/2r) − (d/2)·√(4r² − d²); farklı yarıçaplı mercek; yarım daire ȳ = 4r/(3π), Iₓ = πr⁴/8; halka
Ic = π(R⁴ − r⁴)/4; orijin dışındaki daire için paralel eksen; 30° dönmüş dikdörtgenin asal momentleri bh³/12 ve
yönü; rastgele 300 ızgara + 240 zincirleme serbest bölgede |A∪B| + |A∩B| = |A| + |B| ve |A−B| = |A| − |A∩B|.

## Boolean algoritması

CavalierContours'un yaylı polyline birleştirme ("combine") yöntemi — Jedidiah Buck McCready,
https://github.com/jbuckmccready/CavalierContours, **MIT lisansı** (`include/cavc/polylinecombine.hpp`; Rust sürümü
`cavalier_contours`, `pline_boolean.rs`). <!-- geliştirici -->Kod kopyalanmadı; `src/region.js` içinde JavaScript ile yeniden yazıldı ve
tek halkalı polyline'dan **çok halkalı (delikli) bölgelere** genişletildi. Parça geometrisi ve kesişimler Dalga 1'in
`src/offset2d.js` çekirdeğidir (doğru–doğru, doğru–yay, yay–yay; çakışık parçalarda örtüşme uçları).<!-- /geliştirici -->

Toleranslardaki "çizim boyutu" iki işlenenin ortak kutusunun büyük kenarıdır, ama koordinatın yuvarlama payının altına
inmez: en az 4·10⁹·ε·M (M: en büyük mutlak koordinat, ε = 2,2·10⁻¹⁶). Harita koordinatında (≈ 4 300 000 m) bu ~3,8 m'dir;
kesişim payı ~4 nm, düğüm birleştirme payı ~0,4 µm olur ve birbirine değen küçük bölgelerin ortak kenarları eşleşir.

0. **Yalıtık halkalar.** Sınır kutusu (yaylar dahil, çizim boyutu × 10⁻⁶ payla) öteki işlenenin hiçbir parçasının
   kutusuna değmeyen halka hiçbir şeyi kesemez: bütün olarak sarım sayısıyla sınıflanır (aşağıdaki seçim tablosu
   halkaya uygulanır) ve düğüm birleştirmeye girmeden sonuca eklenir. Halkalar kendi boyutlarına göre temizlenir.
   Böylece 10⁶ birimlik bölgedeki 0,002 çaplı delik de korunur. Yalıtık **olmayan** (öteki sınıra çok yakın ya da
   onu kesen) ve boyutu çizim boyutu × 10⁻⁶'dan küçük halkalar düğüm toleransında bozulabilir: `UNION`/`SUBTRACT`/
   `INTERSECT` iletisi bu durumda "Uyarı: n halka … kaybolmuş ya da bozulmuş olabilir" ekler.
1. **Kesişimler.** İki işlenenin tüm parça çiftleri (ızgara dizini ile ön eleme) kesiştirilir; kesişim noktaları
   düğüm olarak kaydedilir (çizim boyutu × 10⁻⁷ içindeki noktalar tek düğüm).
2. **Bölme.** Her parça kesişim parametrelerinden alt parçalara ayrılır; yay alt parçasının bulge'ı b' = tan(θ'/4).
3. **Sınıflama.** Her alt parçanın orta noktası öteki işlenene göre: sınıra uzaklığı ≤ çizim boyutu × 10⁻⁷ ise
   *çakışık* (teğetlerin iç çarpımıyla *aynı yön* / *ters yön*), değilse **sarım sayısı** ile *içte* (≠ 0) ya da
   *dışta*. Yaylı sarım sayısı: kiriş çokgeninin sarımı + noktayı içeren her daire kesmesi için yay yönüne göre ±1.
   Nokta bir yayın kirişi üzerindeyse (kiriş gerçek sınır olmadığından sarım orada süreklidir) nokta tüm parçalar
   için aynı yönde, sınır toleransından küçük bir miktar kaydırılıp yeniden sayılır.
4. **Seçim.** Halkalar iç bölge solda olacak şekilde yönlüdür (dış sınır CCW, delik CW). Tutulan alt parçalar:

   | İşlem | A'nın parçaları | B'nin parçaları | Çakışık (A'dan bir kopya) |
   |---|---|---|---|
   | Birleşim | dışta | dışta | aynı yön |
   | Kesişim | içte | içte | aynı yön |
   | Fark A − B | dışta | içte, **ters çevrilmiş** | ters yön |

5. **Dikiş.** Alt parçalar uç uca bağlanır. Bir düğümde birden çok çıkış varsa gelen yönün tersinden saat yönünde
   ilk çıkış (eşitlikte sağa daha çok kıvrılan yay) seçilir: iç bölge solda kalır ve yalnız bir noktada değen
   halkalar ayrı halka olur. Kapanmayan zincir (sayısal tutarsızlık) atılır.
6. **Sadeleştirme.** Ardışık eş doğrultulu doğrular ve aynı çemberin aynı yönlü yayları (toplam açıklık ≤ 270°)
   birleştirilir; alanı ihmal edilebilir halkalar atılır.

Sonuç halkalarının yönü kendiliğinden doğrudur. Yön bilgisi bozulmuş girdiler (ör. başka CAD'de aynalanmış DXF)
için `normalizeLoops` halkaları iç içelik derinliğine göre yeniden yönlendirir (çift derinlik CCW, tek derinlik CW).
<!-- geliştirici -->Bölgede taşıma/döndürme/ölçekleme/aynalama `_xf` matrisinde birikir (`document.js` mevcut davranışı); halkalar
okunurken matris uygulanır, aynada bulge işareti ve halka yönü düzeltilir.<!-- /geliştirici -->

## Nerede saklanır

Bölge `.vcad` dosyasında olduğu gibi saklanır; DXF R12'de sınır çizgileri olarak yazılır ve 3B görünümde sınır çizgileriyle görünür. Alan
ölçümü ve alan ifadeleri (FIELD) delikler düşülmüş alanı ve toplam çevreyi verir.

<!-- geliştirici -->
| Biçim | Nasıl |
|---|---|
| `.vcad` | Yerel: `{type: 'REGION', loops: [[{x, y, bulge}]], _xf?}` olduğu gibi. |
| DXF 2004 | ACIS (SAT) yazılamadığından her halka bir kapalı `LWPOLYLINE` (90/70/10/20/42) olarak yazılır. Her polyline'a `VOLTCAD` APPID'li XDATA: `1000 "_region"` + `1000 "<anahtar>\|<halka no>\|<halka sayısı>"`; ilk halkada bölgenin kendi XDATA alanları (ör. `_uid`). VoltCAD dosyayı açarken aynı anahtarlı polyline'ları tek `REGION` olarak geri kurar (model, paftalar, blok tanımları); kimlik (UID), katman ve renk korunur. Başka CAD'de `COPY` XDATA'yı da kopyaladığından aynı anahtar birden çok kez görülebilir: dosya sırasıyla her halka, o halka numarasını henüz içermeyen ve halka sayısı aynı olan ilk alt gruba girer; özgün bölge ile kopyaları ayrı bölgeler olur (UID yalnız ilkinde kalır, kopyalar yeni UID alır). Geri kurma tek geçişlidir (O(n)): silinecek halkalar ve yeni bölgeler toplanır, çizim sırası bir kez yeniden kurulur. AutoCAD ve diğer programlar dosyada kapalı polyline'lar görür. |
| DXF R12 | Sınır çizgileri (patlatılmış). |
| 3B görünüm | Sınır halkaları çizgi olarak (ACIS bölgeleri eskisi gibi sayılır). |

`AREA`/`MEASUREGEOM` "Nesne" seçeneği ve alan (FIELD) ifadeleri bölgenin delikler düşülmüş alanını ve toplam
çevresini verir (`src/measuregeom.js` → `regionAreaInfo`).
<!-- /geliştirici -->

## Eklenti noktaları (ext-api, `// ---- d2/hatchless ----`)

- `registerEntityTess(type, (e, api) => void)` — `geometry.js` `tess`: yerleşik çizimi olmayan türün ilkelleri
  (`api.pl`, `api.fill`, `api.m` …). Bölge sınır halkalarını kapalı eğri olarak çizer; seçim (tıklama, pencere,
  kesişen pencere), PDF çıktısı ve sınır kutusu bu ilkellerden gelir.
- `registerExploder(type, (doc, e) => entity[] | null)` — `modify.js` `explodeEntity` (X/EXPLODE, LISP komut motoru).

<!-- geliştirici -->Diğer küçük dokunuşlar: `measuregeom.js` (REGION alanı), `dxfwriter.js` (R12'de bölge sınırı), `view3d.js` (yerel
bölgeyi çizgi olarak göster).<!-- /geliştirici --> Tutamaç: varsayılan taşıma tutamacı (sınır kutusu ortası).

## Sınırlar

- DWG/DXF'ten gelen AutoCAD bölgeleri (ACIS) kenar çizgileriyle görüntülenir ([acis3d.md](acis3d.md)), ama VoltCAD bölgesi olarak düzenlenemez.
  Bunları VoltCAD bölgesine çevirmek için AutoCAD'de `EXPLODE` edip VoltCAD'de `REGION` kullanın.
- AutoCAD, VoltCAD'in yazdığı DXF'te bölgeyi bölge olarak değil kapalı polyline'lar olarak görür; orada düzenlenen
  halkalar VoltCAD'de yine bölge olarak açılır (yön düzeltilir), silinen halkalar bölgeden düşer.
- Elips ve spline sınırları yay parçalarıyla yaklaşıktır (`VCREGIONTOL`; varsayılanda alan hatası ≤ 10⁻⁶ bağıl). Doğru ve yaylardan oluşan bölgeler tamdır.
- Bölge köşeleri tutamaçla düzenlenemez (AutoCAD'de de bölge köşesi uzatılamaz); taşıma tutamacı vardır.
  `STRETCH`, `TRIM`, `OFFSET` bölgeye uygulanmaz.
- MASSPROP UCS'yi değil WCS'yi kullanır; yoğunluk/kütle yoktur (2B bölge: kütle = alan).
- Eşit olmayan ölçekli blok içindeki bölge doğru çizilir, ancak patlatıldığında çizgilere ayrılır.
- Kendini kesen kaynak halkalar desteklenmez (AutoCAD de reddeder). Toleranslar çizim boyutuna göredir
  (10⁻⁹…10⁻⁷ × boyut); bundan küçük boşluklar kapanmış, küçük taşmalar çakışık sayılır. Öteki işlenenden yalıtık
  küçük halkalar (delik/adacık) korunur; sınıra yapışık ya da onu kesen çok küçük halkalar için ileti uyarır.
- REGION zincirlemesinde bir düğümde üçten çok kenar buluşursa (ör. ortak kenarlı iki kare) kenar-ayrık döngü
  ayrıştırması tek bir çözüm seçer; kullanılmayan kenarlar seçimde kalır.
- Çok büyük sınırlarda (binlerce köşe) işlem süresi parça sayısının çarpımıyla büyür (3000 + 3000 köşeli
  iki çokgenin birleşimi ≈ 0,2 s).
