# DXF kayıpsızlığı (passthrough) ve DXF'te kimlik kalıcılığı (tanıtıcı + UID)

Bu birimde iki iş yapılır:
1. **Kayıpsızlık:** VoltCAD'in yorumlamadığı veri bir DXF/DWG açılırken saklanır ve DXF 2004 (AC1018) kaydında geri yazılır. Bu veri başka uygulamaların XDATA'sı, uzantı sözlükleri (XRECORD vb.), ACIS gövdeleri ve proxy/özel sınıf varlıklarıdır.
2. **Kimlik:** Nesnenin özgün tanıtıcısı (DXF grup kodu 5) kayıtta korunur. Yeni ve kopyalanan nesneler çakışmayan yeni bir tanıtıcı ve yeni bir UID alır.

Dosyalar:

| Dosya | İçerik |
|---|---|
| `src/dxfpass.js` | Tarama, yükleme ve yazım mantığı (saf JS, DOM yok) |
| `src/dxfident.js` | Tanıtıcı planı ve normalleştirilmiş içerik özeti (saf JS) |
| `src/ext/dxfpass.js` | Komut, sistem değişkeni ve kancalar |

Çekirdekteki değişiklikler cerrahi ölçektedir:

| Dosya | Değişiklik |
|---|---|
| `src/parser.worker.js` | DXF tamponu ayrıca ham olarak taranır. DWG'de 3DSOLID SAT metni `dwg_free`'den önce okunur. |
| `src/dxf2004.js` | `planHandles` çağrılır ve `common()` tanıtıcıyı plandan alır. |
| `src/document.js` | `commit()` içinde `ensureUniqueHandles` çağrılır. Kopyalamada `freshIdentity` kullanılır. Ham varlık dönüşümü `_xf` ile tutulur. |
| `src/editor.js` | DİZİ, dairesel dizi ve BLOK oluşturmada `freshIdentity` kullanılır. |

Yöntem, ezdxf'teki `DXFTagStorage`, `XData` ve `ExtensionDict` sınıflarının fikrine dayanır: anlaşılmayan veri modellenmez, ham grup çiftleri olarak aynen saklanır. <!-- geliştirici -->Kaynak: ezdxf, `src/ezdxf/entities/dxfgfx.py`, `xdata.py`, `xdict.py`; MIT lisansı, © Manfred Moitzi.<!-- /geliştirici --> Kod kopyalanmadı, JS'te yeniden yazıldı.

## Komutlar ve ayarlar

| Komut | Takma ad | İşlev |
|---|---|---|
| `DXFPASS` | `KAYIPSIZ`, `DXFKORU` | Çizimdeki geçiş verisinin özetini gösterir: XDATA'lı nesneler, uzantı sözlükleri, ham varlıklar (türüne göre), APPID listesi, yüklemeden sonra değişen nesne sayısı, son kaydın istatistiği (korunan/yeni tanıtıcı). Seçili nesneler için tanıtıcı (5), UID ve içerik özeti listelenir. Geçiş verisini açıp kapatan bir kutu da vardır. `Araçlar → Bakım ve tanılama` menüsünde "DXF kayıpsızlığı ve tanıtıcılar" olarak da bulunur. |

**Sistem değişkeni `DXFPASS`** (0 ya da 1, varsayılan 1):
- 1: bilinmeyen veri DXF 2004 kaydına yazılır.
- 0: bilinmeyen veri yazılmaz. Bu durumda yalnız VoltCAD'in kendi verisi yazılır. Tanıtıcı ve UID kalıcılığı yine çalışır. `.vcad` dosyası etkilenmez.

`DXFPASS` değeri yerel olarak saklanır (`voltcad.dxfpass`).

## 1. Kayıpsızlık

### Okuma (`scanDxfPass`)
DXF metni LibreDWG'den ayrı olarak satır satır taranır. Bu taramaya model, ezdxf'in ham etiket deposudur.

Kodlama $ACADVER'e göre seçilir:
- AC1021 ve sonrası: UTF-8.
- Öncesi: `$DWGCODEPAGE` (ör. ANSI_1254 → windows-1254).
- İkili DXF taranmaz.

Yalnız işe yarayan kayıtlar saklanır:

| Veri | DXF kodları | Ne saklanır |
|---|---|---|
| Yabancı XDATA | `1001` uygulama adı ve sonrası (`1000`–`1071`) | `VOLTCAD` dışındaki her uygulama, uygulama başına grup olarak |
| Uzantı sözlüğü | `102 {ACAD_XDICTIONARY` / `360` / `102 }` | OBJECTS bölümündeki sahiplik ağacı (DICTIONARY, XRECORD, diğer nesneler). Alt nesne, işaretçisi (350/360) üst nesnede bulunan ve 330 sahibi o üst nesne olan kayıttır. En çok 20 000 nesne saklanır. |
| Ham varlık | VoltCAD'in yazamadığı türler | AcDbEntity'den sonraki tüm gövde |
| CLASS kayıtları | — | Ham varlığın ya da sözlük nesnesinin özel sınıfı |
| APPID adları | — | Uygulama adları |

Ham varlık türleri: 3DSOLID, REGION, BODY, SURFACE ailesi (ACIS), ACAD_PROXY_ENTITY, MESH, HELIX, LIGHT, SUN, OLE2FRAME ve okunamayan her tür (ör. özel sınıf varlıkları). POLYLINE gibi çok kayıtlı türlerde VERTEX/ATTRIB/SEQEND alt kayıtları da saklanır.

<!-- geliştirici -->DWG'de ham DXF yoktur. libredwg-web'in verdiği veri kullanılır:
- `e.xdata` DXF çiftlerine çevrilir.<!-- /geliştirici --> R2004 ve öncesinde uygulama adı UTF-16 bozuk okunur; ad bayt bayt çözülür.
- <!-- geliştirici -->3DSOLID/REGION/BODY'nin ACIS verisi `convert()` çıktısında yalnız bir WASM işaretçisidir.<!-- /geliştirici --> Bu işaretçi `dwg_free`'den önce SAT metni olarak okunur. ACIS sürüm 1 SAT metni, sürüm 2 (SAB, ikili) onaltılık olarak alınır; yazımda SAB SAT'a çevrilir ([uyum-ikinci-tur-b](uyum-ikinci-tur-b.md)).

<!-- geliştirici -->

### Yükleme (`applyPassthrough`, `registerLoadHook`)
- Nesne LibreDWG'nin verdiği nesneyle tanıtıcıdan eşlenir ve geçiş verisi `e._pass`'a konur.
- LibreDWG'nin okumadığı ham varlıklar belgeye eklenir. Eklendikleri yer model, ilgili pafta ya da blok tanımıdır. Ortak özellikler (katman 8, çizgi tipi 6, renk 62/420, kalınlık 370, ölçek 48, görünürlük 60) ham çiftlerden okunur.
- Ham varlığın kendi `VOLTCAD` XDATA'sı da uygulanır. UID böylece ham varlıkta da kalıcıdır.
- Tüm yükleme kancalarından sonra her nesnenin **normalleştirilmiş içerik özeti** (`contentHash`) alınır (`_pass.sig`). Kayıtta "değişmedi mi?" sorusu bu özetle yanıtlanır.
- `.vcad`'de `_pass` nesneyle birlikte JSON olarak saklanır. Bir DXF'ten açılıp `.vcad` olarak kaydedilen çizimden sonraki DXF kaydında da veri kaybolmaz.

<!-- /geliştirici -->

### Yazım<!-- geliştirici --> (`registerDxfWriter` + `registerDxfFinalizer`)<!-- /geliştirici -->

| Durum | Davranış |
|---|---|
| Nesne değişmedi (özet aynı) | Yabancı XDATA, nesnenin kendi kodlarının sonuna yazılır (VOLTCAD XDATA'dan önce). Uzantı sözlüğü tanıtıcıdan hemen sonra `102 {ACAD_XDICTIONARY 360 … 102 }` olarak yazılır. Sözlük ağacı OBJECTS bölümüne eklenir. |
| Nesne değişti | Yabancı XDATA korunur (ezdxf'teki gibi). Uzantı sözlüğü **yazılmaz**, çünkü içeriği eski geometriye bağlı olabilir; yalnız açıklamalı bağlam verisi güncellenerek yazılır (Ü2.10b). VoltCAD'in kendi ölçüsüne dönüşen ölçünün `ACAD` DSTYLE geçersiz kılmaları atılır; kaynak kaydıyla yazılan ölçü ve kılavuzda korunur. |
| Ham varlık | Ortak özellikler (katman, renk, çizgi tipi…) güncel değerlerden yazılır, gövdenin geri kalanı aynen yazılır. Katman ya da renk değişikliği bu sayede uygulanır; ACIS verisi değişmez. |
| Taşınmış/döndürülmüş ham varlık (`_xf`) | ACIS gövdesi VoltCAD'de dönüştürülemez. Bu yüzden anonim blok (`*U…`) + INSERT olarak yazılır ve INSERT özgün tanıtıcıyı alır. Dönüşümü AutoCAD bloğa uygular. |
| DWG'den gelen SAT | AutoCAD'in DXF ACIS şifrelemesiyle yazılır (`AcDbModelerGeometry`, `70 1`, `1`/`3` satırları). |
| Ham varlık model/pafta alanında | ENTITIES bölümünün **sonuna** taşınır (alt varlıklarıyla birlikte). Okuyucu, tanımadığı bir türe (ör. özel sınıflı `ACME_WIDGET` ya da CLASS kaydı olmayan tür) rastlayınca okumayı keser; ondan sonra yazılan her varlık VoltCAD'de yeniden açılışta kaybolurdu. Blok tanımlarında okuma kesilmediği için orada sıra değişmez. Ham varlıkların çizim sırası (draw order) değişebilir. |

DWG SAT şifrelemesinin ayrıntıları:
- Boşluk dışındaki her karakter c, 159 − c olarak yazılır.
- Sonuçtaki `^` karakteri DXF dizgi kuralı gereği `^ ` olarak yazılır.
- Satırlar 255 karakterlik parçalara bölünür.

**Tanıtıcı işaretçileri** (320–369, 390–399, 480–481, 1005; DXF başvurusu "Group Code Value Types") yeniden eşlenir:
- Bu yazımda yazılan ya da yazılacak bir nesneye işaret ediyorsa onun tanıtıcısına eşlenir. Ön plan sayesinde sonradan yazılacak ya da şablonla çakıştığı için yeniden numaralanacak nesneye giden 1005 işaretçisi de çözülür (uygulama grubu atılmaz).
- Belgede bulunan ve şablonla çakışmayan bir tanıtıcıysa korunur.
- Hiçbiri değilse:
  - XDATA'da 1005 değeri `0` olur (AutoCAD gibi); uygulamanın kalan verisi yazılır. Bilerek boş (`0`) bırakılmış başvuru da `0` kalır.
  - Sözlükte girdi (3 + 350/360) atlanır.
  - Diğer işaretçiler boş tanıtıcı `0` olur.

Ham varlıktaki malzeme ya da çizim stili gibi çözülemeyen işaretçiler de atlanır.

**APPID ve CLASS:** Yazılan her yabancı uygulama için APPID tablo kaydı eklenir. Ham varlık ve sözlük nesneleri için kaynaktaki CLASS kaydı eklenir.

## 2. Kimlik: tanıtıcı ve UID

Tanıtıcı, DXF/DWG dosyasında her nesnenin taşıdığı onaltılık numaradır (AutoCAD'de "handle"). UID, VoltCAD'in hiç değişmeyen nesne kimliğidir.

**Kurallar** (`src/dxfident.js`):

| Durum | Tanıtıcı | UID |
|---|---|---|
| Dosyadan okunan nesne | Tanıtıcı korunur. Düzenleme (TAŞI, DÖNDÜR, ÖZELLİKLER…) tanıtıcıyı değiştirmez. | Korunur |
| Yeni çizilen nesne (çizim, KIRP/ÖTELE parçası…) | AutoCAD'deki gibi oluşturulduğu anda kalıcı tanıtıcı alır | Yeni |
| Kopya (KOPYALA, DİZİ, dairesel dizi, BLOK oluşturma) | Yeni tanıtıcı (ATTRIB'ler dahil) | Yeni |
| Çakışan ekleme (yapıştırma vb.) | Canlı bir nesnenin ya da aynı adımda eklenen başka nesnenin tanıtıcısını taşıyorsa yeni | — |
| Aynı geri alma adımında silinip eklenen (ör. birleştirme) | İlk eklemede devralınabilir | UID kuralıyla aynı |

Ek ayrıntılar:
- <!-- geliştirici -->Önceden kopyalarda `delete e.handle` yapılıyordu (`editor.js` DİZİ, dairesel dizi, BLOK; `document.js` kopyalama).<!-- /geliştirici --> Bu artık yapılmıyor.
- Kopyanın `_pass` özeti silinir. Kopya "değişmiş" sayılır: uzantı sözlüğü yinelenmez, yabancı XDATA ise kopyada da kalır.

**Yeni tanıtıcı:**
- En büyük mevcut tanıtıcının bir fazlasından artarak verilir; model, paftalar, blok tanımları, öznitelikler ve geçiş verisi nesneleri sayılır.
- Alt sınır `100h`'dir: şablonun tablo ve sözlük tanıtıcıları (`$HANDSEED` 32h) bunun altında kalır.
- Dışarıdan daha yüksek bir tanıtıcı gelirse tohum onun üstüne ilerletilir.
- Tohum yüklemede (DXF/DWG/.vcad) sıfırlanır.
- <!-- geliştirici -->Her commit'te tam tarama yapılmaz.<!-- /geliştirici --> Çakışma denetimi yalnız tohumun altındaki tanıtıcılarda yapılır.

**DXF 2004 yazımı** (`planHandles`):
- Yazımdan önce bir ön plan çıkarılır: her özgün tanıtıcının yazılacağı tanıtıcı ve sahibi (model/pafta ya da blok tanımı) belirlenir.
- Model ve pafta nesneleri önceliklidir. Blok tanımları ENTITIES'ten önce yazılsa da aynı tanıtıcıyı taşıyan blok varlığı (ör. XATTACH ile başka dosyadan kopyalanan varlıklar) yeni tanıtıcı alır; model nesnesinin tanıtıcısı ve ona giden XDATA/sözlük işaretçileri korunur.
- Şablonun sabit tanıtıcılarıyla (5/105) ya da aynı yazımda başka bir nesneyle çakışmayan özgün tanıtıcı aynen yazılır. Şablonla çakışan tanıtıcı ön planda yeni tanıtıcıya eşlenir.
- Çakışan ya da tanıtıcısız nesne yeni tanıtıcı alır. Örnekler: aynı nesneden üretilen ikinci kayıt (MLEADER → LEADER'lar), patlatılmış blok kopyaları.
- Tohum `max($HANDSEED şablon, en büyük tanıtıcı + 1)`'dir. Yeni tanıtıcılar korunan tanıtıcılarla **hiçbir zaman** çakışmaz. Çıkıştaki `$HANDSEED` tüm tanıtıcılardan büyüktür.
- Tablo kayıtları, blok kayıtları ve sözlükler her kayıtta yeniden üretilir; bunlar korunmaz.

**UID:** Wave 1'deki `VOLTCAD` XDATA'sı (`_uid`, `src/uiddxf.js`) her nesneye yazılır ve okunur; ham varlıklarda ve anonim bloğa sarılan ham varlıkların INSERT'lerinde de. Kayıt → yükleme → düzenleme → kayıt döngüsünde tanıtıcı ve UID birlikte kalıcıdır (testler).

**Normalleştirilmiş içerik özeti** (`contentHash`, `canonicalContent`, `sameContent`), sonraki karşılaştırmalar (CHECKOUT/DWGCOMPARE) için hazırlandı. Kurallar:
- Kimlik ve dosya düzeni alanları atılır: `handle`, `uid`, `xdata`, `_pass`, sahiplik ve tepki tanıtıcıları, üst düzeyde `id`/`data`.
- Anahtarlar sıralanır.
- Sayılar 12 anlamlı haneye yuvarlanır; |x| < 1e-12 sıfır sayılır.
<!-- geliştirici -->
- Özet 2 × 32 bit FNV-1a, 16 onaltılık hanedir.
<!-- /geliştirici -->
- Aynı içerik aynı özeti verir. Bu bir güvenlik özeti değildir; çakışma olasılığı düşük ama sıfır değildir.

## Tam yeniden yazımda kalanlar ve kaybolanlar
- **Korunur:** VISUALSTYLE, MATERIAL, TABLESTYLE, CELLSTYLEMAP, MLEADERSTYLE gibi stil sözlükleri, adlı görünüm (VIEW) ve UCS (`src/dxf/styledicts.js`); çoklu çizgi köşelerinin tanıtıcısı, sözlüğü ve XDATA'sı; kullanılmayan blok ve çizgi tipleri.
- **Kendi türünde taşınır:** AutoCAD'in çoklu kılavuzu (MULTILEADER), TOLERANCE, ağ ve LIGHT taşınınca ya da döndürülünce bloğa çevrilmez (`src/dxf/rawmove.js`).
- **Kaybolur:** işlenmiş ACAD_TABLE nesnesi (bloğu kalır), dosyada sahibi yazılmayan nesneler, DWG kaynaklı çizimin stil sözlükleri, DIMASSOC ve başka uygulama XRECORD'ları. Hepsi `DOSYARAPORU`'nda tür tür sayılır. Yalnız görünüşü etkileyen stil kayıtları kayıt iletisinde anılmaz.
- **MTEXT dolgusu:** Dolgu rengi yazının renginden ayrı okunur. Gerçek renk AutoCAD gibi 63 + 421 ile yazılır.
- Aynalanan ya da eğik düzlemdeki AutoCAD çoklu kılavuzu LEADER + yazı olarak yazılır (raporda "dönüştürülen").
- DWG'den açılan çoklu kılavuz DXF'e LEADER + yazı olarak yazılır (raporda "dönüştürülen").
- Değişen sütunlu MTEXT tek sütun, değişen çok satırlı öznitelik tek satır olarak yazılır (raporda "dönüştürülen"). Değişen çoklu çizginin köşe sözlükleri yazılmaz ve sayılır; kaynak yamasında hepsi yerinde kalır.

### Okuma güvenliği, R12 ve başlık

- **Öznitelik konum kilidi:** DXF 2010 ve sonrasında 280 grubu iki kez geçer (sürüm numarası, kilit). Kilit etiketten sonraki gruptan okunur; kilitli öznitelik yeniden açılınca kilitli kalır.
- **Proxy, ışık ve bölüm nesnesi:** Yeni grup kodlu proxy (R2010 ve sonrası) ile LIGHT, LibreDWG'nin OBJECTS bölümünü okumasını bozuyordu: paftalar yitiyor, içerikleri model uzayına düşüyordu. Bu türler de LibreDWG'ye verilen kopyadan çıkarılır ve ham gövdelerinden kurulur. Dosyadaki LAYOUT sayısından az pafta okunursa dosya bütün ham türler çıkarılarak bir kez daha okunur.
- **Tanınmayan varlık türü:** LibreDWG'nin DXF okuyucusu bilmediği bir türe (AutoCAD Architecture/MEP/Civil nesneleri, `CAMERA`, eklenti nesneleri) rastlayınca bölümün kalanını atıyordu; dosyanın geri kalanı sessizce kaybolurdu. Bu kayıtlar LibreDWG'ye verilen kopyadan çıkarılır, ham gövdeleri korunur (`src/dxf/stripunknown.js`). Bilinen türde bozuk bir kayıt okumayı keserse bütün ham türler çıkarılıp bir kez daha okunur. Hâlâ eksik varsa açılışta uyarı çıkar.
- **R2018 yazıları:** MTEXT ve çok satırlı özniteliğin sonundaki gömülü nesne (101 `Embedded Object`) LibreDWG'ye verilen kopyadan çıkarılır; eskiden yazının konumu, boyu ve genişliği bu nesnenin değerleriyle ezilirdi.
- **Tanıtıcısız dosya:** Kalınlık, SOLID kotu ve ATTDEF öntanımlı değeri tanıtıcı yoksa türün dosyadaki sırasıyla eşlenir.
- **Sıra:** Ham kayıttan kurulan varlık açılışta dosyadaki yerine konur (`src/dxf/raworder.js`); eskiden listenin sonuna, yani en üste gelirdi.
- **R12 ve öncesi:** 3B POLYLINE, çokgen ağı ve çok yüzlü ağ kendi türünde okunur (`src/dxf/r12poly.js`); eskiden ilk köşenin kotuna yassılıyor ya da boş kalıyordu. `$HANDSEED`'i olmayan ya da küçük olan dosyada blok eklemeleri adını yitirmez.
- **Sahip (330) ve kâğıt uzayı (67):** blok üyelerinin sahibi ya da BLOCK_RECORD kaydı yazılmamışsa (R13/R14, basit dışa aktarıcılar) okuyucuya verilen kopyada tamamlanır (`src/dxf/blockowners.js`); ENTITIES'te hiçbir blok kaydını göstermeyen sahip silinir, nesne kaybolmaz. Sahipsiz ve 67 = 1 olan nesneler modelde değil `Layout1` paftasında açılır; R12 penceresinin görünümü MVIEW verisinden okunur (`src/dxf/paperspace.js`).
- **Başlık:** Tam yeniden yazımda kaynağın çizim değişkenleri (`$LIMMIN/MAX`, `$CLAYER`, `$TEXTSTYLE`, `$TEXTSIZE`, `$INSBASE`, `$MEASUREMENT`, birim biçimi, `$TDCREATE`…) korunur. `$DIM…` geçerli ölçü stilinin kaydından yazılır (`src/dxf/headerkeep.js`). Değişkenler `.vcad`'de de saklanır.
- **Taşınmayan başlık değişkenleri:** 2004 biçiminde bulunmayanlar (`$DIMFXL`, `$CAMERA…`, `$LATITUDE` vb.), UCS değişkenleri, `$TDUPDATE`, `$FINGERPRINTGUID`, `$VERSIONGUID`. Kayıp raporu bunları saymaz.

## Sınırlar ve varsayımlar
- VoltCAD'in tanımadığı nesneler dosyanın sonuna yazıldığından öteki nesnelere göre çizim sırası değişebilir.
- DXF 2004 (AC1018) ve ondan yükseltilen 2007–2018 yazımı kapsanır ([dxf-surumleri](dxf-surumleri.md)). Deneysel DWG yazma: [dwg-yerinde.md](dwg-yerinde.md), [dwgwrite.md](dwgwrite.md).
- DWG girişinde yalnız okunabilen XDATA ve 3DSOLID SAT (ACIS sürüm 1) korunur. Çizim nesnelerinin uzantı sözlükleri DWG'den okunamaz. SAB (R2013+), çok yüzlü ağ ve TOLERANCE okunur (Ü2.10b). Proxy varlıklar okunur: [proxy-grafik.md](proxy-grafik.md).
- Daha yeni sürümlü bir DXF'teki (AC1021+) ham varlık AC1018 olarak yazılır. Gövdesi o sürüme özgü kodlar içeriyorsa AutoCAD bunları yok sayabilir ya da denetimde (AUDIT) uyarı verebilir.
- ACIS SAB içeren varlık, SAB SAT'a çevrilemiyorsa (spline yüzey vb.) ve kaynak yaması kullanılmıyorsa **yazılmaz**; kayıp raporunda görünür.
- Ham varlığa VoltCAD'de yalnız taşıma, döndürme, ölçekleme ve ortak özellik düzenlemesi yapılabilir. Geometrisi değiştirilemez; çizimde görüntülenmez, yalnız seçim ve özet için tutulur.
- Bilinen türlerde (LINE, HATCH…) VoltCAD'in modellemediği alt sınıf kodları korunmaz. Korunan şeyler XDATA ve uzantı sözlüğüdür. ezdxf de bilinen türleri yeniden üretir.
- Çok büyük (20 000+ nesne) sözlük ağaçları kısmen saklanır.
- Tanıtıcı eşlemesi tanıtıcı dizgisiyle yapılır: yeniden numaralanan bir blok varlığına (ör. XREF içeriği) aynı blok içinden giden işaretçi, aynı tanıtıcıyı taşıyan model nesnesine çözülür.
- İşaretçi, yazımda atlanan (ör. verisi okunamayan ham) bir nesneye gidiyorsa yine o tanıtıcıyla yazılır (boşta başvuru; AutoCAD AUDIT düzeltir).
- Kök sözlük (NOD) girdileri korunur: başka uygulamaların sözlükleri, `ACAD_DATALINK`, PDF/DWF/DGN alt kayıt tanımları, `ACAD_IMAGE_DICT`… (ayrıntı: [ole.md](ole.md)). VoltCAD'in kendi kurduğu girdiler (`ACAD_GROUP`, `ACAD_LAYOUT`, `ACAD_TABLESTYLE`, `ACAD_MLEADERSTYLE`, görsel stiller, malzemeler, çizim ayarları, `VOLTCAD_*`) kaynaktan taşınmaz; bunlar yalnız DXF'ten açılıp yine DXF'e kaydedilen çizimde kaynaktan aynen korunur ([dxfpatch.md](dxfpatch.md)).
- `TOLERANCE`, `SHAPE`, `SECTION`, `PDFUNDERLAY`, `DWFUNDERLAY`, `DGNUNDERLAY` ham saklanır (eskiden yazılamadıkları hâlde ham tutulmuyor ve kayıtta siliniyorlardı). Ham varlığın sahip olduğu (`360`) nesneler de onunla birlikte yazılır.
- Kaynak: AutoCAD DXF Reference (2004 ve 2018), bölümler "Group Code Value Types", "Common Group Codes for Entities", "Extended Data", "Extension Dictionary and Persistent Reactors", "HEADER Section Group Codes ($HANDSEED)". Metin kopyalanmadı.

## Testler
- `tests/dxfpass.test.js`:
  - Yabancı XDATA uygulaması yükle → kaydet → yeniden yükle döngüsünde korunur.
  - Değişen nesnede XDATA kalır, sözlük atılır.
  - Uzantı sözlüğü ve XRECORD tanıtıcıları eşlenir.
  - REGION ve özel sınıflı bilinmeyen varlık korunur; CLASS kaydı ve UID taşınır.
  - Taşınan ham varlık blok + INSERT olarak yazılır.
  - `DXFPASS=0`, `.vcad` saklama, `example_2000.dxf` gidiş-dönüşü ve DWG 3DSOLID SAT okunur.
  - Özel sınıflı / CLASS'sız ham varlıktan sonra eklenen ve kopyalanan nesneler yeniden açılışta kaybolmaz.
  - XREF blok varlığı ile aynı tanıtıcılı model nesnesi tanıtıcısını ve XDATA işaretçilerini korur.
  - Şablonla çakışan tanıtıcılı nesneye giden 1005 işaretçisi yeni tanıtıcıya yönlenir.
- `tests/u2-1-ole.test.js` (Ü2.1): OLE2FRAME, ACAD_TABLE, ACAD_PROXY_ENTITY, TOLERANCE, PDFUNDERLAY + tanım, 360 nesnesi, yabancı XDATA ve NOD sözlükleriyle sentetik DXF gidiş-dönüşü; DWG OLE2FRAME → DXF; kayıp raporu.
- `tests/dxfident.test.js`:
  - Tanıtıcı normalleştirme; commit'te kalıcı tanıtıcı; geri al/yinele.
  - Kopyada yeni tanıtıcı ve UID; çakışma ve devralma.
  - Kayıt → yükleme → düzenleme → kayıt döngüsünde tanıtıcı/UID kararlılığı.
  - `planHandles`; içerik özeti.
