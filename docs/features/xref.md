# Dış referanslar: XREF paleti, XATTACH, XRELOAD / UNLOAD / DETACH / BIND, XCLIP

Dosya başvurulu resimler (IMAGE, eksik resim listesi) aynı palettedir: `docs/features/resimler.md`.

DWG/DXF dosyaları artık **gerçek dış referans** olarak bağlanır: çizime kopyalanmaz, dosyanın yolu saklanır ve içerik dosyadan okunur. DXF 2004 çıktısında AutoCAD'in tanıdığı xref bloğu yazılır (BLOCK 70 bayrağı 4/8, yol grup kodu 1). DWG/DXF açılırken dış referans blokları tanınır, dosyalar bulunup yüklenir. Önceki XATTACH, DWG/DXF'i önekli bir blok olarak çizime kopyalıyordu. Bu davranış `app.xattachLegacy` olarak yedekte durur ve ayrıştırıcı hazır değilse kullanılır.

Kod:
- `src/xref.js`: saf mantık. Yollar, içerik kurma, yükleme, UNLOAD, DETACH, BIND (ConflictPolicy), geri al adımı, DXF okuma/yazma yardımcıları.
- `src/xclip.js`: XCLIP kırpma geometrisi, XDATA kodlaması ve SPATIAL_FILTER.
- `src/xrefsym.js`: yeniden adlandırma ve XBIND (tek tek sembol).
- `src/ext/xrefdlg.js`: XBIND, XRENAME, XOPEN, REFEDIT / REFCLOSE ve eksik dosya arama arayüzü.
- `electron/ipc/xrefs.cjs`: masaüstünde dış referans dosyası okuma ve klasörde arama (yalnız okuma).
- `src/ext/xref.js`: komutlar, palet, iletişim kutuları, dosya okuma, açılışta çözümleme, DXF kancaları.

Testler: `tests/xref.test.js`, `tests/xclip.test.js`, `tests/xref-r5.test.js`, `tests/xref-r5-yama.test.js`, `tests/xref-r5-inceleme.test.js`, `tests/xref-r5-inceleme2.test.js`, `tests/xref-r5-inceleme3.test.js`.

## Komutlar

| Komut (AutoCAD) | Türkçe takma ad | İşlev |
|---|---|---|
| `XREF`, `XR`, `EXTERNALREFERENCES`, `ER` | `DISREF`, `DREF` | Dış referanslar paletini açar (sağ panel → **Dış ref.**) |
| `XATTACH`, `XA` | `DISBAGLA` | DWG/DXF dış referans ekler |
| `-XREF`, `-XR` | – | Komut satırı: `[?/Bağla(B)/Ayır(D)/Yol(P)/Boşalt(U)/Yeniden yükle(R)/Bindirme(O)/Ekle(A)] <Ekle>` |
| `XRELOAD` | `XYENILE` | Yeniden yükle |
| `XUNLOAD` | `XBOSALT` | Boşalt |
| `XDETACH` | `XAYIR` | Ayır |
| `XKAT`, `XBAGLA` | – | Referansın tümünü bağla (iletişim kutusu; paletteki **Bağla…**) |
| `XBIND`, `XB` / `-XBIND`, `-XB` | `XSEMBOL` | Seçilen bağımlı sembolleri çizime ekle (pencere / komut satırı) |
| `XRENAME` | `XADLANDIR` | Referansın adını değiştir |
| `XOPEN` | `XAC` | Referans dosyasını yeni sekmede aç |
| `REFEDIT` / `REFCLOSE` | `REFDUZENLE` / `REFKAPAT` | Bloğu yerinde düzenle (BEDIT oturumu) ve kaydet / vazgeç; dış referansta dosyasını açmayı önerir |
| `XCLIP`, `XC` | `XKIRP` | Ekleme kırpma sınırı |

- Ad isteyen komutlarda virgülle birden çok ad, `*` / `?` jokeri ve `*` (tümü, varsayılan) kullanılabilir.
- `XBIND` seçilen `AD|X` sembolünü `AD$0$X` adıyla çizimin kendi sembolü yapar; referans bağlı kalır. Bloğun kullandığı katman, çizgi tipi, yazı stili ve iç içe bloklar da birlikte gelir. Eklenen blok ve çizgi tipi, çizimde henüz kullanılmasa da DXF'e yazılır. (Önceki sürümde `XBIND` tüm referansı bağlardı; bunun için `XKAT` ya da paletteki **Bağla…** kullanılır.)
- `XRENAME` blok adını, bütün eklemeleri (model, paftalar, bloklar) ve bağımlı sembolleri birlikte değiştirir; dosya yolu değişmez. Pencere katman ayarları da yeni ada geçer. İç içe referansın adı değiştirilemez (üst dosyadan gelir).
- Dış referans eklemesi `EXPLODE` ile patlatılamaz (AutoCAD gibi); önce bağlanır.
- `XOPEN` ile açılan dosya değiştirilip bu çizime dönülünce (masaüstü) yalnız o dosya denetlenir ve değiştiyse uyarı verilir.
- **Ekle** menüsünde dış referans komutları (`XREF` paleti, `XATTACH`, `XCLIP`, `XBIND`, `XOPEN`) bulunur.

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
- **Ad…** (XRENAME) ve **Aç** (XOPEN).
- **Yol…**: kayıtlı yolu ve yol türünü düzenler. Yeni yol başka bir dosyayı gösteriyorsa o dosya yüklenir (masaüstü); bulunamazsa eski dosya yerine geçmez, durum "Bulunamadı" olur ve çizimdeki içerik kalır.
- **Gözat…**: başka bir dosya seçip yeniden yükler.
- **Ekli yap / Bindirme yap**.
- **Seç**.
- **Yeni ekleme**: aynı referanstan bir ekleme daha.

Eksik referans varsa üst çubukta **Eksik dosyaları klasörde ara…** görünür. Masaüstünde klasör seçilir, alt klasörleriyle taranır (8 düzey, 60 000 girdi, 15 sn; bağlar izlenmez) ve kayıtlı yola en çok benzeyen dosya bağlanır; yeni yol ve gelen içerik tek geri al adımıdır. Eşit uygunlukta birden çok dosya varsa seçilmez, adları bildirilir. Web'de dosyalar topluca seçtirilir. Klasör sonraki açılışlarda da aranır.

Üst çubukta **DWG/DXF ekle…**, **Resim / PDF…**, **Tümünü yeniden yükle** ve **Durumu denetle** düğmeleri bulunur. **Durumu denetle** masaüstünde dosyaları okuyup değişenleri "Yeniden yüklenmeli" olarak işaretler.

**Altlıklar:** VoltCAD'de var olan resim ve taranmış PDF altlıkları (IMAGE) da aynı palette dosya adına göre gruplanarak listelenir.
- Tür *Resim* ya da *PDF*'dir. Durum *Gömülü*, *Gizli (boşaltıldı)* ya da *Kısmen gizli* olabilir.
- Düğmeler: **Göster** (yeniden yükle), **Boşalt** (gizler; geri alınabilir), **Ayır** (siler), **Seç**.
- Altlıklar çizime gömülüdür. `.vcad` ile saklanır, DXF'e yazılmaz (değişmedi).

## İşlemler ve kurallar

### Veri modeli
- Dış referans, `_xref` alanı taşıyan ve bu alanda `status` (durum) bulunan bir bloktur (`isXrefBlock`).
- Eski XATTACH sürümünün gömülü `XREF_<dosya>` blokları dış referans sayılmaz (`app.xattachLegacy`). Bunlar **sıradan blok** sayılır: içerikleri DXF'e yazılır (70 = 0), palette listelenmez, UNLOAD/DETACH/BIND uygulanmaz. Eski .vcad dosyaları bu yüzden olduğu gibi açılır ve dışa aktarılır.
- Bağımlı katmanlar `AD|KATMAN`, bağımlı bloklar `AD|BLOK` biçiminde adlandırılır. Katman `0` ve `Defpoints` önek almaz (AutoCAD gibi).
- İç içe referans (referans dosyasının içindeki XREF) ayrı bir dış referans bloğu olur. Katmanları `ALT|KATMAN` biçimindedir ve üst referansı `parents` alanında tutulur.
- Çizgi tipleri ve yazı stilleri de `AD|X` olur (`BYLAYER`, `BYBLOCK`, `CONTINUOUS` dışında), böylece aynı adlı farklı tanımlar karışmaz. LTYPE ve STYLE kayıtları DXF'te 16 + 32 bayrağıyla yazılır. Bağımlı katman, çizgi tipi ve stiller özellik listelerinde sunulmaz; bağımlı katman ve çizgi tipi geçerli yapılamaz (AutoCAD gibi).
- Aynı adlı ama farklı klasördeki iki iç içe dosya ayrı referans olur; iki referansın ortak iç içe dosyası bir kez yüklenir.

### Yükleme ve yeniden yükleme
- İçerik dosyanın model alanıdır. Kâğıt alanı ve VIEWPORT alınmaz.
- Taban noktası dosyanın `$INSBASE` değeridir; iç içe referansta ve yeniden yüklemede de dosyadan alınır. Okunamazsa önceki değer, o da yoksa 0,0 kullanılır.
- Yeniden yüklemede eski bağımlı bloklar atılır, yenileri kurulur. Dosyadan kalkan bağımlı katmanlar ana çizimde kullanılmıyorsa silinir.
- Üst referans yeniden yüklenince iç içe dosyaları da yeniden okunur; okunamayan iç içe dosyanın bellekteki içeriği kalır. Üst dosyadan çıkarılmış iç içe referans çizimden de kalkar. Üst dosyada iç içe referansın yolu değişmişse yeni yoldaki dosya yüklenir; o dosya bulunamazsa eskisi yerine geçmez, durum "Bulunamadı" olur.
- `VISRETAIN`:
  - 1 (varsayılan): önceden var olan bağımlı katmanların ana çizimdeki renk, açık/kapalı, dondurma, kilit, çizgi tipi, kalınlık ve saydamlık ayarları korunur.
  - 0: bu ayarlar dosyadaki değerlere döner.
  - `$VISRETAIN` DXF başlığına yazılır.

### Dosya arama sırası (AutoCAD gibi)
1. Kayıtlı tam yol, ya da göreli yolun ana çizim klasörüne göre çözülmüş hali.
2. Ana çizim klasöründe dosya adı.
3. En son bulunduğu yol.
4. Seçilmiş arama klasörleri (masaüstü).

Yollar tam bu sırayla denenir: ana çizim klasöründe aynı adlı başka bir dosya olsa da kayıtlı yoldaki dosya yüklenir. Dosya var ama okunamıyorsa (ağ izni, boyut, biçim) neden, paletin **Not** satırında yazar.

İç içe referanslar (açılış, durum denetimi, yeniden yükleme, XOPEN) üst referans dosyasının klasörüne göre aranır. Durum denetimi bulunamayan dosyaları da bildirir ("Bulunamadı"); son yüklenen içerik ekranda kalır. Döngüsel başvuru (A → B → A) kırılır: döngüyü kuran ekleme çizilmez ve bildirilir, dosyaların kendisi yüklenir. Karşılıklı başvuran iki dosya birlikte bağlıyken yeniden yükleme de döngü kurmaz; üst dosyayla aynı adlı ama başka klasördeki dosya döngü sayılmaz. Çizim kendisine bağlanamaz. 8'den derin iç içelik yüklenmez.

### Masaüstü (Electron) güvenlik modeli
Her yol için önce `open-path` köprüsü denenir (yalnız kullanıcının seçtiği, açtığı ya da kaydettiği **güvenilir** yollar). Olmazsa `xrefs` köprüsü (`electron/ipc/xrefs.cjs`) **yalnız okur** ve resim köprüsünün kurallarını kullanır:
- Yalnız mutlak yerel yol, `.dwg` / `.dxf` uzantısı ve DWG / DXF içerik imzası; en çok 512 MB. URL, aygıt adı ve `\\?\` yolları reddedilir.
- Ağ yolu yalnız ana çizim aynı paylaşımdaysa ya da kullanıcı o klasörü seçtiyse açılır. Sembolik bağın hedefi de denetlenir.
- Okunan yol yazma için güvenilir sayılmaz. Klasör araması yalnız kullanıcının seçtiği klasörlerdedir.

Böylece başka birinin gönderdiği proje klasöründeki referanslar tek tek seçilmeden yüklenir.

### Web sürümü
Tarayıcı diske erişemez.
- Açılışta referans dosyaları bulunamaz. Paletten **Yeniden yükle** dosya seçtirir ("yeniden seçim").
- Aynı oturumda okunan dosyalar **çizim başına** bellekte tutulur; aynı adlı iki farklı dosya sekmeler arasında karışmaz. Yeniden açılan çizimde içerik özeti ya da ana çizim adı eşleşen kopya kullanılır, belirsizse dosya sorulur. Boşaltılan referansı yeniden yüklemek ve aynı oturumda açılan DXF'teki referansları çözmek için bu kopya kullanılır.

### Açılış
- **DWG/DXF**: dosyadaki dış referanslar tanınır. <!-- geliştirici -->xref blokları tanınır (libredwg `BLOCK_HEADER.flag & 4`, `xref_pname`, bindirme bayrağı 8).<!-- /geliştirici --> İçeriği boş olanlar "Çözülmedi" durumundadır. Masaüstünde bulunup **geri al kaydı oluşturmadan ve "değişti" işareti koymadan** yüklenir.
- **.vcad**: referans içeriği, yolu, durumu, bağımlı katmanlar ve XCLIP dosyada saklıdır. Masaüstünde açılışta dosya özetleri karşılaştırılır; değişen referans "Yeniden yüklenmeli" olur ve uyarı verilir.

### UNLOAD (Boşalt)
- İçerik, bağımlı katmanlar ve bloklar kaldırılır. Eklemeler, yol ve tür kalır.
- Katman durumları saklanır ve yeniden yüklemede VISRETAIN'e göre geri gelir.
- Yalnız bu referansa ait iç içe referanslar da boşaltılır.
- Boşaltılmış durum DXF'te eklemenin VOLTCAD XDATA'sında (`xrefst=U`) taşınır. Bu yüzden açılışta otomatik yüklenmez; hiçbir yerden gösterilmeyen (boşaltılanın iç içe referansı olabilecek) referans da üstü yeniden yüklenene kadar "Çözülmedi" durumunda bekler. Saklanan katman durumları (VISRETAIN) LAYER tablosuna yazılır ve sonraki açılışta yeniden yüklemede geri gelir. AutoCAD'de bunun DXF karşılığı yoktur.

### DETACH (Ayır)
Şunların hepsi kaldırılır:
- Referans bloğu ve model ile paftalardaki tüm eklemeleri.
- Sıradan blokların içindeki eklemeleri.
- Bağımlı katmanlar ve bloklar. Ana çizimdeki nesnelerin kullandığı bağımlı katman, çizgi tipi ve yazı stili `AD$0$X` adıyla çizimin kendi sembolü olur (referanssız `AD|X` geçerli bir ad değildir).
- Başka yerde kullanılmayan iç içe referanslar.

Açık (düzenlenmiş) paftalardaki eklemelerin silinmesi o paftanın kendi geri al yığınına yazılır ve model adımına bağlanır (`multicommit.js` `commitAcross`): modelde geri al / yinele, referans tanımıyla birlikte pafta eklemelerini de geri getirir / yeniden siler.

Birden çok ad (ya da `*`) verilince üst referanslar iç içe olanlardan önce işlenir; bağlamada da öyledir.

İç içe referans tek başına ayrılamaz; üst referans ayrılmalı ya da bağlanmalıdır (AutoCAD kuralı).

### BIND (Bağla)
Referans dosyadan koparılıp çizimin kalıcı parçası olur. Blok adı aynı kalır, dış referans bağı kalkar. İç içe referanslar önce bağlanır. Boşaltılmış ya da çözülmemiş referans bağlanamaz. "Yeniden yüklenmeli" ya da "Bulunamadı" durumundaki referans, içeriği bellekteyse bağlanabilir. Bağlanan blok ve çizgi tipleri, çizimde kullanılmasa da DXF'e yazılır.

**Bağlama türleri:**
- *Bağla (Bind)*: `AD|X` → `AD$0$X`.
- *Ekle (Insert)*: `AD|X` → `X` (sıradan blok ekler gibi).

<!-- geliştirici -->**Ad çakışma politikası:** ezdxf `xref.ConflictPolicy`'den uyarlanmıştır (ezdxf, `src/ezdxf/xref.py`, MIT). Kod kopyalanmadı, yalnız kural tanımları alındı.<!-- /geliştirici --> **Aynı adlı tanım varsa:**
- `KEEP`: aynı adlı kaynak varsa mevcut olan kullanılır (katman ayarları ve blok tanımı ana çizimden gelir). *Ekle* türünün varsayılanıdır. Mevcut blok bağlanan referansın kendisiyse ya da onu içeriyorsa kullanılmaz (blok kendini içerirdi); iç blok `AD$0$X` olur.
- `XREF_PREFIX`: her zaman `AD$N$X` olur. N, benzersiz ad bulunana dek 0, 1, 2… artar. *Bağla* türünün varsayılanıdır.
- `NUM_PREFIX`: yalnız çakışmada `$N$X` olur.
- Anonim bloklar (`*D`, `*U`…) yeni bir benzersiz anonim ad alır.

Ana çizimde bağımlı katmanda kalmış nesneler de (ör. patlatılmış referans) yeni adlara taşınır.

Tüm işlemler (XATTACH, yeniden yükleme, boşaltma, ayırma, bağlama, yol ve tür değişikliği) **tek geri al adımıdır**. İşlemden önceki ve sonraki tablo kopyaları karşılaştırılır; geri al / yinele **yalnız işlemin dokunduğu** blokları, katmanları ve pafta listelerini geri yazar, etkilenen eklemeler yeniden çizilir. Böylece işlemden sonra geri al kaydı olmadan yapılan blok değişiklikleri (BLOCK komutu, sembol ekleme) ve katman özellik değişiklikleri (renk, aç/kapa, dondur) geri al / yinele sırasında silinmez. Yeniden eklenen blok/katmanların tablodaki sırası korunur.

### Kayıt yolu
Masaüstünde DXF farklı bir klasöre kaydedilince göreli yollar (boşaltılmış referanslarınki dahil) yeni konuma göre yeniden hesaplanır ve dosya yeniden yazılır (`registerSavePathHook`). R12 ve `.vcad` kaydında da böyledir. **Dışa aktar** ile başka klasöre yazılan kopyada göreli yollar değişmez.

## XCLIP (kırpma sınırı)

Herhangi bir blok veya dış referans eklemesine uygulanır. Önceden seçim varsa tüm seçili eklemelere uygulanır; seçim yoksa eklemeye tıklanır.

**İstem:** `XCLIP [AÇ(ON)/KAPAT(OFF)/Sil(D)/çoklu çizgi Üret(P)/Yeni sınır(N)] <Yeni sınır>`
- `ON` / `OFF`: sınır saklanır, kırpma açılır ya da kapanır.
- `D`: sınırı siler.
- `P`: sınırı ana çizimde kapalı LWPOLYLINE olarak üretir.
- `N` (yeni sınır): eski sınır varsa önce `Eski sınır silinsin mi? [Evet(E)/Hayır(H)] <Evet>` sorulur. Ardından `[Polyline seç(S)/Çokgen(P)/Dikdörtgen(R)/Ters kırp(I)] <Dikdörtgen>`:
  - `R`: iki köşe.
  - `P`: noktalar girilir, Enter ile bitirilir, `U` son noktayı geri alır.
  - `S`: polyline ya da daire seçilir (açık polyline'ın uçları birleştirilir; yaylar noktalara açılır).
  - `I`: ters mod. Sınırın **içi** gizlenir.
- `Clipdepth` 2B çizimde uygulanmaz.

**Saklama:**
- Sınır, eklemenin **blok koordinatlarında** saklanır (`INSERT._xclip.pts`). Bu yüzden ekleme taşınınca, döndürülünce, ölçeklenince ya da aynalanınca sınır da onunla gider. Dönüşüm <!-- geliştirici -->geometry.js ile aynıdır: <!-- /geliştirici -->`M = T(ekleme) · R(açı) · S(xs, ys) · T(−taban)`; ters ekstrüzyonda (0,0,−1) X aynalanır. Sınır `M⁻¹` ile blok koordinatına çevrilir.
- `XCLIPFRAME`: 0 çerçeve yok; 1 ekranda ve çıktıda görünür; 2 yalnız ekranda görünür (AutoCAD gibi).

**Algoritmalar:**
- **Çizgiler**: her doğru parçası sınır kenarlarıyla kesiştirilip t parametrelerinden alt parçalara bölünür. Her alt parçanın orta noktası çift-tek (even-odd) ışın testiyle sınanır. İçbükey sınırlarda da doğrudur; karmaşıklık O(parça × kenar).
- **Dolgu ve tarama**: Sutherland–Hodgman çokgen kırpması kullanılır (Sutherland & Hodgman, "Reentrant polygon clipping", CACM 17(1), 1974). İçbükey sınır önce kulak kesme (ear clipping) ile üçgenlere ayrılır. Ters modda kesişim, çift-tek dolgu kuralıyla delik halkası olarak eklenir.
- **Resim** gerçekten kırpılır. **Yazı**: dayanak noktası sınır içindeyse bütün olarak tutulur.
- **İç içe eklemeler**: blok ya da referans içindeki kırpılmış eklemenin kendi sınırı da uygulanır.

**DXF:**
- Sınır VOLTCAD XDATA'sında `xclip0…xclip15` parçaları olarak saklanır (`CLIP_MAX_CHUNKS = 16`). Her parça ≤ 240 karakterdir (toplam 3840); köşe sayısı doğrulanır ve yaklaşık 150 köşeye kadar sığar (ör. Polyline seç ile daire: 97 köşe).
- Daha uzun sınır SPATIAL_FILTER'dan geri okunur.
- AutoCAD/BricsCAD için eklemenin uzantı sözlüğüne `ACAD_FILTER` → `SPATIAL` → `SPATIAL_FILTER` yazılır. İçeriği:
  - 70 köşe sayısı (eksene paralel dikdörtgende 2 köşe), 10/20 köşeler.
  - 210 normal, 11 başlangıç, 71/72/73 bayrakları.
  - İki 3×4 matris (40 ×12, satır öncelikli). Köşeler blok koordinatında yazıldığından ikisi de birimdir.
  - CLASSES bölümüne `SPATIAL_FILTER` kaydı eklenir.
- OFF 71 = 0 olarak yazılır. Ters kırpma, içeriği aşan dış dikdörtgen + köprü + delikten oluşan tek çokgen olarak yazılır (köprü deliğin en soldaki köşesine gider, kenarlarını kesmez).
- AutoCAD'in SPATIAL_FILTER'ı DXF ve DWG'den okunur (dikdörtgen, çokgen, OFF, iki matris). VoltCAD XDATA'sı ile dosyadaki sınır farklıysa (başka programda değiştirilmiş) dosyadaki geçerlidir. AutoCAD'in ters kırpması dış çerçeveli çokgen olarak gelir: görünüm aynıdır, "ters" bilgisi taşınmaz.
- Eklemenin yabancı uzantı sözlüğü girdileri korunur; silinen kırpma kaynak yamasında da silinir.
<!-- geliştirici -->- Kırpma kodu ezdxf `xclip` (MIT) veri modeliyle karşılaştırılarak yazıldı; kod kopyalanmadı.<!-- /geliştirici -->

## DXF 2004 yazımı

- Xref bloğu:
  - BLOCK `70` = 4 (bindirmede 4 + 8 = 12), grup kodu `1` = kayıtlı yol.
  - BLOCK/ENDBLK arasında varlık yazılmaz; AutoCAD içeriği dosyadan okur.
  - Bağımlı bloklar (`AD|BLOK`) yazılmaz.
  - Bütün eklemeleri silinmiş referans da yazılır; referansı yalnız XDETACH kaldırır.
- Bağımlı katmanlar LAYER `70` bayrağına 16 (dış referansa bağımlı) + 32 (çözülmüş) eklenerek yazılır. Böylece `|` içeren adlar AutoCAD'de geçerlidir.
- `$VISRETAIN` başlığı sistem değişkeninden yazılır.
- <!-- geliştirici -->Yeni ext-api kancaları (`// ---- d2/xref ----` bloğu):<!-- /geliştirici -->
  - `registerBlockWriteHook((b, ad, doc) => {flags, path, noEntities})`: dxf2004 BLOCK başlığı.
  - `registerPrimFilter((e, prims, doc) => prims)`: `document._build` sonrası ilkel süzgeci (XCLIP).

DXF R12 kaydı da dış referansı bayrağı ve yoluyla, içeriksiz yazar; yüklü içeriğin dosyaya girmediği kaydetmeden önce söylenir. R12 dosyasındaki referans yolu okunur. Yeniden yüklenen dosyanın birimi değişmişse ekleme ölçeği aynı kalır ve gereken çarpan bildirilir.

## Sistem değişkenleri

| Değişken | Değer | Açıklama |
|---|---|---|
| `VISRETAIN` | 1 | 1: bağımlı katman ayarları ana çizimde korunur; 0: yeniden yüklemede dosyadan alınır |
| `XCLIPFRAME` | 2 | 0: çerçeve gizli; 1: ekranda ve çıktıda; 2: yalnız ekranda |
| `XREFTYPE` | 0 | XATTACH varsayılanı: 0 Ekli, 1 Bindirme |

## Sınırlar

- **Doğrulama**: SPATIAL_FILTER, `|` önekli LTYPE / STYLE kayıtları ve ters kırpma çokgeni AutoCAD'de açılarak sınanmadı; VoltCAD + LibreDWG gidiş-dönüşüyle sınandı.
- **Kırpma**: yazı geometrik olarak kırpılmaz (dayanak noktasına göre tutulur ya da atılır); ön / arka kırpma düzlemleri yok sayılır; dizi (MINSERT) eklemede sınır diziyi bütün olarak kırpar.
- **Ölçü stilleri** önek almaz. Dosyadaki ölçü stili ana çizime taşınmaz.
- **REFEDIT** dış referansın içeriğini ana çizimin içinden düzenlemez; dosyayı yeni sekmede açar.
- **DGN/NWD/nokta bulutu** referansları yoktur.
- **Web**: diske erişim olmadığından yol yalnız dosya adıdır; oturum kapanınca dosyalar yeniden seçilir.
