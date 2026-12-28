# OVERKILL ve proje temizliği (OVERKILL / -OVERKILL / HIJYEN / CLEANUP)

**Dosyalar:**
- `src/overkill.js`: saf mantık. Yinelenen, örtüşen ve bozuk geometri; polyline sadeleştirme; `-OVERKILL` ayrıştırma.
- `src/hygiene.js`: saf mantık. Tek tık temizlik hattı, önizleme modeli, rapor, CSV, tek geri alma adımı.
- `src/ext/hygiene.js`: komutlar ve diyaloglar.
- Testler: `tests/overkill.test.js`, `tests/hygiene.test.js`.

**Çekirdekteki değişiklikler (iki küçük değişiklik):**
- `src/modify.js`: `overkillIds(doc, ids, tol)` API'si korunur, işi `overkill.js`'e devreder. Varsayılan davranış eskisiyle aynıdır: yalnız birebir çiftler ve sıfır uzunluklu nesneler silinir, karşılaştırmada katman dışındaki özellikler yok sayılır. Dördüncü parametre `opts` ile yeni seçenekler verilebilir.
- `src/editor.js`: `OVERKILL` komutu, eklenti yüklüyse seçenekli iletişim kutusunu açar. Eklenti yoksa eski davranışa döner.

## Komutlar

| Komut | Türkçe karşılığı | İş |
|---|---|---|
| `OVERKILL`, `OK` | `TEMIZLE` | "Yinelenen nesneleri sil" iletişim kutusu. Seçim varsa seçimde, yoksa tüm etkin çizimde (model ya da pafta) çalışır. |
| `-OVERKILL`, `-OK` | `-TEMIZLE` | Komut satırı sürümü. Seçenekler aşağıdaki tabloda. |
| `CLEANUP`, `HYGIENE` | `HIJYEN`, `PROJEHIJYENI`, `TEMIZLIK` | Proje temizliği iletişim kutusu: adımları seçme, önizleme raporu, CSV, uygulama. |
| `-CLEANUP` | `-HIJYEN`, `-TEMIZLIK` | Kayıtlı ayarlarla doğrudan uygular. Betik ve LISP içinden `(command "-HIJYEN")` biçiminde çağrılabilir. |

İki komut da Dosya → Çizim yardımcıları menüsünde ve şeritte Yönet → Temizle panelinde bulunur. `OVERKILL` Değiştir menüsünde de vardır.

Son kullanılan ayarlar tarayıcıda saklanır.  AutoCAD de OVERKILL ayarlarını kullanıcı profilinde tutar.

### -OVERKILL seçenekleri (AutoCAD harfleri)

**Nesne seçimi.** AutoCAD'deki gibi, komuttan önce seçim yoksa önce `Nesneleri seçin` sorulur. Böylece `-OVERKILL` / `ALL` / Enter / Enter biçimindeki AutoCAD betikleri adım kaymadan çalışır. Kabul edilen sözcükler: `ALL` (`TÜMÜ`) tüm çizim, `P` (önceki seçim kümesi), `L` (son eklenen nesne). Önceki küme ya da son nesne yoksa kapsam boş kalır, çizimin tümü taranmaz. Enter seçimi bitirir; hiçbir şey seçilmediyse tüm çizim taranır. Seçim varsa (pickfirst) bu istem atlanır. Etkileşimli kullanım kolaylığı olarak seçim isteminde doğrudan bir seçenek harfi (ör. `I`) yazılırsa seçim bitmiş sayılır ve seçenek işlenir.

Ana istem (AutoCAD `[Done/Ignore/tOlerance/optimize Plines/combine parTial overlap/combine Endtoend/Associativity]` ile aynı harfler): `Bitti(D)/Yoksay(I)/tOlerans(O)/Polyline(P)/kısmi örTüşme(T)/uç uca(E)/ilişkisellik(A)/Bloklar(B) <Bitti>`

| Harf | Seçenek | Değer |
|---|---|---|
| `D`, Enter | Bitti | Seçeneklerle çalıştırır. |
| `I` (`Y`) | Ignore: yok sayılacak özellikler | Virgülle ayrılır. AutoCAD anahtar sözcükleri `[None/All/Color/LAyer/Ltype/LTScale/LWeight/Thickness/TRansparency/PLotstyle/Material]`: `N`, `A`, `C`, `LA`, `L`, `LTS`, `LW`, `T`, `TR`, `PL`, `M`. Türkçe adlar (`renk`, `katman`, …) ve eski kısaltmalar (`LT`, `TH`, `PS`, `MAT`) da geçerlidir. `*` tümünü, `-` hiçbirini seçer. |
| `O` | Tolerance | ≥ 0, çizim birimi. AutoCAD varsayılanı `0.000001`'dir. |
| `P` | optimize Plines: polyline parçalarını iyileştir | `E`/`H`. "Evet" seçilirse iki soru daha gelir: parça genişliklerini yok say (`ignoreWidths`) ve polyline'ları bölme (`noBreak`). |
| `T` | combine parTial overlap: kısmen örtüşenleri birleştir | `E`/`H`. Eski VoltCAD harfi `L` de kabul edilir. |
| `E` | combine Endtoend: uç uca olanları birleştir | `E`/`H` |
| `A` | Associativity: ilişkisel nesneleri koru | `E`/`H`. VoltCAD'de etkisizdir; yalnız betik uyumu için kabul edilir. |
| `B` | Blocks (VoltCAD eki): blok tanımlarının içini de temizle | `E`/`H`. Varsayılanı **Hayır**'dır, yani bloklar bozulmaz. |

Alt istemlerde Enter `<varsayılan>` değeri korur.

## OVERKILL algoritması (`src/overkill.js`)

**Fikir kaynakları.** <!-- geliştirici -->Algoritmalar JavaScript'te yeniden yazıldı, kod kopyalanmadı.<!-- /geliştirici -->
- maker.js `packages/maker.js/src/core/simplify.ts` (Microsoft, Apache-2.0): taşıyıcı doğru ya da daire üzerinde aralık birleşimi.
- <!-- geliştirici -->QCAD `src/core/math/RPolyline.cpp` `RPolyline::simplify` (RibbonSoft, GPL-3.0-or-later): polyline içinde sıfır boylu parçaları atma ve eş doğrultulu ya da eş daireli parçaları birleştirme.<!-- /geliştirici -->

### 1. Özellik anahtarı
İki nesne yalnız VoltCAD verisi (oda, açıklık, engel, hesap yüzeyi, devre, alan kimliği…) ve karşılaştırmaya giren özellikleri aynıysa ele alınır; bu veri yok sayılamaz. Oda parçalarının yalnız birebir yinelemesi silinir, başkasıyla birleştirilmez. Duvar başına ρ verilmiş oda sınırının ve yaylı oda parçalarının köşeleri sadeleştirilmez. Üst üste kopyalanan oda silinince eş hesap yüzeyleri de silinir, kalanlar kalan odaya bağlanır. Bu özellikler:

- katman
- renk (ACI ya da gerçek renk)
- çizgi tipi (`BYLAYER` ile boş değer aynı sayılır)
- çizgi tipi ölçeği
- çizgi kalınlığı
- kalınlık (thickness)
- saydamlık
- çizim stili
- malzeme

`ignore` listesindekiler karşılaştırmaya girmez. Bu, AutoCAD'deki "Ignore object property" seçeneğinin karşılığıdır.

### 2. Bozuk nesneler (`isDegenerate`)
Aşağıdaki nesneler tolerans içinde sıfır boyutlu sayılır ve silinir:
- uzunluğu ≤ tol olan LINE
- yarıçapı ≤ tol olan CIRCLE ya da ARC
- yay boyu `r·Δθ ≤ tol` olan ARC
- bütün köşeleri tek noktada olan polyline, SPLINE ya da SOLID
- ana ekseni sıfır ya da eksen oranı ≤ 0 olan ELLIPSE

### 3. Polyline sadeleştirme (`simplifyPolylineVertices`)
1. Ardışık çakışan köşeler (|Δ| ≤ tol) tek köşeye iner, yani sıfır boylu parçalar atılır. Kapalı polyline'da son köşe ilk köşeyle çakışıyorsa son köşe atılır.
2. Ara köşe `B`, `A→C` kirişine uzaklığı ≤ tol ise ve izdüşümü `0 < t < 1` aralığındaysa (geri dönüş yoksa) kaldırılır. Önceden kaldırılmış köşeler de yeni kirişe göre yeniden denetlenir. Bu, Douglas–Peucker'daki gibi toleransın birikmesini önler.
3. Aynı daireye ait ve aynı yönde ardışık iki yay parçası birleşir: merkez farkı ≤ tol, yarıçap farkı ≤ tol, bulge işaretleri aynı, toplam süpürme < 2π olmalıdır. Yeni bulge `tan(atan b₁ + atan b₂)` ile bulunur, çünkü bulge = tan(θ/4) ve açılar toplanır.
4. Genişlikleri farklı parçalar birleştirilmez. `ignoreWidths` açıksa birleştirilir.
5. Eğri uydurulmuş polyline'lara (köşe bayrağı 16) ve 3B polyline'lara dokunulmaz.

### 4. Eş doğrultulu doğrular
- **Aday çiftler (`linePairs`):** Eksene hizalı kutularla tarama, uzun ve birbirine paralel örtüşen geometride (patlatılmış tarama, uzun ızgara çizgileri) O(n²) aday üretir. Bu yüzden doğrular önce doğrultu açısına göre kovalara ayrılır (en çok 1024 kova, toplam ekleme ~8n'i aşarsa kova sayısı yarıya iner). Her doğru, açısının tolerans belirsizliği `asin(2·tol/boy)` kadar komşu kovalara da girer; böylece kısa doğrular da doğru kovada eşleşir. Kova içinde koordinatlar kovanın ortalama doğrultusuna (çift açı ortalaması) döndürülür; dik eksende tolerans içinde zincirlenen şeritlere ayrılır ve her şerit içinde doğrultu boyunca sıralı tarama yapılır. Ayrık paralel taşıyıcılar ayrı şeritlere düşer. Karmaşıklık ~`O(n log n + k)`'dır: 20 000 uzun paralel çapraz doğru ~0,1 s, 50 000 doğru ~0,3 s (önceki eksen kutusu taramasında sırasıyla ~1,6 s ve ~4 s).
- Çift polyline adayları kutunun sol-alt köşe noktasında taranır (iç içe büyük kutular aday listesini şişirmez).
- İki doğru şu koşullarla eş doğrultulu sayılır: uzun olan `R` taşıyıcıdır, kısa olanın iki ucu da `R`'nin doğrusuna ≤ tol uzaklıktadır ve iki doğru aynı z düzlemindedir.
- Taşıyıcı üzerindeki izdüşüm aralıkları `[s, e]` karşılaştırılır:
  - **İçerilen** (`contained`): Kısa doğrunun aralığı uzun doğrununkinin içindeyse kısa doğru silinir. Aralıklar eşitse çizim sırasında sonra gelen silinir.
  - **Örtüşen** (`overlap`): Örtüşme > tol ise iki doğru birleşir.
  - **Uç uca** (`endToEnd`): |örtüşme| ≤ tol ise iki doğru birleşir.
- Birleşen gruplar birleşim kümesiyle (union-find) toplanır. Çizim sırasında ilk gelen nesne kalır, kimliği (UID ve handle) ve yönü korunur, iki uca uzatılır. Uç noktalar en uçtaki özgün noktalardır, yeniden izdüşürülmez ve bu yüzden yuvarlama hatası eklenmez.

### 5. Yay ve daireler
- Gruplama: merkez farkı ≤ tol ve yarıçap farkı ≤ tol. OCS normali −Z olan yay önce +Z'ye çevrilir (`normalizeOcs`), böylece aynaya alınmış yaylar da eşleşir.
- Daire varsa çift daireler ve dairenin içindeki yaylar silinir.
- Yaylar açı aralığı olarak birleşir. Açı toleransı `tol / r` ile bulunur. Birleşim 2π'yi kapsarsa nesne CIRCLE olur.

### 6. Polyline'lar
- **Çift polyline:** Köşe sayısı, köşeler (≤ tol), bulge, genişlik ve yükseklik aynıysa iki polyline çifttir. Ters yönde çizilmiş polyline'da bulge'ın işareti ve genişlikler ters çevrilerek karşılaştırılır. Kapalı polyline'da başlangıç köşesi kaymış olabilir.
- **Polyline parçasıyla çakışan LINE ya da ARC:** Böyle bir LINE ya da ARC silinir. Polyline bölünmez (`plines` ve `contained` açıkken).
- **`noBreak`:** Polyline'lar hiç değiştirilmez. Yalnız birebir çift olanlar ya da bozuk olanlar silinir.

### 7. Diğer türler
TEXT, MTEXT, INSERT, HATCH, DIMENSION ve diğer türler için toleranslı derin eşitlik aranır. Sayılar |a−b| ≤ tol ise eşit sayılır. Kimlik alanları (handle, uid, owner, xdata) karşılaştırmaya girmez. Öznitelik değerleri karşılaştırmaya girer: aynı bloğun farklı numaralı iki eklemesi çift sayılmaz.

### Sınırlar ve kurallar
- **Kilitli katmanlar:** Bu katmanlardaki nesneler atlanır (AutoCAD'deki gibi) ve sayıları raporda gösterilir.
- **3B doğrular:** Eğimli 3B doğrular yalnız birebir çiftse silinir. Farklı z düzlemindeki doğrular birleşmez.
- **Elips ve spline:** Bunlar yalnız birebir çiftse silinir. Örtüşen elips ya da spline parçaları birleştirilmez.
- **Kısıtlar ve UID:** <!-- geliştirici -->Bunlar `document.commit` tarafından korunur.<!-- /geliştirici --> Değişen nesne aynı UID'yi taşır.

## Proje temizliği hattı (`src/hygiene.js`)

Önizleme, belgenin kopyala-yaz modeli üzerinde çalışır ve belge değişmez. Nesne kayıtları paylaşılır, değişen her kayıt yeni bir nesneyle değiştirilir. "Uygula" denince değişiklikler tek geri alma adımında yazılır. Bu adım katman, blok, yazı stili ve çizgi tipi tablolarını da kapsar.

Katman standardı düzeltmesi açıksa ayrı bir commit olarak yapılır. İki commit <!-- geliştirici -->`undomem.js` `combineOps` ile <!-- /geliştirici -->**tek geri alma adımında** birleştirilir. Kullanıcı `UNDO BEgin` ile bir grup açmışsa adımlar o grubun içinde kalır.

Adımlar sırayla çalışır ve her biri açılıp kapatılabilir:

| # | Adım | Ne yapar |
|---|---|---|
| 1 | **Denetim (AUDIT)** | Aşağıdaki "AUDIT ayrıntıları"na bakın. |
| 2 | **Bozuk nesneler** | Sıfır uzunluklu ya da bozuk geometriyi siler. Boş TEXT ve MTEXT'i siler (MTEXT biçim kodları ayıklandıktan sonra). AutoCAD PURGE'deki "Zero-length geometry / Empty text objects" seçeneklerinin karşılığıdır. |
| 3 | **OVERKILL** | Yukarıdaki algoritmayı çalıştırır. İstenirse blok tanımlarının içinde de çalışır; görünürlük durumlu (dinamik), XREF ve sayım tablosu bloklarına dokunulmaz. Eklemeler yeniden çizilir. |
| 4 | **Küçük boşluklar** | Aşağıdaki "Küçük boşluklar ve kopuk polyline'lar"a bakın. |
| 5 | **PURGE** | Aşağıdaki "PURGE ayrıntıları"na bakın. |
| 6 | **Katman standardı** (isteğe bağlı) | Bağlı CAD standardının (Dalga 1, `src/standards.js`) önerisi olan katman sorunlarını düzeltir (`fixProblems`). Kullanıcının "yok say" dediği sorunlara dokunulmaz. |

### AUDIT ayrıntıları
<!-- geliştirici -->"Denetle → raporla → onar" kalıbı ezdxf `src/ezdxf/audit.py`'den (MIT) alındı; yalnız yaklaşım alındı, kod kopyalanmadı.<!-- /geliştirici -->

**Silinen nesneler:**
- NaN ya da sonsuz koordinatlı nesne
- geçersiz yarıçapı ya da açısı olan nesne
- geçerli köşesi 2'den az olan polyline
- tanımsız bloğa başvuran INSERT (blok adı büyük-küçük harf duyarsız aranır)
- özniteliksiz ve boş blok eklemesi (XREF hariç; aşağıya bakın)

**XREF koruması.** AutoCAD AUDIT ve PURGE dış referans eklemelerini ve tanımlarını silmez; VoltCAD de silmez. Bir blok şu durumlarda XREF sayılır (`isXrefBlock`):
- oturumda XATTACH ile eklenmiş (`_xref`),
- BLOCK_RECORD bayrağı (DXF grup kodu 70) 4 (xref) ya da 8 (overlay) içerir<!-- geliştirici --> — `parser.worker.js` bu bayrağı libredwg'den taşır<!-- /geliştirici -->,
- adı `|` içerir (xref'e bağımlı tanım),
- **olası XREF:** dosyadan okunmuş (handle var), bayrağı bilinmeyen (eski sürümde açılıp kaydedilmiş `.vcad` ya da bayraksız ayrıştırıcı) ve içi boş blok. Çözümlenmemiş bir XREF tam böyle görünür; bu yüzden bu bloklar da korunur. Bedeli: bayrağı bilinmeyen gerçekten boş ve kullanılmayan bloklar PURGE ile silinmez (dosya yeniden açıldığında bayrak okunur ve sıradan boş bloklar yine temizlenir).

XREF bloklarının içi AUDIT/OVERKILL ile değiştirilmez; PURGE taramasında kullanılmış sayılır.

**Onarılan değerler:**

| Geçersiz değer | Yeni değer |
|---|---|
| geçersiz köşe | kaldırılır |
| NaN bulge | 0 |
| sıfır ya da NaN blok ölçeği | 1 |
| ≤ 0 yazı yüksekliği | `TEXTSIZE` (yoksa 2,5) |
| NaN açı | 0 |
| ≤ 0 çizgi tipi ölçeği | 1 |
| aralık dışı ACI | KATMANDAN |
| tabloda olmayan çizgi kalınlığı | KATMANDAN |
| boş katman | `0` |

**Eklenen tanımlar:** Model ya da blok nesnelerinin kullandığı ama tanımı olmayan katmanlar için katman tanımı eklenir.

Blok tanımlarındaki nesneler de onarılır. Görünürlük durumlu bloklarda nesne silinmez, çünkü durum dizinleri bozulur.

### Küçük boşluklar ve kopuk polyline'lar
**Uç yapıştırma:**
- Açık LINE, ARC ve polyline uçları ızgara karması ve birleşim kümesiyle tolerans içinde kümelenir.
- **Tolerans:** varsayılanı 0,01 mm'dir (`gapTolMm`). `INSUNITS`'e göre çizim birimine çevrilir: mm=1, cm=10, m=1000, inç=25,4, …
- **Hedef nokta:** Yay ya da yaylı polyline ucu sabit (tercihli hedef) sayılır. Sabit uç yoksa en uzun nesnenin ucu hedef olur.
- **Yay ucunun taşınması (`moveArcEnd`):** Kümede birden çok yay ucu varsa biri taşınmak zorundadır. Yalnız açıyı değiştirmek ucu yayın kendi dairesinde bırakır ve açıklık kapanmaz. Bu yüzden yay, öteki ucu ve orta noktası sabit kalarak bu iki nokta ile hedef noktadan geçen daireye (çevrel çember) yeniden kurulur; merkez ve yarıçap tolerans mertebesinde değişir, saat yönü tersi yön korunur. Üç nokta doğrusal olursa ya da yön ters dönecekse yay değiştirilmez ve o küme "boşluk kapatıldı" sayılmaz. Yaylı polyline ucu ise köşe taşınarak kapanır (bulge korunur, yay yeni kirişe uyar).
- **Atlanan durumlar:**
  - Küme yayılımı toleransı aşan zincirleme kümelere dokunulmaz, çünkü belirsizdirler.
  - Boyu 2·tol'den kısa nesneler taşınmaz.
- **Kapatma:** Tek bir polyline'ın iki ucu kümeleniyorsa (en az 4 köşe) polyline kapatılır (`closePlines`).

**Birleştirme:**
- Yalnız **iki ucun buluştuğu** düğümlerde birleştirme yapılır. T ya da dal bağlantısında (3 ve daha fazla uç) birleştirme yapılmaz.
- İki parçanın özellik anahtarı, sabit genişliği ve yüksekliği aynı olmalıdır.
- **Nesne verisi korunur:** XDATA'sı farklı olan parçalar (biri boş biri dolu dahil) birleştirilmez; ör. aynı katmanda bir noktada buluşan iki kablo hattının devre bilgisi (C1, C2) ayrı kalır. Genişletme sözlüğü ya da reaktör taşıyan parçalar hiç birleştirilmez (nesneye özgü tanıtıcı başvuruları). XDATA'sı birebir aynı olan parçalar birleşir; korunan (çizim sırasında ilk) polyline UID'sini ve XDATA'sını taşır, silinen parçanın UID'si sona erer (AutoCAD JOIN gibi).
- Ters yönlü parçalar bulge'ın işareti ve genişlikler ters çevrilerek eklenir. Halka oluşursa polyline kapatılır.
- Zincirde polyline bulunmalıdır. "Zincirdeki LINE/ARC da polyline'a katılsın" açıksa LINE ve ARC da zincire katılır.
- Birleşim noktalarında eş doğrultulu köşeler OVERKILL polyline iyileştirmesiyle sadeleşir.

### PURGE ayrıntıları
Kullanılmayan katman, blok, yazı stili ve çizgi tipi tanımları silinir. Kullanım bir erişilebilirlik taramasıyla belirlenir; taranan yerler şunlardır:
- model nesneleri
- paftalar ve görünüm pencereleri
- kullanılan blokların içi (iç içe, büyük-küçük harf duyarsız)
- öznitelikler
- ölçü stillerinin yazı stilleri
- katmanların çizgi tipleri
- karmaşık çizgi tiplerindeki yazı stilleri
- XREF ve sayım tablosu blokları

**Hiçbir zaman silinmeyenler:**
- `0` ve `DEFPOINTS` katmanları ile geçerli katman
- `STANDARD` yazı stili
- `CONTINUOUS`, `BYLAYER`, `BYBLOCK` ve yerleşik çizgi tipleri
- şekil (shape) stilleri
- XREF'e bağlı (`|` içeren) adlar ve XREF blokları (yukarıdaki `isXrefBlock` ölçütü)
- `*Model_Space` ve `*Paper_Space`

### Rapor
- **Önizleme tablosu:** Adım başına düzeltme sayılarını gösterir. Kilitli katmanlarda atlanan nesneler de belirtilir.
- **CSV** (`<çizim>_hijyen_<tarih>.csv`): Excel uyumludur (UTF-8 BOM, `;` ayraç, ondalık ayracı virgül). İki bölümden oluşur:
  - özet sayaçlar
  - nesne listesi: adım, düzeltme, tür, katman, ad, UID, X, Y, açıklama
- **Durum satırı:** Uygulamadan sonra kısa bir özet gösterilir.

### Baş aşağı devre numaraları (isteğe bağlı)
Eski sürümler, döndürülmüş ya da aynalanmış tesisat sembolünün devre numarasını baş aşağı yazabiliyordu. "Baş aşağı devre numaralarını okunur yap" seçilirse yazı aynı yerde 180° çevrilir. Seçenek **kapalıdır**; önizleme raporunda sayısı görünür ve tek adımda geri alınır. Kilitli katmandaki, gizli, elle hizalanmış ya da eğik düzlemdeki yazıya dokunulmaz. Blok içindeki semboller ele alınmaz.

## Varsayılanlar

| Ayar | Değer |
|---|---|
| OVERKILL toleransı | `1e-6` |
| Yok sayılan özellik | yok |
| Polyline iyileştirme | açık |
| Örtüşen | açık |
| Uç uca | kapalı (AutoCAD ile aynı) |
| Blok içi | kapalı |
| Baş aşağı devre numarası | kapalı |
| Boşluk toleransı | 0,01 mm |
| Kopuk polyline birleştirme | açık |
| LINE ve ARC birleştirme | kapalı |
| PURGE | dört tablo da açık |
| Standart | kapalı |

## Sınırlar
- **-OVERKILL seçimi:** Seçim isteminde pencereyle ya da tıklayarak seçim yoktur. Nesneleri komuttan önce seçin ya da `ALL`, `P`, `L` yazın. `A` (ilişkisellik) seçeneği kabul edilir ama etkisi yoktur.
- **Ana iş parçacığı:** OVERKILL ve hijyen ana iş parçacığında çalışır. Yüz binlerce nesnede önizleme birkaç saniye sürebilir. Büyük çizimde önce bir bölgeyi seçip çalıştırın.
- **HIJYEN kapsamı:** HIJYEN yalnız model alanında çalışır. Pafta nesneleri PURGE taramasına girer ama temizlenmez. `OVERKILL` ise paftada da çalışır.
- **Boşluk adımının kapsamı:** Bu adım yalnız uçları birbirine yapıştırır. Bir ucun başka nesnenin **ortasına** gelen boşluğu (T bağlantısı) kapatmaz; bunun için `EXTEND`, `TRIM` ya da HPGAPTOL'lu tarama kullanılır.
- **Elips ve spline:** Elips ya da spline uçları boşluk yapıştırmaya katılmaz.
- **OVERKILL'in bölme yapmaması:** OVERKILL kesişen nesneleri bölmez. Kısmen örtüşen eş doğrultulu doğruları bölmek yerine birleştirir (AutoCAD'deki gibi).
