# KARŞILAŞTIR / DWGCOMPARE: çizim ve sürüm karşılaştırma

**Dosyalar:**
- `src/compare.js`: saf mantık. Eşleme, sınıflandırma, katman / blok / pano farkı, "karşıdakini al" işlemleri, revizyon bulutu, CSV.
- `src/panelmerge.js`: başka kopyadan pano alma (fark listesi, aktarım, tek geri alma adımı); `src/ext/panelpick.js`: "Panolar" listesi (web görüntüleyicide yoktur).
- `src/comparereport.js`: PDF raporu (`src/pdfdoc.js` düzen motoru).
- `src/ext/compare.js`: komutlar, "Karşılaştır" sekmesi, renkli kaplama, `.vcad` kalıcılığı.
- Testler: `tests/compare.test.js` (saf mantık, LibreDWG ile gerçek DXF gidiş-dönüşü), `tests/compare-ext.test.js` (sahte ana makineyle eklenti), `tests/pano-al.test.js` (pano alma).

**Çekirdeğe dokunulmadı.** Kaplama, diğer eklentiler gibi `renderer.overlay` zincirine eklenir (ETKI, Geçmiş önizlemesi ile aynı yol).
<!-- geliştirici -->Değişiklik sonrası yenileme `registerCommitHook`, kalıcılık `registerNativeHook`, işlemler İşlem API'si (`src/ops.js applyOps`) ile yapılır.
`src/ext-api.js`, `renderer.js`, `editor.js`, `main.js`, `document.js` değişmedi.<!-- /geliştirici -->

## Komutlar
| Komut | Takma adlar | İş |
|---|---|---|
| `COMPARE` | `DWGCOMPARE`, `KARSILASTIR`, `KARŞILAŞTIR` | Diyalog: kaynak (dosya ya da adlandırılmış sürüm), yön, tolerans, eşleme seçenekleri, yok sayılan özellikler. |
| `-COMPARE` | `-DWGCOMPARE`, `-KARSILASTIR`, `-KARŞILAŞTIR` | Komut satırı / betik: `[Dosya(F)/Sürüm(V)/Sonraki(N)/Önceki(P)/Al(A)/Bulut(B)/CSV(C)/PDF/Liste(?)/Kapat(K)]`. `F` dosya yolu ister (boş: seçim diyaloğu; yol yalnız masaüstünde okunur), `V` sürüm adı ister. Karşılaştırma açıkken Enter sonraki farka gider. |
| `COMPARECLOSE` | `KARSKAPAT` | Kaplamayı ve karşılaştırmayı kapatır (çizim değişmez). |
| `COMPAREREVCLOUD` | `KARSBULUT` | Süzgeçte görünen farkların kümelerine revizyon bulutu ekler (tek geri alma adımı). |
| `COMPAREEXPORT` | `KARSRAPOR` | Rapor: CSV ya da PDF. |
| `COMPAREACCEPT` | `KARSAL` | Seçili nesnelerin (seçim yoksa odaktaki farkın) değişikliğini karşı çizimden alır. |

**Araçlar → Karşılaştır ve sürümler** menüsünde "Çizim / sürüm karşılaştır…" öğesi vardır. `FARK` takma adı kullanılmadı: bölge `SUBTRACT` komutuna aittir.

**Sistem değişkenleri** (`SETVAR`, LISP `getvar`/`setvar`):
- `VCCOMPARETOL`: sayısal tolerans (çizim birimi). 0 = otomatik (aşağıya bakın). Değişince karşılaştırma yenilenir.
- `VCCOMPAREDIM`: 1 (varsayılan) değişmeyen nesneler soluk görünür; 0 kapalı.

## Model
A = geçerli çizim, B = karşı çizim. Karşı çizim üç kaynaktan gelir:
1. **DWG / DXF** dosyası kendi biçiminde okunur. <!-- geliştirici -->**DWG / DXF**: aynı ayrıştırıcı işçiyle okunur ve ayrı bir `CadDocument`'e yüklenir. Genel eklenti yükleme kancaları
   (`registerLoadHook`) **çalışmaz**: onlar açılan dosyayı geçerli çizim sayar (standart denetimi izlemesi, dış başvuru çözümü, sayım
   tablosu yenileme, "DXF kayıpsızlığı / uyumluluğu" iletileri, son yükleme özetleri).<!-- /geliştirici --> Karşı belge salt okunurdur; bunların yerine
   yalnız içeriği geri kuran saf adımlar gerçek açılıştaki sırayla uygulanır: `restoreFromDxf` (alan, dinamik blok, yay uzunluğu
   ölçüsü, tablo) → `applyPassthrough` (tanıtıcı, yabancı veri, VOLTCAD XDATA alanları) → bölge geri kurulumu → `applyDxfUids`
   (VoltCAD'in DXF'e yazdığı UID'ler).
2. **.vcad**: `decodeVcad` + `migrateVcad` (v1 dosyalar UID alır). Dosyadaki pano projesi de alınır.
3. **Adlandırılmış sürüm** (`SURUM`, `src/versions.js`): bu cihazdaki sürüm geçmişinden okunur; sürümdeki pano projesi de alınır.

Varsayılan yön "B eski, A yeni"dir: yalnız A'da olan **eklendi**, yalnız B'de olan **silindi** sayılır. Diyalogdaki "Karşı çizim YENİ"
seçeneği (`reverse`) adları ve önce/sonra değerlerini değiştirir; eşleme aynı kalır.

### Eşleme sırası
Her adım yalnız önceki adımlarda eşleşmeyen nesnelere bakar (Speckle `DiffExtension` iki anahtarlı eşleme fikri ve IfcDiff
tolerans / özellik filtresi fikri; kod alınmadı):
1. **UID**: kalıcı VoltCAD kimliği (`src/uid.js`). Her iki tarafta tekil olmalı.
2. **Tanıtıcı (handle)**: `dxfident.normHandle`, aynı nesne tipi şartıyla. Çift ayrıca "ilişkili" olmalı: aynı içerik, aynı geometri, taşıma sınırı içinde aynı şekil ya da yakın konum. Aynı kökten ayrılmış iki dosyada yeni nesneler aynı "sonraki tanıtıcısı" alabilir;
   ilişkisiz çift tanıtıcıyla eşlenmez. Aday çiftlerin (en az 8) %20'sinden azı ilişkiliyse dosyaların tanıtıcıları ilişkisiz sayılır
   ve bu adım tümüyle atlanır (raporda not düşülür).
3. **İçerik özeti**: kimlik alanları dışında içeriği aynı olan nesneler (`dxfident.contentHash`).
4. **Toleranslı içerik**: sayılar `q = 4·tol` ızgarasına yuvarlanmış tam içerik; ardından yalnız geometri (özellikler hariç).
5. **Taşıma**: öteleme bağımsız şekil anahtarı. Temsilci nokta orijine taşınır (`transformEntity`), aynı anahtarlı en yakın
   aday taşıma sınırı (`moveMax`) içinde eşlenir.
6. **Yakınlık**: aynı tip; sınır kutusu merkezleri arası uzaklık `d ≤ max(proxAbs, proxFactor · max(boyA, boyB))`.

5 ve 6 küresel açgözlü atamadır: tüm aday kenarlar uzaklığa göre sıralanır, iki ucu da boşsa eşlenir. Aday araması tip
grubunda x'e göre sıralı pencereyle yapılır.

### Otomatik değerler
`D` = iki çizimin birleşik sınır kutusu köşegeni.
- `tol = max(1e-6, D · 1e-8)` (`VCCOMPARETOL` > 0 ise o)
- `proxAbs = max(10·tol, D · 0,001)`, `proxFactor = 0,5`
- Taşıma sınırı (`moveMax`): 10·tolerans ile çizim köşegeninin (D) %10'undan büyük olanı. UID ya da tanıtıcıyla eşlenmiş nesnede taşıma uzaklığı sınırsızdır.

### Sınıflandırma
Eşleşen çiftte kimlik ve dosya düzeni alanları (handle, uid, xdata, sahiplik işaretçileri, `numberOf…` sayaçları, köşe sıra no'su)
yok sayılır. Sayılar `|a − b| ≤ tol` ile karşılaştırılır. Eksik alan varsayılan değerine (0, false, '', [], boş nesne) eşittir;
DXF bayrağı 1 ≡ true. İstisna: renk (`colorIndex`, grup kodu 62) ve çizgi kalınlığında (`lineweight`, grup kodu 370) 0 anlamlıdır —
renk 0 = BYBLOCK, kalınlık 0 = 0,00 mm. Bu alanlarda yalnız eksik değer ve aşağıdaki BYLAYER yazımları (256; −1 / 29) varsayılandır;
BYLAYER → BYBLOCK ya da BYLAYER → 0,00 mm "Özellik" farkı olarak raporlanır.

**DXF varsayılanları.** Bellekteki nesnede alan hiç olmayabilir, dosyadan okunanda açıkça bulunur. Varsayılan değerli alan "yok"
sayılır. Değerler DXF başvurusunun grup kodu varsayılanlarından türetildi:
- ortak varlık kodları: 62 → 256 (BYLAYER), 370 → −1 (BYLAYER; LibreDWG'de 29), 48 → 1, 60 → görünür, 210 → (0, 0, 1)
- INSERT: 41/42/43 → 1, 70/71 → 1
- yazı stili 7 → STANDARD
- MTEXT: 71 → 1, 72 → 1, 44 → 1, 73 → 1, 11 → (1, 0, 0)
- TEXT/ATTRIB: hizasız 11 → (0, 0)

LibreDWG'nin ATTRIB/ATTDEF için iç içe verdiği `text` nesnesi düzleştirilir. Ölçülerin anonim blok adı (`*D12`) yok sayılır.
Diğer anonim blok başvuruları (`*U…`) blok içeriğinin özetiyle karşılaştırılır. "Defpoints" katmanı yalnız bir tarafta varsa
fark sayılmaz.

| Sonuç | Koşul |
|---|---|
| aynı | fark yok (rapora girmez) |
| **Özellik** (`props`) | geometri aynı; katman, renk, çizgi tipi / ölçeği / kalınlığı, saydamlık, çizim stili, malzeme ya da görünürlük farklı |
| **Taşındı** (`moved`) | B, temsilci nokta farkı `Δ = rep(A) − rep(B)` kadar ötelenince geometri A ile aynı (`tol + |Δ|·1e-12`). Özellik farkı varsa alanlarda listelenir. Döndürme / ölçek değişikliği "değişti" sayılır. |
| **Değişti** (`modified`) | diğer geometri farkları, tip değişikliği ya da yalnız öznitelik değeri farkı |
| **Eklendi / Silindi** | eşleşmeyen nesneler |

**Blok öznitelikleri** (INSERT): etiket (büyük/küçük harf duyarsız) başına değer farkı `{tag, from, to}`. Öznitelik konumu ya da
biçimi farklıysa bu geometri farkıdır ("Öznitelik konumu / biçimi").

**Katmanlar**: renk, kapalı, dondurulmuş, kilitli, çizgi tipi, çizgi kalınlığı, çizdirilir, saydamlık.

**Blok tanımları**: adlı bloklar (anonimler hariç) için normalleştirilmiş içerik özeti.

**Pano cetvelleri**: panolar ada göre eşlenir. <!-- geliştirici -->Eklenen satırlar ve değişen alanlar `autocircuit.js panelDiff(B, A)` ile bulunur.<!-- /geliştirici -->
Silinen satırlar ters yöndeki `panelDiff(A, B)`'nin "eklenen"leridir. Pano düzeyi alanlar (gerilim, besleme…) ayrıca karşılaştırılır.

## Arayüz
**Kaplama.** Karşılaştırma açıkken değişmeyen nesneler soluklaşır (`VCCOMPAREDIM`). Renkler:
- yeşil: eklendi (A'daki nesne)
- kırmızı kesikli: silindi (B'deki nesne)
- sarı: değişti
- mavi: taşındı (B'deki hâlinden A'ya ok)
- mor: yalnız özellik

Değişen nesnelerin B'deki hâli soluk kesikli çizilir (sekmede kapatılabilir). Odaktaki fark çerçeve içine alınır. Sol altta bir
gösterge sayımları verir. Kaplama yalnız model sekmesinde çizilir; görünüm dışındaki ve 20 000'i aşan farklar atlanır.

**"Karşılaştır" sekmesi.**
- Türe göre süzgeç düğmeleri (sayılarla)
- ◀ ▶ gezinme, Yenile, Bulut, Tümünü al, CSV, PDF, Kapat
- fark listesi: tıklayınca yakınlaştırır ve A'daki nesneyi seçer; satırdaki "Al" düğmesi
- katman, blok tanımı ve pano cetveli farkları

Liste en çok 1 500 satır gösterir; tam liste CSV'dedir.

**"Al" (karşıdakini al).** Seçilen farklar **tek geri alma adımı**
olarak uygulanır (U ile geri alınır):
- yalnız A'da → silinir
- yalnız B'de → B'deki nesne eklenir. Eksik katman (B'deki özellikleriyle) ve blok tanımları (iç içe olanlar dahil) aynı adımda
  eklenir. B'nin UID'si A'da boşsa korunur, değilse yeni UID verilir. Tanıtıcı çakışması kendiliğinden çözülür.
- eşleşen → A'daki nesne B'deki içerikle değişir. **A'nın UID'si ve tanıtıcısı korunur.** Geçiş verisinin yükleme özeti
  silinir: nesne "değişmiş" sayılır.

Yön seçeneği "al"ı etkilemez: "al" her zaman karşı çizimin hâlini geçerli çizime getirir. Aynı adlı **adlı** blok A'da varsa
A'nınki kullanılır; blok tanımı farkı raporda ayrıca görünür. **Anonim** blok adları (`*U` dinamik blok durumu, `*D` ölçü, `*T`
tablo…) dosyaya yereldir; iki sürüm aynı `*D1` adını farklı içerik için kullanabilir. Bu yüzden anonim blok A'da aynı adla varsa
yalnız içerik özeti aynıysa A'nınki kullanılır; değilse B'nin tanımı A'da kullanılmayan yeni bir anonim adla (aynı harf öneki:
`*D7`, `*U3`…) kopyalanır ve nesnedeki (ve iç içe blok tanımlarındaki) başvuru bu ada çevrilir.

**Panolar: başka kopyadan pano al.** İki kişi aynı projenin kopyasında ayrı panolar üzerinde çalıştıysa öteki `.vcad` (ya da bir sürüm)
karşılaştırılır; sekmenin altındaki **Panolar** listesi farklı panoları gösterir. Değerler "bu projedeki → karşıdaki" sırasındadır.
1. Listede almak istediğiniz panoları işaretleyin. Başlangıçta hiçbiri işaretli değildir.
   - "yalnız karşıda": pano eklenir.
   - "farklı": pano karşıdaki hâline döner. Pano bütün olarak alınır; sizin o panoda yaptığınız değişiklikler de değişir (listede görünür).
   - "yalnız bu projede": pano **silinir**; tali panoları üst panoya bağlanır.
2. **İşaretli panoları al** düğmesine basın. Onay penceresi ne ekleneceğini, değişeceğini, silineceğini ve eksik başvuruları söyler.
3. Hepsi tek geri alma adımıdır (`U`). Geri alma yalnız bu panolara dokunur; öteki panolarda sonradan yaptıklarınız kalır.

Panoyla gelenler: devreler, pano alanları, pano ayarları (bara, ısıl hesap, yerleşim, sanal kablolama…), pano ya da devre kimliğiyle tutulan hesap
ayarları ve ağ modelindeki kayıtlar (şalter, hat, faz bağlantısı, bara, panoya bağlı kaynak ve kuplaj, işletme modundaki şalter durumu).
Üst panodan gelen besleme şalteri alttaki panonun kaydıdır.

Alınmayanlar: hakediş geçmişi, proje geneli ayarlar (kaynak, hesap seçenekleri, katalog) ve çizim nesneleri ("Al" ile ayrıca alınır). Kaynak verisi iki kopyada
farklıysa listenin üstünde uyarılır. Karşı kopyada hiç bulunmayan ayar bölümü, ağ modeli ya da işletme modu bu projedeki ayarı silmez. Aynı kimlikli kaynak ya da
kuplaj bu projede işaretlenmemiş panodaysa üzerine yazılmaz. İki panoyu ilgilendiren kayıt (iki pano arasındaki kuplaj ve şalterinin durumu, bir panodan ötekine
taşınan trafo) yalnız iki pano birlikte işaretlenirse alınır; biri işaretliyse kayıt değişmez, ileti öteki panonun adını yazar (kuplajın bir ucu üçüncü panoya geçmişse üç pano birlikte işaretlenir). TCC cihazları koruma zincirindeki yerlerine girer. Üst pano, bara, katalog kaydı ya da işletme modu bu projede yoksa, pano beslemesi döngü
oluşturuyorsa ve çizimde artık cetvelde olmayan devreye bağlı nesne kaldıysa adıyla söylenir. Aynı adlı iki pano varsa önce yeniden adlandırılmalıdır.
Panoya yalnız içindeki listeyle bağlı, kimliği olmayan kayıtlar (motorların sıralı kalkış adımları) alınmaz; iki kopyada farklıysa listede ve iletide yeri söylenir.
Çizime bağlı seçimler (`SEMAURET` yol verme türleri, 3B tava kablo seçimi) pano verisi değildir, alınmaz.

**Revizyon bulutu.** Süzgeçteki farkların sınır kutuları kümelenir: boşluğu `gap = 0,02·D'` olan kutular birleşir (`D'` farkların
birleşik kutusunun köşegeni). Her kümenin çevresine `margin = 0,01·D'` paylı, kapalı, dışa bakan yaylı (bulge 0,55;
REVCLOUD aracıyla aynı biçim) LWPOLYLINE çizilir. Yay boyu `max(min(w, h)/4, max(w, h)/16)` olur; bulut başına en çok 400 yay.
Bulutlar biçimleme katmanına (`REVİZYON`, yoksa kırmızı olarak oluşturulur) tek geri alma adımıyla eklenir. UID'leri hatırlanır
ve karşılaştırmaya "eklendi" olarak girmez.

**Yenileme.** Model belgesindeki her değişiklikte (al, geri al, düzenleme) karşılaştırma 250 ms gecikmeyle yeniden hesaplanır
(50 000 nesneden büyük çizimde 1,5 sn). Karşı belge aynı kalır. Yeni bir çizim açılınca karşılaştırma kapanır.

## Nerede saklanır
- **.vcad**: karşılaştırma ayarları, son karşılaştırmanın özeti ve bulutlar saklanır. Varsayılan
  ayarlarla ve karşılaştırma yapılmamışsa yazılmaz. DWG/DXF açılınca önceki projenin verisi taşınmaz.
- **DXF**: revizyon bulutları sıradan LWPOLYLINE nesneleridir, DXF'e yazılır. Karşılaştırma durumu DXF'e yazılmaz.

## Rapor
- **CSV** (Türkçe Excel): `;` ayırıcı, ondalık virgül, UTF-8 BOM. Başlıkta A/B adları, yön, tolerans ve özet bulunur. Bölümler:
  Nesne, Öznitelik, Katman, Blok tanımı, Pano, Pano satırı. Sütunlar: No, değişiklik, eşleme yöntemi, nesne, katman, A/B UID
  ve tanıtıcıları, konum, ayrıntı.
- **PDF** (A4): künye, özet tablosu (renkli), nesne farkları (en çok 2 000 satır), blok öznitelik farkları, katman, blok tanımı
  ve pano cetveli farkları.

## Varsayımlar ve sınırlar
- Yalnız **model alanı** karşılaştırılır. Paftalar (kâğıt alanı), kısıtlamalar, gruplar, çizgi tipi ve yazı stili tanımları
  karşılaştırılmaz.
- Döndürme, ölçek ve aynalama "taşındı" değil "değişti" sayılır. Blok tabanlı geometrisi (`_xf`) olan nesnelerde (ARC_DIMENSION,
  MULTILEADER, ACAD_TABLE, ham geçiş varlıkları) taşıma algılanmaz.
- Yakınlık eşlemesi sezgiseldir. Yan yana bir nesne silinip aynı tipte başka biri eklenirse "değişti" görünebilir. Gerekirse
  diyalogda "Geometrik yakınlıkla eşle" kapatılır.
- UID taşımayan DWG ve UID yazılmamış DXF dosyaları tanıtıcı ve içerikle eşlenir. İki ilgisiz dosyada tanıtıcı adımı kendiliğinden
  atlanır.
- Pano cetveli farkı yalnız pano projesi taşıyan kaynaklarda (.vcad, sürüm) vardır; DWG/DXF'te pano projesi yoktur: geçerli projenin panoları "eklendi" sayılmaz, karşılaştırılmadığı iletide söylenir.
- "Al" yalnız çizim nesnelerini alır; panolar **Panolar** listesinden alınır. Alınmayan katman, blok tanımı ve pano farklarının sayısı iletide yazılır.
- Pano ada göre eşlenir: öteki kopyada yeniden adlandırılan pano "yalnız karşıda" + "yalnız bu projede" görünür. Devre devre seçim ve ortak başlangıca göre üç yönlü birleştirme yoktur.
- Aynı adlı iki pano varsa ikincisi "P (2)" olarak eşlenir.
- Sürümler bu bilgisayarın yerel deposundadır (`SURUM`, Geçmiş paleti).
- Örnek veri yoktur; karşılaştırılan tüm veriler kullanıcının kendi dosyalarıdır.
