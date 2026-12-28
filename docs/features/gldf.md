# GLDF ve L3D armatür verisi içe aktarma (Dalga 2d — L4)

**Ne yapar:** Üreticilerin yayımladığı GLDF kaplarını (`.gldf`) okur. Ürün varyantlarını listeler, seçilen her varyantı FOTOMETRİ armatür tipi kitaplığına ayrı bir tip olarak ekler. Tip; fotometri dosyasını (içindeki LDT ya da IES), güç ve sürücü bilgisini, acil durum ve sensör verisini, IP/IK, güvenlik sınıfı ve ömür bilgisini taşır. Varyantın L3D geometrisi (`structure.xml` + OBJ) projeye eklenir ve 3B görünümde armatürlerin yerinde, ışık yayan yüzeyleri parlak renkte çizilir. Bağımsız `.l3d` dosyası da mevcut bir tipe bağlanabilir.

Kod:
- `src/light/gldf.js`: GLDF kabı ve `product.xml` okuyucu, varyant çözümü (saf, DOM yok).
- `src/light/l3d.js`: L3D kabı, `structure.xml`, OBJ/MTL okuyucu, hiyerarşinin düzleştirilmesi, ışık yayan yüzeyler, sıkıştırılmış saklama, yerleşim matrisi (saf).
- `src/ext/gldf.js`: komutlar, varyant seçim diyaloğu, bilgi diyaloğu, dosya içe aktarıcıları, 3B görünüm eklentisi.
- Testler: `tests/gldf.test.js`, `tests/gldf-ext.test.js`; sentetik fikstürler `tests/gldf-fixtures.js` (kurgusal üretici, gerçek veri yok).

## Komutlar

| Komut (takma adlar) | İş |
|---|---|
| `GLDFIMPORT` / `GLDFAL` / `GLDFICEAKTAR` / `GLDFİÇEAKTAR` | `.gldf` (ya da `.l3d`) dosyası seçtirir. GLDF için varyant seçim diyaloğu açılır. |
| `L3DATTACH` / `L3DEKLE` / `L3DBAGLA` | `.l3d` dosyasını seçilen armatür tipine geometri olarak bağlar. |
| `GLDFINFO` / `GLDFBILGI` / `GLDFBİLGİ` | GLDF/L3D'li tiplerin veri sayfası; 3B gösterimi aç/kapa; geometri silme; kullanılmayanları temizleme. |

Dosya açma (sürükle-bırak / Aç) ile gelen `.gldf` ve `.l3d` dosyaları da aynı akışa girer (`registerFileImporter`). Menüde GLDFIMPORT `Dosya → İçe aktar`, L3DEKLE ve GLDFBILGI `Elektrik → Aydınlatma` altındadır.

**Varyant seçim diyaloğu:** her varyant için ürün numarası, Φ, P, CCT, Ra, acil / sensör / L3D işaretleri, fotometri ve geometri dosyası, acil durum (davranış, BLF, süre–akı), sensör türleri, sürücü (arayüz, bekleme gücü) ve uyarılar gösterilir. Okunabilir fotometrisi olmayan varyant seçilemez. Seçenekler:
- **Φ olarak GLDF anma ışık akısını kullan:** işaretlenirse tipin kullanıcı Φ'si, fotometrisi tipe alınan **ana ışık yayanın** `RatedLuminousFlux` değeri olur (çoklu ışık yayanlı varyantta toplam akı değil; toplam yalnız bilgi olarak saklanır) (FOTOMETRİ'de akı ölçeği Φ_GLDF / Φ_dosya). Varsayılan kapalıdır: dağılım ve akı fotometri dosyasından alınır. Mutlak fotometride (IES lamba akısı −1) uygulanmaz.
- **L3D geometrisini projeye ekle** (varsayılan açık).

Eklenen tipler A, B, C… kodlarıyla FOTOMETRİ diyaloğundaki tip tablosunda görünür; kod, Φ, Hm, C0 ve ışık yayan alan orada düzenlenir. Armatürlere atama ARMATURTIPI, öznitelik ya da blok eşlemesiyle yapılır (bkz. `illum.md`).

## Veriler

GLDF dosyasından üretici ve ürün bilgisi, fotometri (LDT / IES), ışık kaynağı ve sürücü verileri, acil aydınlatma verileri, ölçüler ve geometri
okunur.
- Metinde öncelik Türkçe, sonra İngilizce, sonra dosyanın kendi dilidir. Bilinmeyen bölümler atlanır, eksik başvuru hata değil uyarıdır.
- Birden çok ışık yayanı olan üründe hesapta yalnız ilki kullanılır (uyarı verilir); yalnız acil durumda yanan ışık yayan sayılmaz.
- 20 000 üçgenden büyük geometride yalnız dış kutu ve ışık yayan yüzeyler, 4 000 üçgeni aşan ışık yayan yüzeyde onu kapsayan kutu saklanır.
  Projedeki geometrilerin toplamı en çok 1,2 milyon karakterdir.

<!-- geliştirici -->
GLDF (açık şema: github.com/globallightingdata/gldf, **MIT**; sürüm 1.0 öncesi) bir ZIP dosyasıdır: kökte `product.xml`, dosyalar içerik türüne göre klasörlerde (`ldc/`, `geo/`, `sensor/`, `image/` …). Okunan öğeler:

| Bölüm | Okunanlar |
|---|---|
| `Header` | Manufacturer, FormatVersion (major/minor/pre-release), CreatedWithApplication, GldfCreationTimeCode, UniqueGldfId, Author, DefaultLanguage |
| `Files/File` | id, contentType, type (`localFileName` / `url`), ad → kapta dosya (önce içerik türü klasörü, sonra herhangi bir klasörde aynı ad) |
| `Photometries/Photometry` | PhotometryFileReference, DescriptivePhotometry (LOR, etkinlik, CIE akı kodu) |
| `LightSources` | Fixed/Changeable/MultiChannel: ad, RatedInputPower, RatedLuminousFlux, ColorInformation (CCT, Ra), ömür |
| `ControlGears/ControlGear` | ad, NominalVoltage (aralık/sabit, AC/DC, frekans), StandbyPower, PowerConsumptionControls, Dimmable, Interfaces |
| `Equipments/Equipment` | ışık kaynağı ve adedi, sürücü ve adedi, RatedInputPower, acil BLF / akı |
| `Emitters/Emitter` | FixedLightEmitter / ChangeableLightEmitter / MultiChannelLightEmitter (emergencyBehaviour, fotometri, kaynak, sürücü, RatedLuminousFlux, EmergencyBallastLumenFactor / EmergencyRatedLuminousFlux, Rotation), SensorEmitter |
| `Sensors/Sensor` | dosya, DetectorTypes, DetectionMethods, DetectorCharacteristics |
| `Geometries` | SimpleGeometry (Cuboid / Cylinder, Rectangular / CircularEmitter), ModelGeometry (GeometryFileReference, levelOfDetail) |
| `ProductMetaData`, `Variant` | ad / numara / açıklama (çok dilli), Geometry başvuruları (EmitterReference + EmitterObjectExternalName), DescriptiveAttributes: ProductSize, ağırlık, IK, ElectricalSafetyClass, IP kodu, PowerFactor, CLO, LightDistribution, Emergency (DurationTimeAndFlux/Flux@hours, DedicatedEmergencyLightingType), UsefulLife, CustomProperties |

Çok dilli metinlerde öncelik: `tr` → `en` → başlıktaki varsayılan dil → ilk değer. Okuyucu **sürüm toleranslıdır**: ad alanı önekleri atılır, bilinmeyen öğeler yok sayılır, eksik başvurular hata değil uyarıdır.

**Varyant çözümü** (`resolveVariant`): geometri başvurularındaki emitter'lar toplanır. Yalnız acil (`EmergencyOnly`) olmayan ışık yayanlar "ışık" sayılır; okunabilir LDT/IES'i olan ilki tipin fotometrisidir. Birden çok ışık yayan varsa hesapta yalnız ilki kullanılır, hepsi tip kaydında bilgi olarak saklanır (uyarı verilir). Güç: ekipman `RatedInputPower` → ışık kaynağı `RatedInputPower` × adet. Akı: emitter `RatedLuminousFlux` → ışık kaynağı akısı × adet. Geometri dosyası seçiminde `Medium` ayrıntı düzeyi önceliklidir (proje boyutu).

**Tip kaydı** (`extData('photometry').types[i]`, mevcut phfile.js kaydına ek alanlar): `name` = varyant adı, `emitL`/`emitW` = L3D'deki ilk ışık yayan nesne (dikdörtgen sizeX × sizeY; daire çap × çap) ya da basit geometrinin yayıcısı [m], `gldf` = {kaynak, üretici, ürün, varyant, numara, Φ, P, η = Φ/P [lm/W], CCT, Ra, sürücü, acil, sensörler, IP, IK, sınıf, cos φ, ömür, boyutlar, ışık yayanlar, geometri {tür, dosya, hash}}. Fotometri metni phfile.js'nin hash'li, sıkıştırılmış dosya deposunda tutulur (aynı içerik bir kez).

**Geometri deposu** (`extData('gldf')`): `{geoms: {hash: kayıt}, show3d}`. Kayıt düzleştirilmiş ağdır: sınır kutusuna göre 16 bit nicemlenmiş, deflate + base64 üçgen dizileri (renk başına gövde + ışık yayan), LEO listesi, üçgen sayısı. Nicemleme hatası ≤ kutu boyu / 65535 (60 cm armatürde < 0,01 mm). 20 000 üçgenden büyük ağlarda yalnız sınır kutusu ve ışık yayan yüzeyler saklanır. Işık yayan yüzeyler de sınırlıdır: 4 000 üçgeni aşarsa (ör. tüm yüzleri atanmış yoğun ağ) yalnız onları kapsayan kutu saklanır (`emissiveSimplified`); böylece tek bir geometri proje geometri sınırını dolduramaz. Projede toplam geometri sınırı 1,2 M karakterdir (tarayıcı yerel deposu kotası). Her şey `.vcad` proje verisiyle kaydedilir; DXF'e yalnız armatür ataması (`_illum` XDATA, illum.md) yazılır.
<!-- /geliştirici -->

## L3D geometrisi

L3D (github.com/globallightingdata/l3d, **MIT**, telif "DIAL - RELUX") bir ZIP dosyasıdır: `structure.xml` + her `GeometryFileDefinition` için kendi klasöründe OBJ (+ MTL). Okunan öğeler: Header, GeometryDefinitions (id, filename, units), Structure/Geometry (partName, Position, Rotation, GeometryReference), Joints/Joint (Position, Rotation, X/Y/ZAxis Min/Max/Step, DefaultRotation, alt Geometries), LightEmittingObjects (Rectangle sizeX/sizeY ya da Circle diameter), LightEmittingSurfaces (LightEmittingObjectReference, FaceAssignment / FaceRangeAssignment).

Dönüşüm zinciri (her parça için, armatür çerçevesinde metre):

M_parça = M_üst · T(pos) · Rz(z) · Rx(x) · Ry(y), eklemde ayrıca · R(eklem açısı); OBJ köşesi p_m = M_parça · (birim çarpanı · p_obj).

Birim çarpanları: m 1, dm 0,1, cm 0,01, mm 0,001, in 0,0254, ft 0,3048, yd 0,9144. OBJ'de `v`, `f` (v, v/vt, v//vn, v/vt/vn, negatif indeks), `g`/`o`, `usemtl`, `mtllib` okunur; çokgen yüzler yelpaze üçgenlemesiyle bölünür. MTL'den yalnız `Kd` rengi alınır. Eklem açısı: kullanıcı açısı yoksa `DefaultRotation`, eksen Min/Max aralığına kırpılır.

**Işık yayan yüzeyler:** FaceAssignment'ta gösterilen OBJ yüzleri gövdeden ayrılır ve parlak (aydınlatmadan etkilenmeyen) malzemeyle çizilir. Yüz ataması olmayan parçada LEO şekli (dikdörtgen / 24 kenarlı daire) yayılma yönünde 0,5 mm öne alınarak çizilir.

**Çizime yerleşim** (3B görünüm, `registerView3DAddon`): armatür örnekleri FOTOMETRİ ile aynı kurallarla çözülür (tip, montaj Z, eğim, yanal eğim, C0 ek dönüşü, ayna). Dünya matrisi

p_dünya = pos + R · diag(1, s, 1) · p_m / toM

<!-- geliştirici -->R = illum.js `poseMatrix(rotZ + C0_tip, eğim, s·yanal eğim)`, s = +1 / −1 (aynalı ekleme), pos = (ekleme x, y; montaj Z / toM), toM = çizim birimi → metre.<!-- /geliştirici --> L3D başlangıç noktası montaj noktasıdır (armatür altına doğru uzanır). Basit GLDF geometrisi (Cuboid / Cylinder, mm) montaj noktasının altına gövde, alt yüzüne yayıcı olarak çizilir. Görünüm kamera konumunu değiştirmeden yenilenir; `GLDFBILGI`'de kapatılabilir.

## Kabuller ve sınırlar

- <!-- geliştirici -->GLDF şeması 1.0 öncesidir; öğe adları açık XSD'den alınmıştır, ileride değişebilir (okuyucu tolerans gösterir, test fikstürleri güncellenir). Şema metni ya da örnek dosyalar depoya kopyalanmamıştır; fikstürler sentetiktir.<!-- /geliştirici -->
- Fotometri biçimleri: EULUMDAT ve IES LM-63 (tip C; tip B C'ye çevrilir, TILT desteklenir — `illum.md`). TM-33 / XML fotometri ve spektrum dosyaları okunmaz. `type="url"` dosyalar **indirilmez** (uyarı).
- **L3D dönüş sırası:** belge "ZXY" der; bu modül Rz·Rx·Ry (yerel eksenlerde önce Z, sonra X, sonra Y) uygular — çok eksenli dönüşte üretici örneğiyle doğrulanmalıdır. Tek eksenli dönüşte sıra fark etmez.
- **Işık yayma yönü:** L3D belgesi tanımlamaz; LEO'nun yerel −Z yönünde yaydığı ve yerel +X'in C0 olduğu kabul edilir (VoltCAD tip C çerçevesiyle aynı). Asimetrik armatürde C0 yönü üretici belgesiyle doğrulanmalıdır.
- `FaceAssignment groupIndex`: verilirse indeks o OBJ grubundaki yüz sırasıdır, verilmezse dosyadaki tüm yüzlerin sırasıdır (kabul).
- Ürün boyutu (ProductSize): Width C0–C180 doğrultusu (tipte L), Length C90–C270 doğrultusu (W) — şemadaki açıklamaya göre.
- Hesap yalnız ana ışık yayanla yapılır; çoklu ışık yayanlı (ör. dolaylı + dolaysız ayrı fotometrili) armatürlerde diğer bileşenler hesaba girmez (uyarı). Acil durum verisi (BLF, süre–akı) ve sensör verisi saklanır ve gösterilir; acil aydınlatma hesabı (EN 1838<!-- geliştirici -->, birim L5<!-- /geliştirici -->) ve sensör kapsama hesabı bu birimde yapılmaz.
- Eklem açıları içe aktarmada varsayılan değerleriyle sabitlenir (armatür başına eklem ayarı yoktur; projektör yönü ARMATURTIPI eğimiyle verilir).
- Dokular (vt, map_Kd) ve normaller yok sayılır; renk MTL Kd'dir.
- Kapalı katalog biçimleri (ULD, ROLF, katalog eklentileri) okunmaz. Üretici verisi kullanıcının sorumluluğunda projeye gömülür; VoltCAD dağıtmaz.
- Okuma sınırları: açılmış toplam ≤ 200 MB, ≤ 5000 dosya (bozuk / kötü niyetli kaplara karşı).

Standart notu: Bu birim veri biçimi okur, hesap formülü eklemez. Fotometri verisinin sunumu EN 13032-1/-2 kapsamındadır (madde numarası verilmeden yalnız atıf); hesap kuralları ve kabulleri `illum.md` ve `photometry.md`'dedir.
