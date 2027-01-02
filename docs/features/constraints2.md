# Kısıtlar 2 — PlaneGCS çözücüsü, yeni kısıt türleri, DOF/çelişki teşhisi, AUTOCONSTRAIN, parametre tablosu

Kod: `src/gcs-adapter.js` (PlaneGCS adaptörü, tembel WASM yükleme) · `src/constraints.js` (kısıt modeli, PlaneGCS taslağı, yedek çözücü, teşhis, AUTOCONSTRAIN) · `src/params.js` (güvenli ifade ayrıştırıcı, parametre tablosu) · `src/gcdxf.js` (DXF XRECORD ve .vcad kalıcılığı) · `src/ext/constraints2.js` (komutlar, etkileşimli araç, renkli gösterim, PARAMETERS diyaloğu, LISP) · testler `tests/constraints2.test.js`, `tests/params.test.js`.

<!-- geliştirici -->Paylaşılan dosyalardaki dokunuşlar (cerrahi): `src/ext-api.js` sonuna `registerConstraintTool` / `registerConstraintOverlay` (blok `// ---- d2/constraints2 ----`), `src/editor.js` iki satır (`gc:` komutları eklenti aracını, kısıt simgeleri eklenti çizimini kullanır; ikisi de yoksa eski davranış), `src/document.js` iki satır (simetri çizgisi `m` başvurusu çözüme alınır, silinince kısıt kalkar), `src/parser.worker.js` bir içe aktarma + bir alan (`gc`), `src/main.js` "Parametrik ▾" menüsüne satırlar.<!-- /geliştirici -->

## Kısıt silme komutu

| Komut | İş |
|---|---|
| `DELCON` | Tıklanan nesnenin bütün kısıtlarını kaldırır |

## Çözücü
- **PlaneGCS** (FreeCAD Sketcher çözücüsü; `@salusoft89/planegcs` 1.3.0, LGPL-2.0-or-later<!-- geliştirici --> — FreeCAD `src/Mod/Sketcher/App/planegcs`, LGPL-2.1-or-later<!-- /geliştirici -->). Paket bağımlılıktır, kodu kopyalanmaz; uygulama hazır olunca arka planda **dinamik içe aktarma** ile yüklenir. Tarayıcıda/Electron'da `.wasm` yolu Vite `?url` ile verilir (`locateFile`), Node'da paket kendi `planegcs.wasm` dosyasını okur. Yüklenene kadar, yüklenemezse ya da **GCSOLVER = 0** iken yedek çözücü kullanılır.
- **Yedek çözücü** (`solveLegacy`): ilk sürümün Gauss–Seidel izdüşüm çözücüsü korunmuştur (eski türlerde davranış aynen); yeni türler için de izdüşüm adımları eklendi. Yakınsamazsa ikinci aşama **sönümlü en az normlu Gauss–Newton** (Levenberg–Marquardt) çalışır: sayısal Jacobian `J` (merkezi fark), adım `Δ = Jᵀ(J·Jᵀ + λI)⁻¹(−r)` — eksik kısıtlı sistemde en az hareket (SolveSpace'in "least-norm Newton" fikri; kod alınmadı, GPL-3.0).
- **Bileşenler**: kısıtlarla birbirine bağlı nesne kümeleri ayrı ayrı çözülür; zaten sağlanan bileşene (en büyük artık < 10⁻⁹) dokunulmaz.
- **Hangi taraf hareket eder** (AutoCAD davranışı; PlaneGCS'te noktaları sabitleyerek sırayla denenir, ilk tam çözüm alınır):
  1. az önce değişen / referans nesnelerin tüm noktaları + diğer nesnelerin dayanak noktası (çizgi başı, polyline ilk köşesi) ve daire/yay **yarıçapı** sabit — ikinci nesne ilk ucu etrafında döner, daire boyu değişmeden yer değiştirir;
  2. yalnız değişen nesneler (daireler yarıçapıyla) sabit;
  3. değişen nesnelerin yalnız dayanak noktası sabit — tek nesne kısıtında (YATAY, UZUNLUK…) ilk uç yerinde kalır;
  4. serbest: PlaneGCS DogLeg, yakınsamazsa Levenberg–Marquardt (en az hareket).
  Hiçbiri tam çözmezse yedek çözücü denenir; en düşük artıklı sonuç alınır, hiçbiri iyileştirmezse geometri değişmez.
- **Referans nesne** (yeni kısıtta yerinde kalan): ilk seçilen; NESNE ÜZERİNDE NOKTA ve ORTA NOKTA'da nesne (nokta nesneye gider); SİMETRİK'te ilk nesne ve simetri çizgisi.
- Taşıma, döndürme, tutamaç düzenleme vb. her değişiklikten sonra kısıtlar aynı geri alma adımında çözülür.

## Kısıt türleri ve komutlar
Nesneler: **LINE**, **CIRCLE**, **ARC** (merkez, başlangıç/bitiş ucu, yarıçap, açılar), **LWPOLYLINE / POLYLINE2D** köşeleri (`v<i>`) ve **düz** parçaları (`s<i>`; kapalıda son parça ilk köşeye döner; yaylı parça çizgi kısıtı alamaz), **POINT** ve **INSERT** (konum / ekleme noktası — sembolü çizgiye ya da noktaya bağlamak için).

| Tür | Komut (AutoCAD) | Türkçe / kısa | Seçim |
|---|---|---|---|
| Yatay / düşey | GCHORIZONTAL `GH`, GCVERTICAL `GV` | — | çizgi / parça, ya da `2` (2Nokta) iki nokta |
| Paralel / dik | GCPARALLEL `GPA`, GCPERPENDICULAR `GPE` | — | iki çizgi / parça |
| Eşit | GCEQUAL `GE` | — | iki çizgi (uzunluk) ya da iki daire/yay (yarıçap) |
| Çakışık | GCCOINCIDENT `GCO` | — | iki nokta; `N`/`O` (Nesne): nokta + eğri → nesne üzerinde nokta |
| Sabit | GCFIX `GF` | — | nokta ya da bütün nesne (çizgi: iki uç; daire: merkez + yarıçap; yay: merkez + yarıçap + iki açı; polyline: tüm köşeler) |
| Eşmerkezli | GCCONCENTRIC `GCON` | — | iki daire/yay |
| **Teğet** | GCTANGENT `GCTAN` | TEGET | çizgi–daire/yay, daire/yay–daire/yay (iç/dış teğetlik mevcut duruma göre) |
| **Simetrik** | GCSYMMETRIC `GCSYM` | SIMETRIK | iki çizgi (uçlar yakınlığa göre eşlenir) / iki daire (merkez + eşit yarıçap) ya da `2` iki nokta; ardından simetri çizgisi |
| **Eşdoğrusal** | GCCOLLINEAR `GCCOL` | ESDOGRUSAL | iki çizgi / parça |
| **Orta nokta** | GCMIDPOINT `GCMID` | ORTANOKTA | nokta, ardından çizgi / parça |
| **Nesne üzerinde nokta** | GCPOINTONOBJECT `GCPON` | NOKTAUZERINDE | nokta, ardından çizgi / parça / daire / yay (çizginin uzantısı ve yayın çemberi dahil) |
| Uzunluk / hizalı | DCLINEAR `DCLEN`, DCALIGNED `DCAL` | HIZALIUZAKLIK | çizgi / parça ya da iki nokta |
| **Yatay / düşey uzaklık** | DCHORIZONTAL `DCHOR`, DCVERTICAL `DCVER` | YATAYUZAKLIK, DUSEYUZAKLIK | çizgi / parça ya da iki nokta (|Δx|, |Δy|) |
| Yarıçap / **çap** | DCRADIUS `DCRAD`, DCDIAMETER `DCDIA` | CAPKISIT | daire / yay |
| **Açı** | DCANGULAR `DCANG` | ACIKISIT | iki çizgi (derece) ya da tek yay (yay açıklığı) |

- Nokta seçimi: tıklanan nesnenin ucuna/köşesine ~10 piksel yakınsa o nokta; daire/yaya tıklanırsa merkez. Çizgi rolünde polyline'ın tıklanan düz parçası alınır.
- Boyutsal kısıtta istem `ad değeri ya da ifade <ölçülen>:` — sayı, ya da parametrelere başvuran **ifade** (`d1*2`, `genislik/2+5mm`) girilir; **Enter** ölçülen değeri kabul eder. Ad AutoCAD kuralıyla otomatik verilir: `d1, d2…` (uzunluk, DX, DY), `rad1`, `dia1`, `ang1`.
- **Aşırı kısıtlama reddedilir** (AutoCAD gibi): eklenecek kısıt mevcutlarla **çelişiyorsa** ya da zaten (dolaylı olarak) sağlanıyorsa (**gereksiz**) eklenmez ve nedeni iletilir. Kısıt eklendiğinde iletide bileşenin serbestlik derecesi (SD) ya da "tam kısıtlı" yazar.
- Açı kısıtı yönsüz çizgiler arasındadır: hedef `{±v, ±(180°−v)}` içinden mevcut duruma en yakını seçilir (çizgi ters dönmez).
- **DELCONSTRAINT** (`KISITSIL`): seçili nesnelerin tüm kısıtlarını (simetri çizgisi olarak kullanıldıkları dahil) kaldırır. Yerleşik **DELCON** tıklama aracı eskisi gibi çalışır.
- **KISITDURUM** (`CONSTRAINTSTATUS`, `GCSTATUS`): kısıt listesi, değer, nesneler, durum (renkli), "Seç" düğmesi; çözücü bilgisi (PlaneGCS / yedek ve yükleme hatası).
- Menü: yeni türler `Parametrik → Geometrik kısıtlamalar` ve `Parametrik → Boyutsal kısıtlamalar` altında; AUTOCONSTRAIN, parametre yöneticisi ve kısıt durumu doğrudan `Parametrik` menüsündedir. `Parametrik` şeridinde de bulunurlar; yalnız GCMIDPOINT, GCPOINTONOBJECT, DCHORIZONTAL ve DCVERTICAL şeritte yoktur.

## DOF ve çelişki teşhisi + renkli gösterim
- **Sayısal teşhis** (çözücüden bağımsız, her iki motorda aynı sonuç): bileşenin kısıt Jacobian'ı merkezi farkla hesaplanır (seyrek: her parametre için yalnız o nesneye başvuran kısıtlar yeniden değerlendirilir); satırlar en büyük öğeye göre ölçeklenip kısıt sırasıyla **seyrek artımlı Gauss eleme** (SparseRank) ile tabana eklenir (ilk sürümde yoğun Gram–Schmidt<!-- geliştirici -->; bkz. constraints2-fix.md<!-- /geliştirici -->). Tabana yeni yön katmayan (indirgenmiş satırın en büyük öğesi ≤ 10⁻⁷) kısıt **bağımlıdır**.
  - **SD (DOF)** = parametre sayısı − rank. Parametreler: çizgi 4, daire 3, yay 5 (merkez, yarıçap, iki açı), polyline 2·köşe, nokta/blok 2.
  - Doğrusallaştırma **çözüm noktasında** yapılır: sağlanmayan bileşen önce bir kopyada çözülür (yeni kısıtın referans nesneleri sabit → dayanaklar sabit → serbest → en az normlu Newton; sıfır uzunluklu çizgi / sıfır yarıçaplı daire veren çökmüş çözümler kabul edilmez). Doğrusal olmayan bağımlılıklar (ör. paralelkenarın karşı kenarlarının eşitliği) ancak orada görünür.
  - Bağımlı kısıt: sistem çözülebiliyorsa **gereksiz**, çözülemiyorsa (bağımlı ve sağlanmıyor) **çelişkili**. Çözülemeyen ama doğrusal bağımlılık göstermeyen sistemde (ör. aynı çizgiye yatay + düşey + uzunluk) SolveSpace'in "hangisi çıkarılırsa çözülür" yaklaşımı uygulanır (fikir; kod alınmadı): sondan başlayarak çıkarıldığında sistemi çözülebilir kılan kısıtlar çelişkili sayılır (en çok 40 deneme).
  - PlaneGCS hazırsa onun `System::diagnose` sonucu (rank gösteren QR) da alınır: sayısal teşhis sistemi çözemediyse çelişki listesi PlaneGCS'ten gelir; çok büyük bileşende (kısıt × parametre > 10⁸) yalnız PlaneGCS teşhisi kullanılır; 200 parametreden büyük bileşen PlaneGCS'e hiç verilmez<!-- geliştirici --> (constraints2-fix.md)<!-- /geliştirici -->. (PlaneGCS'in paralelkenar eşitliği gibi bazı doğrusal olmayan gereksizlikleri kaçırdığı görüldü — FreeCAD tracker #3791 ile uyumlu; bu yüzden sayısal teşhis esastır.)
- **Renkler** (kısıt simgeleri ve nesne vurgusu): **yeşil** tam kısıtlı bileşen (SD 0), **kırmızı** çelişkili, **turuncu** gereksiz, **gri** geçersiz başvuru (ör. silinmiş polyline köşesi), mavi (boyutsal) / koyu gri (geometrik) eksik kısıtlı. Sol üstte özet: `n kısıt · serbestlik derecesi (SD) k · …`. Teşhis yalnız belge değişince yeniden hesaplanır (önbellek).
- Yeni bir çizimde hiçbir nesne SABİT değilse bileşen en az 3 SD taşır (öteleme + dönme) — AutoCAD'de de "tam kısıtlı" için bir sabit gerekir.
- Boyutsal kısıt gösterimi **CONSTRAINTNAMEFORMAT** (AutoCAD): 0 ad, 1 değer, 2 ad ve ifade (`d1=boy-10 (70)`; varsayılan).
- **CSHOW** simgeleri gizler/gösterir (eski davranış).

## AUTOCONSTRAIN
**AUTOCONSTRAIN** (`AUTOCON`, `OTOKISIT`): seçili nesnelere yaklaşık sağlanan ilişkileri kısıt olarak ekler — tek geri alma adımı.
- Tolerans: **GCDISTTOL** (uzaklık, çizim birimi; AutoCAD varsayılanı 0,05) ve **GCANGTOL** (açı, derece; varsayılan 1). SETVAR ile değiştirilir.
- Öncelik sırası (AutoCAD varsayılanı): çakışık, eşdoğrusal, paralel, dik, teğet, eşmerkezli, yatay, düşey, eşit.
- Ölçütler: uç/köşe uzaklığı ≤ tolerans (aynı polyline'ın köşeleri birbirine bağlanmaz); paralel/eşdoğrusal/yatay/düşey/dik açı farkı ≤ açı toleransı (eşdoğrusalda ikinci çizginin iki ucu da birinci doğruya ≤ tolerans); dik çizgiler birbirine değmeli (AutoCAD "dik nesneler ortak noktaya sahip olmalı"); teğette `| |d(merkez, doğru)| − r | ≤ tol` ve teğet noktası parçanın ve yayın üzerinde olmalı; daire–daire `|d − (r₁+r₂)|` ya da `|d − |r₁−r₂||` ≤ tol; eşmerkezli merkez uzaklığı ≤ tol; eşit uzunluk/yarıçap farkı ≤ tol.
- **Gereksiz kısıt üretmez**: (1) yapısal süzgeç — çakışık/eşmerkezli için nokta birleşim kümeleri, yön için paralellik sınıfları (yatay ve düşey sınıf düğümleriyle; ikisi birbirine dik), sınıflar arası diklik ilişkisi; (2) her aday seyrek artımlı rankla sınanır (bütçe yok), sonda tam teşhis kalan gereksiz/çelişkili adayları çıkarır<!-- geliştirici --> — ayrıntı constraints2-fix.md<!-- /geliştirici -->. Örnek: kabaca çizilmiş dikdörtgen → 4 çakışık, 2 paralel, 1 dik, 1 yatay (düşey ve karşı kenar eşitliği dolaylı olarak gerektiğinden eklenmez), SD 4.

## Parametre tablosu ve formüllü ölçüler (PARAMETERS)
**PARAMETERS** (`PAR`, `PARAMETRE`, `PARAMETRELER`) diyaloğu: üstte **boyutsal kısıtlar** (ad ve ifade düzenlenir), altta **kullanıcı parametreleri** (ad, ifade, birim türü: uzunluk / açı / birimsiz, açıklama; ekle/sil). "Uygula": tüm ifadeler yeniden değerlendirilir, değişen ölçüler çözülür — **tek geri alma adımı**; herhangi bir hata (sözdizimi, döngü, tanımsız ad, geçersiz değer, ad çakışması, çözülemeyen kısıt) varsa hiçbir şey değişmez ve hata diyalogda kırmızı yazılır.

**İfade dili** (güvenli; `eval`/`Function` YOK — özyinelemeli iniş ayrıştırıcısı → sözdizim ağacı → yorumlayıcı):
- İşleçler: `+ - * / ^ %`, parantez, tekli `±`. Öncelik: `^` (sağdan birleşir; `-2^2 = -4`, `2^3^2 = 512`) > `* / %` > `+ -`.
- Fonksiyonlar: `sin cos tan` (**derece** alır), `asin acos atan` ve `atan2(y; x)` (**derece** döndürür), `sqrt abs min max round floor ceil trunc ln log` (10 tabanlı) `exp pow`. Bağımsız değişken ayırıcı `,` ya da `;` — ondalık ayırıcı yalnız nokta (`2.5`).
- Sabitler: `pi`, `e` (büyük/küçük harf duyarsız; parametre adı olamaz).
- **Birim sonekleri** (sayıya bitişik): `mm cm m km in ft` → çizim birimine çevrilir (INSUNITS 0–24 kodlarının tamamı: 1 inç, 2 fit, 4 mm, 5 cm, 6 m, 7 km, 11 ångström, 12 nm, 15 dam, 16 hm …; 0 birimsiz mm kabul edilir); `deg`/`°` derece, `rad` → dereceye çevrilir. Sonek yoksa sayı olduğu gibi (çizim birimi / derece) alınır. Parametrenin birim türü bilgi amaçlıdır.
- Adlar: harf ya da `_` ile başlar; harf (Türkçe dahil), rakam, `_`; en çok 64 karakter; **büyük/küçük harf duyarlı**, ancak yalnız harf büyüklüğüyle ayrışan iki ad (Türkçe kurallarıyla) yasaktır. Fonksiyon ve sabit adları ayrılmıştır.
- Sınırlar: ifade ≤ 1000 karakter, iç içe derinlik ≤ 64; sıfıra bölme, tanım dışı (`sqrt(-1)`) ve sonlu olmayan sonuç hatadır.
- **Döngü tespiti**: bağımlılık çizgesinde derinlik öncelikli arama (beyaz/gri/siyah); hata iletisi döngü yolunu verir: `Döngüsel başvuru: x → y → z → x`. Döngüye bağlı tanımlar da hatalı sayılır.
- Değer kuralları: uzunluk, yarıçap, çap > 0; yatay/düşey uzaklık ≥ 0; iki çizgi arasındaki açı −360° ile 360° arasında; yayın içerdiği açı 0° ile 360° arasında (uçlar hariç).
- Boyutsal kısıtın değeri **düz sayı** ise ifade saklanmaz (sabit ölçü); ifade ise her parametre değişiminde yeniden hesaplanır (AutoCAD Parameters Manager davranışı). Formül değişince yalnız değeri değişen ölçülerin nesneleri hareket eder; çizginin başı yerinde kalır, ucu uzar.

**LISP**<!-- geliştirici --> (`registerLispInstaller`)<!-- /geliştirici -->:
- `(getparam "ad")` → parametre ya da adlı boyutsal kısıt değeri (gerçel), yoksa `nil`.
- `(setparam "ad" değer)` / `(setparam "ad" "ifade")` → yeni değer; parametre yoksa oluşturulur (birim: uzunluk), ad bir boyutsal kısıtsa onun ifadesi değişir. Hata (döngü, geçersiz ad/değer) → `nil` ve komut satırına `; setparam: …` iletisi. Her çağrı tek geri alma adımıdır.
- `(vc:constraint-dof)` → toplam serbestlik derecesi (tamsayı).

## Nerede saklanır
- **.vcad**: kısıtlar belge alanında (`constraints`; `name`, `expr`, `swap`, polyline `s`/`v<i>` başvuruları dahil) eskisi gibi saklanır; ek veri: parametre tablosu ve simetri çizgisi başvuruları (UID + model sırası — yüklemede yeni kimliklere eşlenir). Yüklemeden sonra kısıt kimlik sayacı en büyük kimliğe taşınır (eski sürümde yükleme sonrası eklenen kısıt aynı kimliği alabiliyordu).
<!-- geliştirici -->
- **DXF 2004**: OBJECTS bölümünde kök sözlüğe bağlı **`VOLTCAD_GC` XRECORD**'u (yalnız kısıt ya da parametre varsa yazılır). Grup kodları:
  - `90` biçim sürümü (1);
  - parametre: `300 "PAR"` · `302` ad · `303` ifade (250 karakterlik ardışık parçalar) · `70` birim (0 yok, 1 uzunluk, 2 açı) · `304` açıklama;
  - kısıt: `300 "CON"` · `301` tür · `90` kimlik · `302` ad · `303` ifade parçaları · `40` değer · `71` simetri çapraz eşleme; her başvuru için `305` rol (a/b/m) · `1` nesne UID'si · `91` model sırası · `306` nokta anahtarı · `72` parça (−1 yok); SABİT değerleri `307` anahtar + `41`/`42` (x, y) ya da `43` (r, sa, ea).
  - Nesneler kalıcı UID ile eşlenir ( `docs/features/vcad2.md`); DXFUID kapalı yazılmış dosyada model sırası kullanılır. Bulunamayan nesneye başvuran kısıt yüklemede atlanır (konsola yazılır). Türkçe karakterler DXF R2004 `\U+XXXX` kaçışıyla yazılır, okunurken çözülür.
<!-- /geliştirici -->
  - AutoCAD bu XRECORD'u yorumlamaz (AutoCAD'in kendi kısıt nesneleri — ACDBASSOCNETWORK — yazılmaz); kısıtlar AutoCAD'de görünmez. Kök sözlükteki tanınmayan XRECORD'ların AutoCAD'de kaydedince korunması beklenir ama bu oturumda **doğrulanmadı**; AutoCAD'de nesne silinir/kopyalanırsa VoltCAD yüklemede eşleşmeyen kısıtları atlar.

## Sistem değişkenleri
| Ad | Varsayılan | Açıklama |
|---|---|---|
| GCSOLVER | 1 | 1 PlaneGCS, 0 yalnız yedek çözücü (tarayıcıda saklanır) |
| GCDISTTOL | 0,05 | AUTOCONSTRAIN uzaklık toleransı (çizim birimi) |
| GCANGTOL | 1 | AUTOCONSTRAIN açı toleransı (derece, 0–45) |
| CONSTRAINTNAMEFORMAT | 2 | boyutsal kısıt gösterimi: 0 ad, 1 değer, 2 ad ve ifade |

## Eklenti API'si
- `registerConstraintTool((ed, type) => tool | null)` — `gc:<TÜR>` komutları (GH, GV, … ve yeni komutlar) için etkileşimli araç; `null` dönerse editor.js'teki ilk sürüm aracı kullanılır.
- `registerConstraintOverlay((ctx, r, ed) => boolean)` — kısıt simgelerini çizer; `true` dönerse yerleşik simge çizimi atlanır.
- Saf API (`src/constraints.js`): `solve`, `diagnose`, `diagnoseDoc`, `checkConstraint`, `addConstraintRef`, `addConstraintsToDoc`, `autoConstrain`, `residuals`, `measure`; `src/params.js`: `evaluate`, `evaluateAll`, `setParam`, `updateParams`, `getParamValue`.

## Sınırlar
- Birbirine bağlı yaklaşık 50 çizgiden büyük kısıt ağında bir nesneyi taşırken ağdaki öteki nesneler de az miktarda kayabilir. Yerinde kalması gereken nesneyi sabitleyin.
- Yay ölçüsü olarak yalnız yay açıklığı (tek yay açısı) ve yarıçap/çap desteklenir; yay uzunluğu kısıtı yoktur. Elips, spline, yaylı polyline parçası çizgi kısıtı alamaz (köşeleri alabilir).
- Referans (sürülmeyen) boyutsal kısıt yoktur: gereksiz boyutsal kısıt eklenmez (AutoCAD bunu "referans ölçü" yapmayı önerir).
- Kısıtlar pafta (kâğıt alanı) dokümanında çalışır ama yalnız model alanındaki kısıtlar kaydedilir.
- Polyline'ın köşe sırası değişince (YUVARLA, PAH, köşe ekleme / silme, ters çevirme) kısıtlar köşeyi ve kenarı yeni sırasında izler. Kalmayan köşenin kısıtları ile kısalan kenarın uzunluk / eşitlik kısıtları kalkar ve sayısı bildirilir. Ters çevrilen çizgide ve aynalanan yayda uç başvuruları yer değiştirir.
- Boyu değişmeden döndürülen nesnede yatay / düşey kısıtlar 90°'de öbür eksene geçer, başka açıda kalkar (bildirilir).
- Çizgi (LINE) uçları YUVARLA ile kısalınca uzunluk kısıtı sürer ve çizgiyi eski boyuna uzatır; önce kısıtı kaldırın.
- Teşhis sayısal türeve dayanır: tekil konumlarda (ör. çakışan iki noktanın tam üstünde, sıfır uzunluklu çizgi) sonuç güvenilmez olabilir.
- Yerleşik DELCON tıklama aracı simetri çizgisi başvurusunu görmez; bunun için DELCONSTRAINT kullanın.
- PlaneGCS yüklenemezse (ör. eski tarayıcı) yedek çözücü daha yavaş ve büyük sistemlerde daha az sağlamdır; KISITDURUM diyaloğu yükleme hatasını gösterir.

## Kaynaklar ve lisanslar
- FreeCAD PlaneGCS (`src/Mod/Sketcher/App/planegcs`, LGPL-2.1-or-later) — WASM paketi `@salusoft89/planegcs` 1.3.0 (LGPL-2.0-or-later; paket bildirimi) kullanılır. VoltCAD GPL-3.0-or-later ile uyumludur.
- SolveSpace (`src/system.cpp`, GPL-3.0-or-later): en az normlu Newton adımı ve "çıkarılınca çözülen kısıt" teşhis fikirleri — kod alınmadı.
- JSketcher'in adlandırılmış ölçü deposu fikri (lisansı GPL-3 ile uyumsuz kabul edildi): yalnız fikir; parametre tablosu ve ifade dili VoltCAD'in kendi kodudur.
- AutoCAD komut adları, seçenek harfleri, varsayılan AUTOCONSTRAIN toleransları ve ad önekleri (d, rad, dia, ang) uyumluluk için izlendi; mühendislik standardı içermez.
