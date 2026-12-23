# Dış referanslar: XREF paleti, XATTACH, XRELOAD / UNLOAD / DETACH / BIND, XCLIP

Dosya başvurulu resimler (IMAGE, eksik resim listesi) aynı palettedir: `docs/features/resimler.md`.

DWG/DXF dosyaları artık **gerçek dış referans** olarak bağlanır: çizime kopyalanmaz, dosyanın yolu saklanır ve içerik dosyadan okunur. DXF 2004 çıktısında AutoCAD'in tanıdığı xref bloğu yazılır (BLOCK 70 bayrağı 4/8, yol grup kodu 1). DWG/DXF açılırken dış referans blokları tanınır, dosyalar bulunup yüklenir. Önceki XATTACH, DWG/DXF'i önekli bir blok olarak çizime kopyalıyordu. Bu davranış `app.xattachLegacy` olarak yedekte durur ve ayrıştırıcı hazır değilse kullanılır.

Kod:
- `src/xref.js`: saf mantık. Yollar, içerik kurma, yükleme, UNLOAD, DETACH, BIND (ConflictPolicy), geri al adımı, DXF okuma/yazma yardımcıları.
- `src/xclip.js`: XCLIP kırpma geometrisi, XDATA kodlaması ve SPATIAL_FILTER.
- `src/ext/xref.js`: komutlar, palet, iletişim kutuları, dosya okuma, açılışta çözümleme, DXF kancaları.

Testler: `tests/xref.test.js`, `tests/xclip.test.js`.

## Komutlar

| Komut (AutoCAD) | Türkçe takma ad | İşlev |
|---|---|---|
| `XREF`, `XR`, `EXTERNALREFERENCES`, `ER` | `DISREF`, `DREF` | Dış referanslar paletini açar (sağ panel → **Dış ref.**) |
| `XATTACH`, `XA` | `DISBAGLA` | DWG/DXF dış referans ekler |
| `-XREF`, `-XR` | – | Komut satırı: `[?/Bağla(B)/Ayır(D)/Yol(P)/Boşalt(U)/Yeniden yükle(R)/Bindirme(O)/Ekle(A)] <Ekle>` |
| `XRELOAD` | `XYENILE` | Yeniden yükle |
| `XUNLOAD` | `XBOSALT` | Boşalt |
| `XDETACH` | `XAYIR` | Ayır |
| `XBIND` | `XKAT`, `XBAGLA` | Bağla iletişim kutusu |
| `XCLIP`, `XC` | `XKIRP` | Ekleme kırpma sınırı |

- Ad isteyen komutlarda virgülle birden çok ad, `*` / `?` jokeri ve `*` (tümü, varsayılan) kullanılabilir.
- VoltCAD'de `XBIND` dış referansın **tümünü** bağlar. AutoCAD'deki gibi tek tek sembol (katman/blok) bağlama yapılmaz.
- "Araçlar ▾" menüsünde **Dış referanslar — XREF paleti** ve **Dış referans kırp — XCLIP** bulunur.

### XATTACH iletişim kutusu
- **Ad**: varsayılan olarak dosya adıdır (uzantısız). Geçersiz karakterler `_` olur. Ad çakışırsa `_2`, `_3`… eklenir.
- **Yol türü**:
  - *Tam yol*.
  - *Göreli yol*: ana çizimin klasörüne göre, ör. `..\Mimari\plan.dwg`.
  - *Yol yok*: yalnız dosya adı.
  - Çizim henüz kaydedilmediyse ya da dosya başka bir sürücüdeyse göreli yol kurulamaz ve tam yol kullanılır (AutoCAD kuralı). Web sürümünde tarayıcı dosya yolunu vermez, bu yüzden yalnız dosya adı saklanır.
- **Referans türü**:
  - *Ekli (Attachment)*: bu çizim başka bir çizime referans verildiğinde, içindeki referans da görünür.
  - *Bindirme (Overlay)*: iç içe taşınmaz. Referans dosyasının içindeki bindirmeler hiç yüklenmez.
  - Varsayılan tür `XREFTYPE` sistem değişkeninden gelir.
- **Ekleme noktası**: ekranda belirtilir ya da X, Y olarak girilir. Ekranda belirtirken içeriğin sınır kutusu imleçte önizlenir ve komut satırına `X,Y` yazılabilir.
- **Ölçek** X/Y (tekdüze seçeneğiyle) ve **döndürme** (derece).
- **Birim dönüşümü**: referansın `$INSUNITS` değeri ana çizimden farklıysa ölçek çarpanı önerilir: `k = m(kaynak) / m(hedef)` (ör. mm → m için 0,001). Birimlerden biri tanımsızsa (0) çarpan 1'dir. Bu, AutoCAD'in INSUNITS ölçekleme kuralıdır.
- Aynı dosya zaten bağlıysa yeni ekleme aynı referansı kullanır (yeniden yükleme yapılmaz).
- XATTACH (dosya okuma ve iç içe referanslar dahil) tek bir geri al adımıdır.

## Dış referanslar paleti

Palette her referans için ad, durum, tür (Ekli/Bindirme) ve ekleme sayısı listelenir. İç içe referanslar üstlerinin altında `↳` ile gösterilir. Çift tıklama eklemeleri seçer ve onlara yakınlaşır. Seçili satırın **Ayrıntılar** bölümünde şunlar yer alır:
- Dosya, kayıtlı yol, yol türü ve bulunduğu (mutlak) yol.
- Boyut, yüklenme zamanı ve birim.
- Bağımlı katman ve blok sayısı, iç içe olduğu referans, varsa not (ör. "döngüsel başvuru").

**Durumlar:**
- **Yüklü**.
- **Yüklenmedi (boşaltıldı)**.
- **Bulunamadı**.
- **Yeniden yüklenmeli**: diskteki dosya değişmiştir. Bu, FNV-1a özeti karşılaştırılarak saptanır.
- **Çözülmedi**: açılışta henüz aranmamıştır.

**Düğmeler:**
- **Yeniden yükle** (XRELOAD).
- **Boşalt** (XUNLOAD).
- **Ayır** (XDETACH; onay ister).
- **Bağla…** (BIND).
- **Yol…**: kayıtlı yolu ve yol türünü düzenler.
- **Gözat…**: başka bir dosya seçip yeniden yükler.
- **Ekli yap / Bindirme yap**.
- **Seç**.
- **Yeni ekleme**: aynı referanstan bir ekleme daha.

Üst çubukta **DWG/DXF ekle…**, **Resim / PDF…**, **Tümünü yeniden yükle** ve **Durumu denetle** düğmeleri bulunur. **Durumu denetle** masaüstünde dosyaları okuyup değişenleri "Yeniden yüklenmeli" olarak işaretler.

**Altlıklar:** VoltCAD'de var olan resim ve taranmış PDF altlıkları (IMAGE, `_src`) da aynı palette dosya adına göre gruplanarak listelenir.
- Tür *Resim* ya da *PDF*'dir. Durum *Gömülü*, *Gizli (boşaltıldı)* ya da *Kısmen gizli* olabilir.
- Düğmeler: **Göster** (yeniden yükle), **Boşalt** (gizler; geri alınabilir), **Ayır** (siler), **Seç**.
- Altlıklar çizime gömülüdür. `.vcad` ile saklanır, DXF'e yazılmaz (değişmedi).

## İşlemler ve kurallar

### Veri modeli
- Dış referans, `_xref` alanı taşıyan ve bu alanda `status` (durum) bulunan bir bloktur (`isXrefBlock`).
- Eski XATTACH sürümünün (`app.xattachLegacy`) gömülü `XREF_<dosya>` blokları yalnız `_xref: {file, time}` taşır. Bunlar **sıradan blok** sayılır: içerikleri DXF'e yazılır (70 = 0), palette listelenmez, UNLOAD/DETACH/BIND uygulanmaz. Eski .vcad dosyaları bu yüzden olduğu gibi açılır ve dışa aktarılır.
- Bağımlı katmanlar `AD|KATMAN`, bağımlı bloklar `AD|BLOK` biçiminde adlandırılır. Katman `0` ve `Defpoints` önek almaz (AutoCAD gibi).
- İç içe referans (referans dosyasının içindeki XREF) ayrı bir dış referans bloğu olur. Katmanları `ALT|KATMAN` biçimindedir ve üst referansı `parents` alanında tutulur.
- Çizgi tipleri önek almaz: dosyada olup ana çizimde olmayanlar eklenir.

### Yükleme ve yeniden yükleme
- İçerik dosyanın model alanıdır. Kâğıt alanı ve VIEWPORT alınmaz.
- Taban noktası dosyanın `$INSBASE` değeridir. Okunamazsa 0,0 alınır.
- Yeniden yüklemede eski bağımlı bloklar atılır, yenileri kurulur. Dosyadan kalkan bağımlı katmanlar ana çizimde kullanılmıyorsa silinir.
- `VISRETAIN`:
  - 1 (varsayılan): önceden var olan bağımlı katmanların ana çizimdeki renk, açık/kapalı, dondurma, kilit, çizgi tipi, kalınlık ve saydamlık ayarları korunur.
  - 0: bu ayarlar dosyadaki değerlere döner.
  - `$VISRETAIN` DXF başlığına yazılır.

### Dosya arama sırası (AutoCAD gibi)
1. Kayıtlı tam yol, ya da göreli yolun ana çizim klasörüne göre çözülmüş hali.
2. Ana çizim klasöründe dosya adı.
3. En son bulunduğu yol.

İç içe referanslar üst referans dosyasının klasörüne göre aranır. Döngüsel başvuru (A → B → A) ve 8'den derin iç içelik yüklenmez; bunlar "Bulunamadı" durumunda nedeniyle birlikte gösterilir.

### Masaüstü (Electron) güvenlik modeli
Mevcut `open-path` köprüsü kullanılır; yeni IPC eklenmedi. Bu köprü yalnız kullanıcının daha önce pencereden seçtiği, açtığı ya da kaydettiği **güvenilir** yolları okur.
- XATTACH ile seçilen dosya otomatik olarak güvenilir olur. Sonraki açılışlarda ve XRELOAD'da diskten okunur.
- Başka birinin çiziminden gelen ve hiç seçilmemiş bir yol "Bulunamadı" görünür. Bu durumda **Gözat…** ile dosyayı bir kez seçmek yeterlidir.

### Web sürümü
Tarayıcı diske erişemez.
- Açılışta referans dosyaları bulunamaz. Paletten **Yeniden yükle** dosya seçtirir ("yeniden seçim").
- Aynı oturumda okunan dosyalar bellekte tutulur. Boşaltılan referansı yeniden yüklemek ve aynı oturumda açılan DXF'teki referansları çözmek için bu kopya kullanılır.

### Açılış
- **DWG/DXF**: xref blokları tanınır (libredwg `BLOCK_HEADER.flag & 4`, `xref_pname`, bindirme bayrağı 8). İçeriği boş olanlar "Çözülmedi" durumundadır. Masaüstünde bulunup **geri al kaydı oluşturmadan ve "değişti" işareti koymadan** yüklenir.
- **.vcad**: referans içeriği, yolu, durumu, bağımlı katmanlar ve XCLIP dosyada saklıdır. Masaüstünde açılışta dosya özetleri karşılaştırılır; değişen referans "Yeniden yüklenmeli" olur ve uyarı verilir.

### UNLOAD (Boşalt)
- İçerik, bağımlı katmanlar ve bloklar kaldırılır. Eklemeler, yol ve tür kalır.
- Katman durumları `_xref.saved` alanında saklanır ve yeniden yüklemede VISRETAIN'e göre geri gelir.
- Yalnız bu referansa ait iç içe referanslar da boşaltılır.
- Boşaltılmış durum DXF'te eklemenin VOLTCAD XDATA'sında (`xrefst=U`) taşınır. Bu yüzden açılışta otomatik yüklenmez. AutoCAD'de bunun DXF karşılığı yoktur.

### DETACH (Ayır)
Şunların hepsi kaldırılır:
- Referans bloğu ve model ile paftalardaki tüm eklemeleri.
- Sıradan blokların içindeki eklemeleri.
- Bağımlı katmanlar ve bloklar. Ana çizimde nesne taşıyan katman kalır.
- Başka yerde kullanılmayan iç içe referanslar.

Açık (düzenlenmiş) paftalardaki eklemelerin silinmesi o paftanın kendi geri al yığınına yazılır ve model adımına bağlanır (`multicommit.js` `commitAcross`): modelde geri al / yinele, referans tanımıyla birlikte pafta eklemelerini de geri getirir / yeniden siler.

İç içe referans tek başına ayrılamaz; üst referans ayrılmalı ya da bağlanmalıdır (AutoCAD kuralı).

### BIND (Bağla)
Referans dosyadan koparılıp çizimin kalıcı parçası olur. Blok adı aynı kalır, `_xref` kalkar. İç içe referanslar önce bağlanır. Boşaltılmış ya da çözülmemiş referans bağlanamaz. "Yeniden yüklenmeli" ya da "Bulunamadı" durumundaki referans, içeriği bellekteyse bağlanabilir.

**Bağlama türleri:**
- *Bağla (Bind)*: `AD|X` → `AD$0$X`.
- *Ekle (Insert)*: `AD|X` → `X` (sıradan blok ekler gibi).

**Ad çakışma politikası:** ezdxf `xref.ConflictPolicy`'den uyarlanmıştır (ezdxf, `src/ezdxf/xref.py`, MIT). Kod kopyalanmadı, yalnız kural tanımları alındı.
- `KEEP`: aynı adlı kaynak varsa mevcut olan kullanılır (katman ayarları ve blok tanımı ana çizimden gelir). *Ekle* türünün varsayılanıdır.
- `XREF_PREFIX`: her zaman `AD$N$X` olur. N, benzersiz ad bulunana dek 0, 1, 2… artar. *Bağla* türünün varsayılanıdır.
- `NUM_PREFIX`: yalnız çakışmada `$N$X` olur.
- Anonim bloklar (`*D`, `*U`…) yeni bir benzersiz anonim ad alır.

Ana çizimde bağımlı katmanda kalmış nesneler de (ör. patlatılmış referans) yeni adlara taşınır.

Tüm işlemler (XATTACH, yeniden yükleme, boşaltma, ayırma, bağlama, yol ve tür değişikliği) **tek geri al adımıdır**. İşlemden önceki ve sonraki tablo kopyaları karşılaştırılır; geri al / yinele kancası **yalnız işlemin dokunduğu** blokları, katmanları ve pafta listelerini geri yazar, etkilenen eklemeler yeniden çizilir. Böylece işlemden sonra geri al kaydı olmadan yapılan blok değişiklikleri (BLOCK komutu, sembol ekleme) ve katman özellik değişiklikleri (renk, aç/kapa, dondur) geri al / yinele sırasında silinmez. Yeniden eklenen blok/katmanların tablodaki sırası korunur.

### Kayıt yolu
Masaüstünde DXF farklı bir klasöre kaydedilince göreli yollar yeni konuma göre yeniden hesaplanır ve dosya yeniden yazılır (`registerSavePathHook`).

## XCLIP (kırpma sınırı)

Herhangi bir blok veya dış referans eklemesine uygulanır. Önceden seçim varsa tüm seçili eklemelere uygulanır; seçim yoksa eklemeye tıklanır.

**İstem:** `XCLIP [AÇ(ON)/KAPAT(OFF)/Sil(D)/çoklu çizgi Üret(P)/Yeni sınır(N)] <Yeni sınır>`
- `ON` / `OFF`: sınır saklanır, kırpma açılır ya da kapanır.
- `D`: sınırı siler.
- `P`: sınırı ana çizimde kapalı LWPOLYLINE olarak üretir.
- `N` (yeni sınır): eski sınır varsa önce `Eski sınır silinsin mi? [Evet(E)/Hayır(H)] <Evet>` sorulur. Ardından `[Polyline seç(S)/Çokgen(P)/Dikdörtgen(R)/Ters kırp(I)] <Dikdörtgen>`:
  - `R`: iki köşe.
  - `P`: noktalar girilir, Enter ile bitirilir, `U` son noktayı geri alır.
  - `S`: kapalı polyline ya da daire seçilir (yaylar noktalara açılır).
  - `I`: ters mod. Sınırın **içi** gizlenir.
- `Clipdepth` 2B çizimde uygulanmaz.

**Saklama:**
- Sınır, eklemenin **blok koordinatlarında** saklanır (`INSERT._xclip.pts`). Bu yüzden ekleme taşınınca, döndürülünce, ölçeklenince ya da aynalanınca sınır da onunla gider. Dönüşüm geometry.js ile aynıdır: `M = T(ekleme) · R(açı) · S(xs, ys) · T(−taban)`. Sınır `M⁻¹` ile blok koordinatına çevrilir.
- `XCLIPFRAME`: 0 çerçeve yok, 1 ve 2 çerçeve görünür.

**Algoritmalar:**
- **Çizgiler**: her doğru parçası sınır kenarlarıyla kesiştirilip t parametrelerinden alt parçalara bölünür. Her alt parçanın orta noktası çift-tek (even-odd) ışın testiyle sınanır. İçbükey sınırlarda da doğrudur; karmaşıklık O(parça × kenar).
- **Dolgu ve tarama**: Sutherland–Hodgman çokgen kırpması kullanılır (Sutherland & Hodgman, "Reentrant polygon clipping", CACM 17(1), 1974). Dışbükey sınırda kesindir. Ters modda kesişim, çift-tek dolgu kuralıyla delik halkası olarak eklenir.
- **Yazı ve resim**: dayanak noktası (yazı) ya da merkez (resim) sınır içindeyse bütün olarak tutulur.

**DXF:**
- Sınır VOLTCAD XDATA'sında `xclip0…xclip15` parçaları olarak saklanır (`CLIP_MAX_CHUNKS = 16`). Her parça ≤ 240 karakterdir (toplam 3840); köşe sayısı doğrulanır ve yaklaşık 150 köşeye kadar sığar (ör. Polyline seç ile daire: 97 köşe).
- Daha uzun sınırda XCLIP komutu uyarı verir: DXF'te yalnız SPATIAL_FILTER yazılır ve VoltCAD sınırı geri okumaz (.vcad'de korunur).
- AutoCAD/BricsCAD için eklemenin uzantı sözlüğüne `ACAD_FILTER` → `SPATIAL` → `SPATIAL_FILTER` yazılır. İçeriği:
  - 70 köşe sayısı (eksene paralel dikdörtgende 2 köşe), 10/20 köşeler.
  - 210 normal, 11 başlangıç, 71/72/73 bayrakları.
  - İki 4×3 matris (40 ×12, sütun öncelikli): eklemenin ters dönüşümü ve birim sınır dönüşümü.
  - CLASSES bölümüne `SPATIAL_FILTER` kaydı eklenir.
- Kırpma kapalıysa (OFF) ya da ters moddaysa SPATIAL_FILTER yazılmaz; AutoCAD'de ekleme kırpılmamış görünür. Ters mod ve OFF yalnız VoltCAD XDATA'sında korunur (AutoCAD ters kırpma için ayrı XRECORD ister).
- Kırpma kodu ezdxf `xclip` (MIT) veri modeliyle karşılaştırılarak yazıldı; kod kopyalanmadı.

## DXF 2004 yazımı

- Xref bloğu:
  - BLOCK `70` = 4 (bindirmede 4 + 8 = 12), grup kodu `1` = kayıtlı yol.
  - BLOCK/ENDBLK arasında varlık yazılmaz; AutoCAD içeriği dosyadan okur.
  - Bağımlı bloklar (`AD|BLOK`) yazılmaz.
- Bağımlı katmanlar LAYER `70` bayrağına 16 (dış referansa bağımlı) + 32 (çözülmüş) eklenerek yazılır. Böylece `|` içeren adlar AutoCAD'de geçerlidir.
- `$VISRETAIN` başlığı sistem değişkeninden yazılır.
- Yeni ext-api kancaları (`// ---- d2/xref ----` bloğu):
  - `registerBlockWriteHook((b, ad, doc) => {flags, path, noEntities})`: dxf2004 BLOCK başlığı.
  - `registerPrimFilter((e, prims, doc) => prims)`: `document._build` sonrası ilkel süzgeci (XCLIP).

## Sistem değişkenleri

| Değişken | Değer | Açıklama |
|---|---|---|
| `VISRETAIN` | 1 | 1: bağımlı katman ayarları ana çizimde korunur; 0: yeniden yüklemede dosyadan alınır |
| `XCLIPFRAME` | 2 | 0: çerçeve gizli; 1/2: görünür (VoltCAD'de 2 de çizdirilir) |
| `XREFTYPE` | 0 | XATTACH varsayılanı: 0 Ekli, 1 Bindirme |

## Sınırlar

- **Paftalar**: XATTACH yalnız Model sekmesinde çalışır. Paftalardaki mevcut xref eklemeleri sayılır, çizilir ve DETACH ile silinir.
- **Kırpma**:
  - Yazı geometrik olarak kırpılmaz; dayanak noktasına göre tutulur ya da atılır.
  - İçbükey sınırda dolgu kırpması yaklaşıktır.
  - Yalnız üst düzey eklemenin kırpması uygulanır; blok içindeki kırpılmış eklemelerin kırpması uygulanmaz.
  - AutoCAD'de oluşturulmuş SPATIAL_FILTER okunmaz (VoltCAD'in kendi XDATA'sı okunur).
  - `XCLIPFRAME=2` çizdirmede de görünür.
- **Semboller**: çizgi tipleri ve yazı stilleri `AD|` öneki almaz. `XBIND` ile tek tek sembol bağlama yoktur.
- **Patlatma**: xref eklemesi `EXPLODE` ile patlatılabilir (AutoCAD izin vermez). Bu durumda nesneler bağımlı katmanlarda kalır; BIND bu katmanları da taşır.
- **Paletteki yeniden adlandırma** (AutoCAD'de xref adını değiştirme) ve **DGN/NWD/nokta bulutu** referansları yoktur.
- **Web**: diske erişim olmadığından yol yalnız dosya adıdır. Yeniden yükleme dosyanın yeniden seçilmesini ister.
