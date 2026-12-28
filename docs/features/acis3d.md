# ACIS SAT okuma ve POLYFACE / çokgen ağı görüntüleme (acis3d)

AutoCAD katıları (3DSOLID, REGION, BODY ve yüzey varlıkları) geometrisini ACIS çekirdeğinin B-rep biçiminde (SAT metni ya da SAB ikilisi) saklar. VoltCAD bu veriyi önceden yalnız taşıyordu (`src/dxfpass.js`, DXF'e aynen geri yazma); 3B görünümde katılar "okunamadı" diye sayılıyordu. Bu birim ACIS verisini çözer, **düzlem, silindir / koni, küre ve tor** yüzlerini üçgenler ve 3B görüntüleyiciye, plan görünüşüne, 3B dışa aktarmaya (STL/OBJ/glTF) ve kesit araçlarına verir. Spline / NURBS yüzeyler **çizilmez, sayılır ve raporlanır**. Ayrıca **POLYFACE MESH** (POLYLINE 70 & 64) ve **M×N çokgen ağı** (POLYLINE 70 & 16) nesneleri 3B'de yüzlü, planda tel kafes olarak gösterilir.

ACIS **yazma yoktur**: veri değiştirilmez, DXF'e geçiş katmanıyla olduğu gibi yazılır (TAŞI/DÖNDÜR sonrası anonim blok + INSERT sarmalı, `dxfpass.md`).

## Kod

| Dosya | İçerik |
|---|---|
| `src/acis/decrypt.js` | DXF satır şifresinin çözümü, 1/3 grup birleştirme, R2013+ `ACDSDATA` kaydı (SAB onaltılık), varlıktan ACIS kaynağı (`acisSourceOf`) |
| `src/acis/sat.js` | SAT ve SAB ayrıştırıcı, topoloji modeli (gövde → topak → kabuk → yüz → halka → yarı kenar → kenar → köşe), yüzey / eğri / dönüşüm kayıtları |
| `src/acis/tess.js` | Yüzey değerlendiricileri, kenar örnekleme, parametre düzlemine taşıma, ızgara üçgenleme + kiriş hatası inceltmesi, rapor |
| `src/acis/polymesh.js` | Ham POLYFACE / M×N ağ POLYLINE'ı → üçgen + görünür kenar |
| `src/acis/doc.js` | Önbellekli ağ (`acisMesh`), collect3D sağlayıcısı, plan çizimi kancası, belge raporu (saf mantık) |
| `src/ext/acis3d.js` | Kayıtlar: `registerView3dProvider`, `registerEntityTess`, `registerReportSource('acis')`, `registerLoadHook`, ACISRAPOR, ACISTESS |
| `tests/acis3d.test.js`, `tests/acis3d-fixtures.js` | Sınamalar ve kendi ürettiğimiz SAT/SAB fikstürleri |

Sıcak dosyalara dokunulmadı; `src/view3d.js` değişmedi (POLYFACE ve ağlar da sağlayıcıyla çizilir). Paylaşılan dosyada tek küçük ekleme: `src/dxfpass.js` taramasında `ACDSDATA` bölümü okunur ve SAB verisi ilgili varlığın geçiş kaydına (`_pass.sab`) bağlanır (yazım: [uyum-ikinci-tur-b](uyum-ikinci-tur-b.md)).

Uyarlama kaynağı: ezdxf `src/ezdxf/tools/crypt.py` ve `src/ezdxf/acis/{sat,sab,entities,const}.py` (MIT lisansı, © 2022-2024 Manfred Moitzi). Kod kopyalanmadı; kayıt düzeni, SAB etiket kodları, şifre tablosu ve topoloji alan sıraları JS'te yeniden yazıldı. ezdxf yalnız düzlemsel yüzleri okur; analitik yüzeyler ve üçgenleme VoltCAD'e özgüdür.

## Komutlar ve ayarlar

| Komut / değişken | İşlev |
|---|---|
| **ACISRAPOR** (`ACISREPORT`, `ACISRAPORU`) | Çizimdeki ACIS varlıkları ve POLYFACE / ağlar: yer (model, pafta, blok), tür, tanıtıcı, katman, biçim (SAT/SAB), yüz sayısı, çizilen, **desteklenmeyen** (türüyle: `spline ×3` …), üçgenlenemeyen, yaklaşık kenar, üçgen sayısı, durum. Menü: **Araçlar → Bakım ve tanılama → ACIS / POLYFACE raporu**. |
| **ACISTESS** (sistem değişkeni) | Yüz üçgenleme açı adımı, derece (1–30, varsayılan 5). Çizimle saklanır (`.vcad`). Küçük değer daha düzgün yüzey ve daha çok üçgen demektir. |
| Rapor motoru kaynağı `acis` | `.vform` şablonlarında `"source": "acis"` ile aynı satırlar. Alanlar yukarıdaki sütunlardır; pencerede gösterilmeyen **ACIS sürümü** (`version`) ve **Alan** (`area`) da kullanılabilir. |

3B görünüm açıldığında (3B düğmesi) ACIS katıları ve POLYFACE ağları kendiliğinden çizilir; açılış iletisinden sonra "N ACIS katısı, M POLYFACE/ağ çizildi — K yüz çizilemedi (ACISRAPOR)" özeti gösterilir. Görsel stiller, Z / keyfi kesit düzlemi ve kapakları, 3B ölçüm köşe yakalama, 3DEXPORT/STLOUT, KESIT2B/FLATSHOT bu geometriyi de görür (`collect3D`).

## Veri yolu

| Giriş | ACIS verisinin yeri | Okunan |
|---|---|---|
| DXF R2000–R2010 (AC1015–AC1024) | 3DSOLID/REGION/BODY `AcDbModelerGeometry` altındaki 1 (satır) ve 3 (satır devamı) grupları, şifreli | SAT (ACIS sürüm 106–21800) |
| DXF R2013+ (AC1027+) | Varlıkta veri yok; `ACDSDATA` bölümündeki `ACDSRECORD` ("AcDbDs::ID" → 320 tanıtıcı, "ASM_Data" → 94 bayt sayısı + 310 onaltılık) | SAB (`ACIS BinaryFile` / `ASM BinaryFile4`) |
| DWG R13–R2010 | libredwg-web; `extractDwgAcis` SAT metnini `_pass.sat`'a koyar | SAT |
| DWG R2013+ | Varlıktaki SAB (uzunluğu dynapi alanından) ya da `AcDb:AcDsPrototype_1b` bölümü (`src/dwg/acds.js`, yalnız R2013 ve R2018) | SAB |
| POLYFACE / M×N ağ (DXF) | `dxfpass` ham POLYLINE + VERTEX/SEQEND alt kayıtları | 3B yüz + kenar |

Şifre çözümü (DXF): boşluk aynen kalır, diğer bayt `c → 159 − c` (ezdxf tablosu: 0x41–0x5E aralığında `0x41 + (0x5E − c)`, kalanında `c XOR 0x5F`; ikisi de aynı eşleme). DXF dizgi kuralı gereği şifreli metinde `^ ` (şapka + boşluk) tek `^` karakteridir ve `A`'ya çözülür.

## Model

Dosyadaki AutoCAD 3B katıları (3DSOLID, BODY, REGION) yüzey yüzey okunur ve ekranda üçgen ağıyla gösterilir. Okunan yüzeyler düzlem,
koni / silindir, küre ve tor; kenarlar doğru ve elipstir. Tanınmayan yüzeyi olan katıda neyin gösterilemediği bildirilir.

<!-- geliştirici -->
SAT dosyası üç üst bilgi satırı (sürüm, kayıt / varlık sayısı, bayrak; ürün kimliği; birim) ve `#` ile biten kayıtlardan oluşur. Kayıt: ad (`plane-surface`, `coedge` …), öznitelik işaretçisi (`$n`), sürüm ≥ 700'de kimlik tamsayısı ve (topoloji / geometri kayıtlarında) "pattern" işaretçisi, ardından veri. `@n` önekli dizgiler tek belirteçtir; `-N` sıra numaraları atlanır; `End-of-ACIS-data` / `End-of-ASM-data` / `Begin-of-ACIS-History-data` okumayı bitirir. SAB aynı kayıtları etiketli ikili belirteçlerle taşır (tamsayı, double, dizgi, işaretçi, mantık, konum/yön vektörü, alt tür ayraçları, kayıt sonu).

Okunan alanlar (veri bölümü, sırayla; işaretçi okuyucu araya giren sayıları — sürüm ≥ 500 kenar parametreleri, yalnız SAB'de bulunan tamsayılar — atlar):

| Kayıt | Alanlar |
|---|---|
| body | lump, wire, transform |
| lump | next, shell, body |
| shell | next, subshell, face, wire, lump (alt kabuktaki yüzler: kabuğu bu gövdeye ait her yüz kaydı) |
| face | next, loop, shell, subshell, surface, `reversed`/`forward`, `double`/`single` |
| loop | next, coedge, face |
| coedge | next, prev, partner, edge, `reversed`/`forward`, loop, pcurve |
| edge | start_vertex, end_vertex, coedge, curve, `reversed`/`forward` |
| vertex | edge, point (son işaretçi) |
| transform | 3×3 dönme (satır vektörü: p' = p·R + t), öteleme, ölçek (3×3'e çarpılır) |
| plane-surface | kök, normal, u yönü |
| cone-surface | taban elipsi (merkez, eksen, büyük eksen vektörü, oran), [elips aralığı], sin α, cos α, [u ölçeği] — silindir: sin α = 0 |
| sphere-surface | merkez, yarıçap (eksi: normal içe), u yönü, kutup |
| torus-surface | merkez, eksen, büyük yarıçap R, küçük yarıçap r (eksi: normal içe), u yönü |
| straight-curve / ellipse-curve | kök + yön / merkez, normal, büyük eksen vektörü, oran |

Yüzey parametrelemeleri (u açı, v yükseklik / enlem / tüp açısı):

- Koni / silindir: `P(u, h) = c + h·n + k(h)·(R cos u·û + ρR sin u·ŵ)`, `k(h) = 1 + h·tan α / R`, `tan α = sin α / cos α`; tepe `h = −R / tan α`. cos α < 0 normalin eksene döndüğünü (delik yüzü) gösterir.
- Küre: `P(u, v) = c + r(cos v (cos u·U + sin u·W) + sin v·P̂)`, `v ∈ [−π/2, π/2]`; kutuplar tekil.
- Tor: `P(u, v) = c + (R + r cos v)(cos u·U + sin u·W) + r sin v·N`; u ve v periyodik.

Yüz normali = yüzey normali × (yüz `reversed` ise −1). Halka yönü ACIS kuralıyla: yüz normali izleyiciye bakarken yüz, yarı kenar zincirinin **solundadır** (dış halka saat yönü tersine, delikler saat yönünde).
<!-- /geliştirici -->

## Üçgenleme

1. **Kenarlar** bir kez örneklenir (komşu yüzler aynı sınır noktalarını paylaşır). Doğru: iki uç. Elips/daire: başlangıç ve bitiş köşesinin açısından, kenar yönüne göre (`forward`: açı artar, eğri normaline göre saat yönü tersine) en çok `θ = ACISTESS` adımla; mutlak tolerans verilirse `θ ≤ 2·acos(1 − tol/R)`. Başlangıç = bitiş köşesi ise tam daire. `intcurve` (spline kesişim eğrisi) kenarlar kayıttaki yaklaşık B-spline ile örneklenir. B-spline yoksa ya da eğri kenarın köşelerinden geçmiyorsa uçlar arasında doğru parçası kullanılır ve kenar "yaklaşık kenar" sayılır.
2. **Parametre düzlemi**: halka noktaları `(u, v)`'ye taşınır; periyodik yönde açı sürekli açılır, tekil noktalar (kutup, tepe) önceki ve sonraki u değeriyle iki kez yazılır. Sarım sayısı `(ku, kv)` sıfır olan halkalar büzülebilir (dış sınır / delik), olmayanlar çevreseldir.
3. **Bölge**: iki çevresel halka (silindir şeridi, küre kuşağı, delik yüzü) `u = u_s` dikişinde kesilip tek çokgene birleştirilir; tek çevresel halka yüzeyin sınır kotuna kapatılır (koni tepesi, küre kutbu; taraf yüz yönünden). Dikiş, büzülebilir halkaların kapsamadığı en geniş açı aralığının ortasına konur. Kapalı yüzeyde (küre, tor) yalnız delik varsa dış sınır tüm parametre alanıdır; halkasız küre / tor yüzü tam yüzeydir. Açık yüzeyde (düzlem, silindir, koni) en büyük alanlı halka dış sınırdır (yön hatasına dayanıklı).
4. **Izgara üçgenleme**: bölge, açı adımı boyutundaki parametre ızgarasının hücrelerine Sutherland–Hodgman ile kırpılır (dışbükey hücreye kırpma, içbükey çokgende de alanı korur) ve her hücre Earcut ile (three.js) üçgenlenir. Doğrusal yönde (silindir / koni üreteçleri) yalnız u şeritleri kullanılır. Tor'da u adımı `√((R + r)/r)` ile sıklaştırılır (iki yönde eşit kiriş hatası). Uzun ince "yelpaze" üçgenleri kullanılmaz; bunlar eğri yüzeyde katlanarak alanı büyütür (Schwarz feneri etkisi).
   **Üçgen bütçesi**: tek yüzün tahmini ızgara üçgeni (`2·n_u·n_v`) 120 000'i (`maxFaceTris`) ya da modelin kalan bütçesini (1,5 milyon üçgen) aşarsa adım `k = √(tahmin / bütçe)` (tek yönlü ızgarada `k = tahmin / bütçe`) katına büyütülür, inceltme toleransı da `k²` ile ölçeklenir (kiriş hatası adımın karesiyle büyür). Böylece ince tor (halka, boru dirseği, kablo halkası; R/r = 1000) ACISTESS = 1°'de bile ~122 000 üçgende kalır (alan −%0,09); bu yüzler raporda `coarse` sayılır.
5. **İnceltme**: kenar orta noktası ya da ağırlık merkezinin yüzeyden uzaklığı (kiriş hatası) `2,2·s` üstündeyse üçgen en hatalı kenarından ikiye bölünür; `s = R·(1 − cos(θ/2))` (R: eğrilik yarıçapı; tor'da r). Hücre köşegeni bir adımdan uzun olduğu için eşik `2,2·s`'dir.
6. Üçgenler yüz normaline göre yönlendirilir (kapalı katının yönlü hacmi pozitif), gövde dönüşümü uygulanır, sıfır alanlılar atılır. Düzlemsel yüzler doğrudan Earcut ile (delikli) üçgenlenir.

Doğruluk (ACISTESS = 5°): küp %0, silindir −%0,06, küre −%0,11, yarım küre −%0,12, delikli plaka +%0,004, koni −%0,06, tor −%0,05 (alan); hacimler ±%0,2 içinde. Çember çokgen yaklaşımında alan oranı yaklaşık `1 − θ²/6`'dır (θ = 5° → −%0,13).

## Görüntü ve dönüşüm

- 3B sağlayıcı (`registerView3dProvider`): ACIS üçgenleri `triArray`, B-rep kenarları `edge` (gölgeli+kenar stilinde koyu çizgi) olarak verilir. Varlığın `_xf` matrisi (TAŞI / DÖNDÜR / ÖLÇEKLE / AYNALA sonrası) ve blok ekleme matrisi uygulanır. Z ölçeği = `_xf`'in benzerlik ölçeği (`√|det|`, kernel3d `xfMesh` ile aynı kural) × blok eklemelerinin birikmiş işaretli Z ölçeği (`collect3D` `scaleZ` kopyasındaki `_zs`: INSERT `zScale` × OCS işareti, iç içe bloklarda çarpılarak; ör. 25,4 / 0,001 birim dönüşümlü bloklar, `zScale = −1` aynası). Üçgen yönü 3B determinantın işaretinden (`det(M₂ₓ₂) · zs < 0` → çevrilir) belirlenir; böylece aynalı blokta kapalı katının yönlü hacmi pozitif kalır. Kaynağı okunamayan varlık yerleşik "okunamayan katı" sayımına düşer.
- Plan görünüşü (`registerEntityTess`): <!-- geliştirici -->ACIS kenarlarının XY izdüşümü (seçim ve yakalama için ilkel). Yerel VoltCAD REGION çizimi (`src/ext/region.js`) korunur: kanca sarmalanır, `loops` dizisi olan bölge eskisi gibi çizilir.<!-- /geliştirici --> DWG açılışında işçide (perfworker, eklentisiz) hazırlanan boş ilkeller yükleme kancasında yeniden kurulur.
- Ağlar önbelleklenir (varlık + ACIS verisi kimliği + açı); aynı SAT metnine sahip kopyalar ağı paylaşır.

## POLYFACE ve çokgen ağı

DXF başvurusundaki POLYLINE / VERTEX grupları: POLYLINE 70 bayrağı 64 çok yüzlü ağ (71 köşe, 72 yüz sayısı), 16 M×N ağ (71 M, 72 N; 1 M yönünde kapalı, 32 N yönünde kapalı; 4 yüzey uydurulmuş, 73/74 yoğunluklar). VERTEX 70: 192 ağ köşesi, 128 yüz kaydı (71–74 köşe sırası, 1 tabanlı; **eksi değer o köşeden başlayan kenarın görünmez olduğunu** belirtir), 16 çerçeve denetim noktası, 8 uydurma köşesi. Yüzler köşegenle üçgenlenir, yalnız görünür kenarlar çizilir; yumuşatılmış M×N ağda 73×74 uydurma köşesi varsa onlar kullanılır. VoltCAD katılarının (VSOLID) POLYFACE parçaları yeniden açılışta zaten VSOLID olarak geri kurulur (`kernel3d.md`); bu birim yalnız kalan (yabancı) POLYFACE / ağları çizer.

## Varsayımlar ve sınırlar

- Desteklenen yüzeyler: düzlem, dairesel / eliptik silindir ve koni, küre, tor. **spline / NURBS, meshsurf, offset, sweep ve diğer yüzeyler çizilmez**; türüyle sayılır (ACISRAPOR "Desteklenmeyen türler").
- `intcurve` kenarları (iki eğri yüzün kesişimi; ör. silindire dik silindir) kayıttaki yaklaşık B-spline (`nubs` / `nurbs`) ile örneklenir (`src/acis/bs3.js`). Eğri kenarın köşelerinden geçmiyorsa ya da kayıt başka alt türe başvuruyorsa (`ref`) uçlar arası doğru kullanılır (raporda "yaklaşık kenar"). Gerçek AutoCAD `intcurve` verisiyle doğrulanmadı.
- Çift periyodik halka (tor üzerinde iki yönde birden dolanan halka), ikiden çok çevresel halka ve sınırsız yüzler üçgenlenmez ("üçgenlenemeyen" + neden).
- DXF 2004 ve DWG R2000 kaydında SAB verisi SAT 4.00 metnine çevrilir (`src/acis/sabsat.js`). Spline yüzeyli, toleranslı ya da telli gövdeler çevrilemez; bu kayıtlarda kaybolur ve raporlanır. R2013+ DXF kaynak yamasında veri `ACDSDATA`'da kalır.
- Geometri dışı ACIS verisi (geçmiş verisi, öznitelikler, renk öznitelikleri) okunmaz; renk varlığın katman / nesne renginden gelir.
- Plan görünüşü kenar izdüşümüdür; gizli çizgi yoktur (FLATSHOT ile alınabilir).
- ACIS yazma yoktur; ACIS katısı TAŞI/DÖNDÜR/ÖLÇEKLE/AYNALA ile XY'de dönüştürülebilir (`_xf`). Z'de ya da eğik dönüşüm uygulanmaz (atlanır, iletide yazar).
- **Katı komutları** (`src/acis/solid.js`): 3DSOLID / BODY bütün yüzleri çözülebiliyorsa kapalı ağa çevrilir ve kernel3d komutlarına girer. MASSPROP salt okunurdur: iki açı adımındaki ağ değerleri birleştirilir (Richardson); düz yüzlü katıda kesin, eğri yüzlüde bağıl hata ~1e-5, spline kenarlıda ~1e-4. Çevirme ana iş parçacığında yapılır (tor gibi ağır katıda 1–2 s; Esc yalnız sonraki hesabı keser). IFC dışa aktarımı bu katıları kapalı gövde olarak yazar; çözülemeyen katı uyarıda sayılır.
- **MESH** (AcDbSubDMesh; `src/acis/subdmesh.js`) DXF'ten okunup planda ve 3B görünümde çizilir: denetim ağı, nesnenin yumuşatma düzeyi kadar Catmull–Clark ile bölünür (kıvrım değerleri ve açık sınırlar dahil; en çok ~200 000 yüz). Yüz bazlı renk / malzeme geçersiz kılmaları okunmaz; MESH düzenleme ve DWG'den okuma yoktur. Kapalıysa CONVTOSOLID ile katı olur.

## Sınama verisi

<!-- geliştirici -->`tests/acis3d-fixtures.js` küçük bir SAT/SAB yazıcısıyla (SAB kodlayıcı geometri alanlarını kayıt düzenine göre konum / yön / double olarak tipler; eğri yüzler SAB yolunda da sınanır) analitik katıları kendisi üretir (küp, silindir, küre, yarım küre, delikli plaka, koni, tor, spline yüzlü küp); kayıt düzeni ezdxf'in ACIS sınama örnekleriyle aynı biçimdedir, veri kopyalanmadı.<!-- /geliştirici --> Gerçek AutoCAD verisi olarak depodaki `samples/example_2000.dxf` (iki REGION, bir 3DSOLID, bir POLYFACE) kullanılır.
