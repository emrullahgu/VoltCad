# IFC4 dışa aktarma (elektrik nesneleri + mahaller) ve IDS doğrulama (Dalga 3D, ifcout)

<!-- geliştirici -->Kaynak: Dalga 3 planı §2.1 "ifcout"; genel yol haritası §4 Dalga 3 "IFC4 dışa aktarma + IDS" ve §5 BIM satırı; diğer araçlar
araştırması §8.2. VoltCAD kendi veri modelinde kalır.<!-- /geliştirici --> IFC bir değişim biçimidir: çizim ince bir bağdaştırıcıyla IFC4'e
yazılır. Kapsam elektrik nesneleri ve mahallerdir; tam BIM ve iki yönlü senkron yoktur (plan §0 madde 8). İçe aktarma
(ifcin, `docs/features/ifcin.md`) ile aynı STEP okuyucusu, dışa aktarılan dosyayı yeniden açıp doğrulamak için kullanılır.

| Dosya | Görev |
|---|---|
| `src/ifc/collect.js` | Çizim + pano projesi → yansız dışa aktarma modeli (öğe listesi, devreler) |
| `src/ifc/export.js` | Öğe listesi → IFC4 STEP metni; yeniden açma denetimi (`verifyExport`) |
| `src/ifc/psets.js` | Sınıf / PredefinedType tablosu, standart özellik ve miktar kümeleri, `Pset_VoltCAD` |
| `src/ifc/guid.js` | SHA-1, UUID sürüm 5, IFC GlobalId sıkıştırma (belirlenimci GUID) |
| `src/ifc/stepwrite.js` | STEP fiziksel dosya yazıcı (değer kodlaması) |
| `src/ifc/ids.js` | XML okuyucu, IDS 1.0 okuma, IFC görünümü, doğrulama, CSV rapor, web-ifc sayımı |
| `src/ext/ifcout.js` | Komutlar, ayar diyaloğu, kaydetme, ifcin yükleyicisiyle yeniden açma, IDS rapor diyaloğu |
| `src/ext-api.js` (`d3d/ifcout`) | `registerIfcExportContributor(fn)`, `ifcExportContributions(ctx)` |
| `tools/validate/ids/` | Örnek IDS, örnek IFC üretici, IfcOpenShell ifctester ile doğrulama betiği (yalnız geliştirici) |
| `tests/ifcout-*.test.js` | Kabul testleri (`ifcout-fixture.js` kurgusal örnek çizim) |

## 1. Komutlar

| Komut | Takma adlar | İşlev |
|---|---|---|
| `IFCVER` | `IFCEXPORT`, `IFCDISAKTAR`, `IFCDIŞAKTAR` | Ayar diyaloğu açılır. Çizim IFC4 dosyasına yazılır ve kaydedilir. Ardından dosya yeniden açılıp denetlenir (§8) ve özet ileti verilir. |
| `IFCIDS` | `IDSDENETLE`, `IDSCHECK` | IDS dosyası seçilir. Doğrulanacak model sorulur: bu çizimin IFC4 çıktısı ya da seçilen herhangi bir IFC dosyası. Belirtim başına GEÇTİ / KALDI / ATLANDI raporu gösterilir; rapor CSV olarak kaydedilebilir. |

Menü: **Dosya → Dışa aktar** altında "IFC4 dışa aktar — elektrik nesneleri, mahaller…" ve "IDS ile IFC doğrula…". IFC4 çıktısı üst çubuktaki **Dışa aktar ▾** listesinde de vardır.

**Ayar diyaloğu:**
- kat adı ve kat kotu; proje, bina ve arsa adları;
- koordinat: çizim birimleri ya da içe aktarılmış bir IFC modeline hizalama (§4.3);
- içerik: semboller, koruma cihazları, kablolar, tavalar, odalar, VSOLID, planda sembolü olmayan panolar;
- montaj yükseklikleri; `Pset_*.Status` (yeni / mevcut / geçici / sökülecek);
- kablo gövdesi: üçgen ağ, IfcSweptDiskSolid ya da yalnız eksen;
- VoltCAD kümesi (açık / kapalı, ad); tip nesneleri; devreler; kapalı katmanları atla;
- blok eşlemesi (§4.2).

## 2. IFC4 yazıcı

Plan, yazmayı web-ifc'nin yazma API'siyle öngörür. web-ifc bu dalda paketlenmedi: paralel birleştirme kuralı gereği
`package.json` değiştirilemez (ifcin §2.3 ile aynı durum). Bu yüzden yazıcı yerleşiktir (`src/ifc/stepwrite.js`). Kod
ISO 10303-21 değer sözdizimine göre yeniden yazıldı. Değerler şöyle kodlanır:

| Değer | Kodlama |
|---|---|
| Dizgi | `'…'`; tek tırnak ve ters bölü ikilenir; ASCII dışı karakter `\X2\hhhh\X0\` (BMP dışı `\X4\…\X0\`) |
| Gerçek sayı | Her zaman nokta içerir: `1.`, `0.25`, `1.5E-07`. −0 → `0.`. Kayan nokta gürültüsü 15 anlamlı haneye yuvarlanır. |
| Tam sayı | Noktasız |
| Numaralandırma, başvuru, eksik, türetilmiş | `.ENUM.`, `#n`, `$`, `*` |
| Türlenmiş değer | `IFCPOWERMEASURE(36.)` |

Satır sırası ekleme sırasıdır. Aynı girdi ve aynı zaman damgası bayt bayt aynı dosyayı verir. Zaman damgası yalnız
`FILE_NAME` ve `IfcOwnerHistory.CreationDate` içindedir.

**Birimler (SI):** metre, m², m³, radyan, watt, amper, volt, hertz (`IfcUnitAssignment`).

**Başlık:** `FILE_DESCRIPTION(('ViewDefinition [ReferenceView_V1.2]'),'2;1')`, `FILE_SCHEMA(('IFC4'))`.

## 3. Belirlenimci GlobalId

`IfcGloballyUniqueId` 128 bitlik bir GUID'in 22 karakterlik gösterimidir. Alfabe `0-9 A-Z a-z _ $` (64 simge) şeklindedir.

**Sıkıştırma.** GUID'in kanonik 16 baytı b₀ … b₁₅ olsun:

- b₀ → 2 hane. İlk hane yalnız üst 2 biti taşır, bu yüzden değeri 0–3'tür.
- (b₁ b₂ b₃), (b₄ b₅ b₆) … (b₁₃ b₁₄ b₁₅) üçlüleri → 4'er hane (24 bit = 4 × 6).
- Toplam: 2 + 21 · 6 = 128 bit.

<!-- geliştirici -->`expandGuid` bu işlemin tersidir. Testte 200 GUID kayıpsız gidiş-dönüş yapar.<!-- /geliştirici -->

**UUID sürüm 5 (RFC 9562 §5.5).** u = SHA-1(ad alanı ‖ ad) değerinin ilk 16 baytıdır. Sürüm ve varyant bitleri ayarlanır:
u₆ = (u₆ ∧ 0x0F) ∨ 0x50 ve u₈ = (u₈ ∧ 0x3F) ∨ 0x80. SHA-1, FIPS 180-4 §6.1'e göre yazıldı ve Node `crypto` ile sınandı.
SHA-1 burada güvenlik için değil, standart ve sınanabilir bir karma olarak kullanılır.

**Ad:** `"<belge UID'si>|<anahtar>|<rol>"`.
- **Anahtar.** Anahtar nesnenin kalıcı UID'sidir (`src/uid.js`; .vcad ve DXF 2004 XDATA ile korunur). Pano cetvelinden gelen öğelerde anahtar türetilmiştir: `<pano anahtarı>:cb:<devre no>`, `:rcd:`, `:main`, `:feeder:<tali pano>`. Planda sembolü olmayan panoda anahtar `panel:<ad>` olur.
  Anahtarlar tekilleştirilir: çakışan anahtarın sonuna `+` eklenir (ilk nesnenin GUID'i değişmez). Bu durum aynı panoda aynı numaralı iki devre ya da aynı adlı iki pano cetveli olduğunda ortaya çıkar; dışa aktarma sürer ve uyarı verilir. Bu nesnelerin GUID'i devre / pano sırasına bağlıdır, numaraları düzeltmeniz önerilir.
- **Rol.** Aynı nesneden türeyen kayıtları ayırır: `pset:<küme>`, `rel:<küme>`, `rel:agg`, `rel:type`, `type:<tip anahtarı>`, `circuit:<PANO/DEVRE>` …

**Sonuçlar:**
- Aynı çizim her dışa aktarmada aynı GUID'leri verir. Kat adı, kotu ya da zaman damgası değişse de GUID'ler değişmez.
- .vcad gidiş-dönüşünden sonra GUID'ler aynı kalır (belge UID'si ve nesne UID'leri korunur).
- Nesne silinip yeniden çizilirse yeni UID, dolayısıyla yeni GUID alır.
- UID'si olmayan nesne (eski bir belge, kaydedilmemiş içe aktarma) oturum numarasından anahtar alır ve uyarı verilir.
- Yazıcı GUID çakışmasını denetler ve çakışma varsa hata verir.

## 4. Eşleme ve toplama (`collectExport`)

### 4.1 Sınıflar

IFC4 IfcElectricalDomain ve paylaşılan bina hizmetleri sınıfları kullanılır:

| VoltCAD | IFC4 sınıfı | PredefinedType |
|---|---|---|
| `VC_ARMATUR_PANEL`, `VC_ARMATUR_LINEER`, `VC_APLIK` | IfcLightFixture | POINTSOURCE |
| `VC_SPOT`, `VC_PROJEKTOR` | IfcLightFixture | DIRECTIONSOURCE |
| `VC_ACIL_AYD` | IfcLightFixture | SECURITYLIGHTING |
| ARMATURTIPI atanmış (`e._illum.t`) VoltCAD dışı blok | IfcLightFixture | POINTSOURCE |
| `VC_PRIZ_*` | IfcOutlet | POWEROUTLET |
| `VC_DATA` / `VC_TV` / `VC_TEL` | IfcOutlet | DATAOUTLET / AUDIOVISUALOUTLET / TELEPHONEOUTLET |
| `VC_ANAHTAR`, `VC_ANAHTAR_KOMUTATOR`, `VC_ANAHTAR_VAVIEN` | IfcSwitchingDevice | TOGGLESWITCH |
| `VC_BUTON` | IfcSwitchingDevice | MOMENTARYSWITCH |
| `VC_TALI_PANO` / `VC_ANA_PANO` / `VC_KOMPANZASYON` | IfcElectricDistributionBoard | DISTRIBUTIONBOARD / SWITCHBOARD / USERDEFINED (ObjectType KOMPANZASYON) |
| Pano cetveli: ana şalter, devre kesicileri, tali pano besleme şalterleri | IfcProtectiveDevice | CIRCUITBREAKER |
| Pano cetveli: devre KAK'ları, ana (yangın) KAK | IfcProtectiveDevice | RESIDUALCURRENTCIRCUITBREAKER |
| Linye güzergâhı (`E-LINYE`) | IfcCableSegment | CABLESEGMENT |
| Tava (`_tray`): tava / tel / merdiven / kanal | IfcCableCarrierSegment | CABLETRAYSEGMENT / CABLELADDERSEGMENT / CABLETRUNKINGSEGMENT |
| Oda (E-AYD-ODA) | IfcSpace | INTERNAL |
| VSOLID | IfcBuildingElementProxy | ELEMENT |
| `VC_SAYAC`, `VC_BUAT` | IfcFlowMeter ENERGYMETER, IfcJunctionBox POWER | |
| `VC_DUMAN`, `VC_ISI`, `VC_KAMERA` | IfcSensor SMOKESENSOR / HEATSENSOR, IfcAudioVisualAppliance CAMERA | |

- **Dinamik semboller.** Etkin durum bloğuna göre eşlenir: `VC_DIN_ARMATUR` "Acil" durumu → SECURITYLIGHTING.
- **Tek hat şeması sembolleri.** `VC_MCB`, `VC_KAK`, `VC_SIGORTA` … ve şema / FV / topraklama kategorileri fiziksel konum taşımaz; **yazılmaz**. Koruma cihazları pano cetvelinden gelir; atlanan sayısı bildirilir.
- **Tanınmayan bloklar** (mobilya, antet …) atlanır ve sayıları bildirilir.
- **Gizli katmanlar.** Kapalı / dondurulmuş katmanlar varsayılan olarak atlanır. İçe aktarılmış IFC altlığı hiç yazılmaz.
- **IFC odaları.** İçe aktarılmış IFC mahalleri yazılmaz; yalnız çizimdeki ODA nesneleri yazılır. Mimarın mahalleri onun modelindedir.

### 4.2 Blok eşlemesi

VoltCAD dışı bloklar ayar diyaloğundaki metin alanında eşlenir. Biçim satır başına `BLOK_ADI = IfcSınıf` ya da
`BLOK_ADI = IfcSınıf:TÜR` şeklindedir (ör. `PRIZ_USB = IfcOutlet:POWEROUTLET`). `#` ile başlayan satırlar yorumdur.
Anlaşılmayan satırlar uyarı olarak bildirilir. Geçersiz tür NOTDEFINED olur.

### 4.3 Koordinatlar ve yükseklikler

- **Plan koordinatları.** X = (x − o_x) · s, Y = (y − o_y) · s, Z = z · s.
  - Varsayılan: s = (çizim birimi başına mm) / 1000, o = 0. Çizim orijini IFC orijini olur.
  - **Federasyon.** İçe aktarılmış bir IFC modeli seçilirse onun yerleşimi (ifcin §3: çizim = IFC · k + o) ters çevrilir: s = 1/k, o = (o_x, o_y). Kat adı ve kotu modelin seçilen katından alınır. Böylece elektrik modeli mimarın modeliyle aynı koordinatlarda üst üste biner.
- **Kat yapısı.** Kat kotu `IfcBuildingStorey` yerleşimindedir. Elemanların Z'si kat döşemesine göredir.
- **Montaj yüksekliği** (her nesne için ilk dolu değer):
  1. ARMATURTIPI kotu (m);
  2. nesnenin yükseltisi (INSERT Z ≠ 0);
  3. odadaki armatür için oda tavanı (zf + H);
  4. sembol varsayılanı: aplik 2,2 m, acil 2,4 m;
  5. ayar diyaloğundaki varsayılan.

  Varsayılanlar (PROJE KABULÜ): armatür 2,8, priz 0,4, anahtar 1,1, pano ortası 1,5, kablo 2,9, tava 3,0, dedektör 2,9, sayaç 1,5, buat 2,9, kamera 2,6 m.
- **Gövde yerleşimi.** Tavan nesnelerinde kutunun üstü montaj kotundadır. Priz, anahtar ve panoda kutu montaj kotunda ortalanır.
- **Kablo ve tava Z'si.** Çizimdeki Z kullanılır. Yol tümüyle Z = 0'da ise kablo / tava varsayılan kotuna kaldırılır.

### 4.4 Pano cetveli

Her pano şöyle eşleşir ve yazılır:

- **Eşleşme.** Pano, PANO özniteliği aynı olan pano sembolüyle eşleşir. Sembol yoksa ve seçenek açıksa gövdesiz, kat orijinine yerleşimli bir pano yazılır ve uyarı verilir.
- **Koruma cihazları.** Panoya `IfcRelAggregates` ile bağlanır:
  - ana şalter: In = girilen ana şalter, yoksa hesaplanan ana şalter (`computeProject`);
  - ana KAK (`pn.mainRcd`);
  - her devre için devre kesicisi: In = devrede girilen, yoksa cetvelin seçtiği değer; eğri, kutup sayısı (3F → 3), gerilim, Icn, katalog kimliği;
  - KAK'lı devrede ayrıca KAK: duyarlılık IΔn / 1000 A;
  - her tali pano için besleme şalteri.
- **Gövde.** Cihazlar pano kutusunun içinde DIN modülü sırası olarak yer tutucu kutulardır (18 × 70 × 90 mm).

### 4.5 Kablolar ve tavalar

- **Kablo.** Linye güzergâhı 3B yola çevrilir (yaylar örneklenir). Devre anahtarı `circuitOfRoute` ile bulunur. Kablo adı ve kesiti cetveldeki devreden alınır.
  - Dış çap, devrede `od` girilmişse odur. Girilmemişse tahmindir (<!-- geliştirici -->`src/tray3d.js`, <!-- /geliştirici -->`docs/features/sweeptray.md`; IEC 60502-1 yaklaşımı, doğrulanmalı).
  - Gövde, r = d/2 yarıçaplı sekizgen boru `sweepProfile` ağıdır (döndürmesiz çerçeve, `src/model3d.js`). İsteğe bağlı olarak `IfcSweptDiskSolid` ya da yalnız eksen yazılır.
  - Boy L = Σ |pᵢ₊₁ − pᵢ| (m) `Pset_VoltCAD.Uzunluk`'a yazılır.
- **Tava.** U kesitli süpürme ağıdır. Taban ekseni çizgi üzerindedir; et kalınlığı min(2 mm, w/10, h/4). Ölçüler tavanın genişlik × yükseklik (mm) değerleridir. Bu, sweeptray'deki 3B görünümle aynı kesittir.

### 4.6 Mahaller ve katılar

- **Oda halkası.** Yaylar 32 parça / tam tur ile örneklenir, saat yönünün tersine çevrilir.
  - **Alan** (Gauss alan formülü, Green teoremi): A = ½ Σ (xᵢ·yᵢ₊₁ − xᵢ₊₁·yᵢ).
  - **Çevre:** P = Σ |pᵢ₊₁ − pᵢ|. **Hacim:** V = A · H.
  - **Gövde:** `IfcExtrudedAreaSolid` (IfcArbitraryClosedProfileDef + kapalı IfcPolyline), derinlik H, taban zf.
- **VSOLID ve çözülebilen ACIS katıları.** Dünya ağı IFC metresine çevrilir ve en küçük köşeye göre yerelleştirilir. Kapalı ağ `IfcTriangulatedFaceSet` (Closed = .T.) olarak yazılır. Hacim V = Σ a·(b×c)/6 bağıntısıyla hesaplanır ve `Pset_VoltCAD.Hacim`'e yazılır. Açık ağın yüzleri korunur (Closed = .F.), hacim alanı boş bırakılır ve uyarı verilir.

### 4.7 Katkı kancası

<!-- geliştirici -->`registerIfcExportContributor((ctx) => Item[])` ile başka birimler öğe ekleyebilir. ctx = {doc, xf, heights, project}.<!-- /geliştirici -->
Öğe biçimi `collectExport` öğesidir: {key, cls, pre, name, at, rot, body, p …}. `key` kalıcı ve benzersiz olmalıdır, çünkü
GUID ondan türetilir.

## 5. Özellik ve miktar kümeleri

Küme ve özellik adları ile veri türleri IFC4 ADD2 TC1 özellik kümesi tanımlarından alındı. Standart metni kopyalanmadı.
Numaralandırmalı özellikler `IfcPropertyEnumeratedValue` + `IfcPropertyEnumeration` (IfcLabel değerleri) olarak yazılır.
Listede olmayan değer `OTHER` olur. Boş değerler yazılmaz.

### 5.1 Standart kümeler (örneğe bağlı)

| Sınıf | Kümeler ve özellikler |
|---|---|
| IfcLightFixture | `Pset_LightFixtureTypeCommon`: Reference (katalog kimliği, yoksa blok adı), Status, NumberOfSources, TotalWattage (GUC, W), LightFixtureMountingType (panel / spot RECESSED, diğer SURFACE), LightFixturePlacingType (CEILING / WALL), MaintenanceFactor (odanın MF'si) · `Pset_ElectricalDeviceCommon` |
| IfcOutlet | `Pset_OutletTypeCommon`: Reference, Status, IsPluggableOutlet (güç prizinde .T.), NumberOfSockets · `Pset_ElectricalDeviceCommon`: RatedCurrent 16 A, RatedVoltage 230 / 400 V, NumberOfPoles, HasProtectiveEarth, IP_Code (etanj IP44) |
| IfcSwitchingDevice | `Pset_SwitchingDeviceTypeCommon`: Reference, Status, NumberOfGangs (komütatör 2), SwitchFunction (adi ONOFFSWITCH, vavien DOUBLETHROWSWITCH) |
| IfcElectricDistributionBoard | `Pset_ElectricDistributionBoardTypeCommon` · `Pset_ElectricalDeviceCommon`: RatedCurrent (ana şalter), RatedVoltage (U), NumberOfPoles 3 |
| IfcProtectiveDevice | `Pset_ProtectiveDeviceTypeCommon` · `Pset_ElectricalDeviceCommon`: RatedCurrent, RatedVoltage, NumberOfPoles · KAK'ta `Pset_ProtectiveDeviceTypeResidualCurrentCircuitBreaker`: Sensitivity (A) |
| IfcCableSegment | `Pset_CableSegmentTypeCommon` · `Pset_CableSegmentTypeCableSegment`: NumberOfCores, OverallDiameter (m) |
| IfcCableCarrierSegment | `Pset_CableCarrierSegmentTypeCommon` · türe göre `…CableTraySegment` (NominalWidth, NominalHeight, HasCover), `…CableLadderSegment` (NominalWidth, NominalHeight), `…CableTrunkingSegment` (NominalHeight, NominalLength) |
| IfcSpace | `Pset_SpaceCommon`: Reference, IsExternal .F., NetPlannedArea · `Qto_SpaceBaseQuantities`: Height, FinishCeilingHeight, GrossPerimeter, GrossFloorArea, NetFloorArea, GrossVolume |
| Diğerleri | `Pset_FlowMeterTypeCommon`, `Pset_JunctionBoxTypeCommon`, `Pset_SensorTypeCommon`, `Pset_AudioVisualApplianceTypeCommon`, `Pset_BuildingElementProxyCommon` (Reference, Status) |

"TypeCommon" kümeleri IFC4'te hem tipe hem örneğe uygulanabilir. Örnekteki değerler (güç, devre) nesneye özgü olduğu için
kümeler örneğe bağlanır. Tip nesneleri yalnız ad, ElementType (blok adı) ve PredefinedType taşır.

### 5.2 Birimler

Ölçüler SI'dır: güç W, akım A, gerilim V, uzunluk m, alan m², hacim m³. KAK duyarlılığı amper cinsindendir (30 mA → 0,03).

### 5.3 VoltCAD kümesi

Varsayılan adı `Pset_VoltCAD`'dir. Ad ayarlardan değiştirilebilir; küme tamamen kapatılabilir.

> **Not.** buildingSMART "Pset_" önekini kendi kümelerine ayırır. Plan bu adı istediği için varsayılan böyle bırakıldı.
> Önekin ayrılmış olmasına özen gösteren projelerde ad değiştirilmelidir (ör. `VoltCAD_Elektrik`).

| Özellik | Tür | Kaynak |
|---|---|---|
| UID | IfcIdentifier | Nesnenin kalıcı UID'si |
| Kaynak, Blok, Katman | IfcLabel | Nesne türü, etkin blok adı, katman |
| Pano, Devre, DevreNo, DevreTuru, Faz | IfcLabel | PANO / DEVRE öznitelikleri ya da cetvel ("TP-1/3") |
| Guc | IfcPowerMeasure | GUC özniteliği (W) |
| DT, Islev, Konum | IfcIdentifier / IfcLabel | IEC 81346 öznitelikleri (DT, ISLEV, KONUM; refdes) |
| KatalogKimligi | IfcIdentifier | Sembolün ya da cetvel satırının katalog kaydı |
| ArmaturTipi | IfcLabel | ARMATURTIPI (`e._illum.t`) |
| Kablo, Kesit_mm2, Uzunluk | IfcLabel / IfcReal / IfcPositiveLengthMeasure | Kablo adı, kesit, güzergâh boyu (m) |
| EgriTipi, Icn_kA | IfcLabel / IfcReal | MCB eğrisi, kısa devre kesme kapasitesi |
| TavaTuru, Genislik_mm, Yukseklik_mm | IfcLabel / IfcReal | Tava etiketi |
| MontajYuksekligi | IfcLengthMeasure | Kullanılan montaj kotu (m, kattan) |
| Hacim | IfcVolumeMeasure | VSOLID hacmi |

## 6. İlişkiler ve geometri

### 6.1 İlişkiler

- **Uzamsal ağaç.** IfcProject → IfcSite → IfcBuilding → IfcBuildingStorey `IfcRelAggregates` ile bağlanır. Mahaller kata aynı ilişkiyle bağlanır.
- **Kapsama.** Elemanlar kata `IfcRelContainedInSpatialStructure` ile bağlanır. Panoya birleşik koruma cihazları kapsamaya ayrıca yazılmaz; katları birleşim zincirinden çıkar.
- **Tipler.** Her eleman tam bir tipe bağlanır (`IfcRelDefinesByType`). Tipler `IfcRelDeclares` ile projeye bildirilir.
  - Tip anahtarı = sınıf + PredefinedType + etkin blok adı. Kablolarda kablo adı, tavalarda tür ve ölçü, koruma cihazlarında eğri ve akım kullanılır.
- **Devreler.** Her PANO/DEVRE için bir `IfcDistributionCircuit` yazılır. Aydınlatma devrelerinde tür LIGHTING, diğerlerinde ELECTRICAL'dır.
  - Üyeler `IfcRelAssignsToGroup` ile bağlanır: yük sembolleri, linye kablosu, devre kesicisi ve KAK.
  - Her devre binaya `IfcRelServicesBuildings` ile bağlanır.

### 6.2 Geometri

| Gövde | IFC4 temsili |
|---|---|
| Sembol, pano, cihaz | `Body / SweptSolid`: IfcRectangleProfileDef + IfcExtrudedAreaSolid. Basitleştirilmiş yer tutucu kutulardır, ürün geometrisi değildir. Dönüş INSERT dönüşüdür (RefDirection). |
| Kablo, tava, VSOLID | `Body / Tessellation`: IfcCartesianPointList3D + IfcTriangulatedFaceSet (1 tabanlı CoordIndex). Kablo ve tava ayrıca `Axis / Curve3D` (3B IfcPolyline) taşır. |
| Mahal | `Body / SweptSolid`: IfcArbitraryClosedProfileDef + IfcExtrudedAreaSolid |
| Kablo (seçenek) | `Body / AdvancedSweptSolid`: IfcSweptDiskSolid |

Kutu ölçüleri (m, PROJE KABULÜ):

| Nesne | Ölçü |
|---|---|
| LED panel | 0,6 × 0,6 × 0,08 |
| Lineer | 1,2 × 0,2 × 0,08 |
| Spot | 0,2 × 0,2 × 0,1 |
| Priz / anahtar | 0,08 × 0,05 × 0,08 |
| Pano | 0,6 × 0,25 × 0,8 |
| Sayaç | 0,3 × 0,2 × 0,4 |

## 7. IDS doğrulama (`src/ifc/ids.js`)

IDS (Information Delivery Specification) 1.0 buildingSMART'ın XML biçimidir. **Şema (`ids.xsd`, CC BY-ND 4.0) depoya
kopyalanmaz ve değiştirilmez.** Yalnız belgelenen öğe ve öznitelik adları okunur. Örnek IDS dosyası bir şema konumu
(schemaLocation) başvurusu taşır.

**Okuma.** Küçük bir XML okuyucu kullanılır: önekler atılır; varlıklar, CDATA ve yorumlar işlenir; uyuşmayan etiketler
hata verir.

### 7.1 Kurallar

IDS 1.0 belgesindeki kurallar kendi ifademizle şöyledir:

| Yüzey | Uygulama |
|---|---|
| entity | Sınıf adı büyük harfle tam eşleşir; alt sınıflar dahil değildir. PredefinedType: USERDEFINED ise ObjectType kullanılır. Örnekte NOTDEFINED / boşsa tipin PredefinedType'ı (USERDEFINED ise ElementType) kullanılır. |
| attribute | Öznitelik adı desen olabilir. `$` ve boş dizgi değer sayılmaz. Öznitelik adları IFC4 sırasından okunur: IfcRoot / IfcObject / IfcProduct / IfcElement / tip / uzamsal sınıflar; bilinmeyen sınıfta eleman düzeni varsayılır. |
| property | Küme ve özellik adı desen olabilir. Tip nesnesinin kümeleri devralınır; örnekteki aynı ad önceliklidir. IfcElementQuantity miktarları da özellik sayılır (dataType IFCLENGTHMEASURE / IFCAREAMEASURE / IFCVOLUMEMEASURE …). Uzunluk / alan / hacim değerleri proje biriminden SI'ya çevrilir. dataType, değerin IFC türüyle karşılaştırılır. |
| classification | Sistem IfcClassification.Name, değer IfcClassificationReference.Identification ile karşılaştırılır (tipinkiler dahil). |
| material | IfcMaterial adı / kategorisi; liste, katman kümesi (+ kullanım), bileşen kümesi ve profil kümesi. |
| partOf | IFCRELAGGREGATES / IFCRELNESTS: aynı ilişki zinciri. IFCRELCONTAINEDINSPATIALSTRUCTURE: nesnenin ya da birleşim atalarının kapsayıcısı ve o kapsayıcının uzamsal ataları. IFCRELASSIGNSTOGROUP, IFCRELVOIDSELEMENT, IFCRELFILLSELEMENT: doğrudan ilişki. İlişki verilmezse tüm ilişkiler boyunca zincir. |

**Değer kısıtları.**
- `simpleValue`.
- `xs:restriction`: enumeration, pattern (tam eşleşme; karakter sınıfı çıkarma `[a-z-[aeiou]]` dahil, geri izlemesiz eşleyici; ileri bakış ve geri başvuru içeren desen değerlendirilmez, belirtim ATLANDI olur), min/maxInclusive, min/maxExclusive, length, minLength, maxLength.
- Desteklenmeyen kısıt maddesi (ör. totalDigits, fractionDigits) ya da bilinmeyen yüzey içeren belirtim değerlendirilmez: "ATLANDI" sayılır ve not alanında hangi madde / yüzey olduğu yazılır (yok sayılan madde uymayan değeri "geçti" göstermesin diye).
- Gerçek sayılar |a − b| ≤ 10⁻⁶ · max(1, |a|, |b|) ile karşılaştırılır. Mantıksal değerler "true" / "false" ile eşleşir.

**Kardinalite.**
- Gereksinimlerde: required (varsayılan) — bulunmalı, boş olmamalı ve kısıtlara uymalı; optional — varsa kısıtlara uymalı; prohibited — (kısıtlara uyan) değer bulunmamalı.
- Uygulanabilirlikte: minOccurs ≥ 1 ise en az bir uygulanabilir nesne olmalıdır. maxOccurs = 0 ise uygulanabilir nesne olmamalıdır. IDS 1.0 belgesi yalnız 0 / unbounded üst sınırlarını tanımlar; dosyada sonlu pozitif bir maxOccurs verilirse uygulanabilir nesne sayısı bu sınırı aşınca belirtim KALDI sayılır (sınır ve bulunan sayı notta yazılır).
- `ifcVersion` dosyanın şemasını içermiyorsa belirtim "ATLANDI" sayılır.

### 7.2 Örnek IDS ve geliştirici doğrulaması

<!-- geliştirici -->`tools/validate/ids/ornek-elektrik.ids` KURGUSAL gereksinimler içerir.<!-- /geliştirici --> Örnek çizimde altısı da geçer.

| No | Gereksinim |
|---|---|
| E-01 | Armatürde `Pset_LightFixtureTypeCommon.Reference` (IfcIdentifier), varsa TotalWattage > 0, kata kapsama. minOccurs 1. |
| E-02 | Priz PredefinedType listede |
| E-03 | Kabloda `Pset_VoltCAD.Devre` "PANO/DEVRE" deseni ve devre grubu |
| E-04 | Devre kesicide RatedCurrent 0,5–6300 A ve panoya birleşim |
| E-05 | Mahalde Name ve NetFloorArea > 0 |
| E-06 | NOTDEFINED proxy yasak |

Yerleşik doğrulayıcı bir "ifctester" alt kümesidir. Referans IfcOpenShell **ifctester**'dır (LGPL-3.0-or-later; VoltCAD'in
bağımlılığı değildir, ürüne girmez):

```sh
node tools/validate/ids/export_sample.mjs          # kurgusal örnek IFC + yerleşik sonuç → tools/validate/out
python -I tools/validate/ids/validate_ids.py       # ifcopenshell.validate + ifctester; belirtim sonuçlarını karşılaştırır
```

Betik kurulu değilse bilgi verip 0 ile çıkar. IfcOpenShell bu geliştirme ortamında kurulu olmadığı için karşılaştırma CI'da
koşulmadı (bkz. §10).

## 8. Yeniden açma denetimi

IFCVER kaydettikten sonra dosyayı üç yoldan yeniden açar:

1. **Yerleşik STEP okuyucu** (`verifyExport`): tür başına örnek sayıları yazıcının sayımlarıyla eşit olmalıdır. Ayrıca tüm IfcRoot GlobalId'leri biçimce geçerli ve tekil olmalı, çözülemeyen `#n` başvurusu olmamalı, şema IFC4 olmalıdır.
2. **ifcin yükleyicisi** (`src/ifc/loader.js`, IFCAL'ın kullandığı işçi): gövdeli eleman sayısı ve mahal sayısı beklenenle eşit olmalıdır. IfcSweptDiskSolid yerleşik değerlendiricide desteklenmediği için o gövdeli kablolar beklenen sayıdan düşülür.
3. **web-ifc**: yalnız çalışma anında sağlanırsa kullanılır (`findWebIfc`, ifcin §2.3). `GetLineIDsWithType` tür sayıları karşılaştırılır.

Özet ileti ürün sayılarını, devre sayısını, sayım eşitliğini ve uyarıları verir. Uyumsuzlukta ileti hata olarak gösterilir.

**Kabul ölçütleri** (plan §2.1):

| Ölçüt | Sınama |
|---|---|
| Dışa aktarılan dosya yeniden açılır, nesne sayıları eşit | `ifcout-export`: 9 ürün sınıfında sayımlar ve tüm tür sayıları eşit; ifcin `loadModelSteps` ile eleman / mahal sayıları, kat kotu, mahal alanları Qto ±%1 (gözlenen ≈ 10⁻¹²); `ifcout-ext`: IFCVER sonrası işçi yükleyicisiyle eşitlik; sahte web-ifc API ile sayım karşılaştırması |
<!-- geliştirici -->| Örnek IDS (armatürde `Pset_LightFixtureTypeCommon`) geçer | `ifcout-ids`: örnek IDS'in 6 belirtimi GEÇTİ; VoltCAD kümesi kapatılınca E-03 KALDI; armatürsüz modelde E-01 minOccurs nedeniyle KALDI; yüzey ve kısıt sınamaları |<!-- /geliştirici -->
| Aynı çizim → aynı GUID | `ifcout-export` / `ifcout-ext`: aynı belgeden iki dışa aktarma bayt bayt aynı (aynı zaman damgasıyla); zaman damgası ya da kat değişince GUID'ler aynı; .vcad gidiş-dönüşünde aynı; farklı belge ya da tohum farklı GUID |

## 9. Kalıcılık

- **Ayarlar.** `.vcad` belge verisi `ifcout` (`registerNativeHook`) olarak saklanır: kat, adlar, hizalama, içerik, yükseklikler, durum, kablo gövdesi, küme adı, blok eşlemesi. Yüklemede değerler doğrulanır (sayılar sınırlanır, küme adındaki geçersiz karakterler atılır).
- **DXF.** Ayarlar DXF'e yazılmaz. Dışa aktarmanın dayandığı bilgiler (UID, PANO / DEVRE / GUC / DT öznitelikleri, tava, oda, katalog ve armatür tipi) DXF 2004'te de taşınır. DXF'ten açılan çizim aynı GUID'leri verir.

## 10. Kabuller ve sınırlar

- **web-ifc.** Yazıcı yerleşiktir; web-ifc paketlenmedi (§2). web-ifc ile yeniden açma yalnız modül sağlanırsa yapılır. Bu dalda gerçek web-ifc ile değil, sahte API ve yerleşik okuyucuyla sınandı.
- **ifctester karşılaştırması.** Geliştirici betiği hazırdır. Bu ortamda IfcOpenShell kurulu olmadığı için koşulmadı. Yerleşik doğrulayıcı IDS 1.0'ın tamamını kapsamaz. Bilinmeyen sınıflarda öznitelik adları eleman düzeninden tahmin edilir. Resmî denetim için ifctester kullanılmalıdır.
- **Şema denetimi.** Varlık ve öznitelik sıraları IFC4 ADD2 TC1 tanımlarına göre yazıldı. WHERE kurallarının tamamı denetlenmedi. `ifcopenshell.validate` betikte koşulur (§7.2).
- **Tek kat.** Çizim tek bir IfcBuildingStorey'e yazılır. Çok katlı projede her kat ayrı çizimden ayrı dışa aktarılır; kat adı ve kotu ayarlardan verilir. Aynı belgeden ikinci bir kat için GUID'ler aynı UID'lerden türeyeceğinden aynı çizim iki farklı kat olarak dışa aktarılmamalıdır.
- **Geometri.** Semboller yer tutucu kutulardır. Armatürün gerçek biçimi (L3D / GLDF) yazılmaz. Blok içine gömülü semboller (ör. dizi blokları) açılmaz.
- **Kablolar.** Yalnız planda çizilmiş linye güzergâhları kablo olur. Pano besleme kabloları ve TAVA3B güzergâhları (tava içi) ayrı kablo nesnesi olarak yazılmaz; boyları cetvelde kalır. Bara kanalıyla beslenen devrenin güzergâhı bara kanalının adıyla yazılır; önceki kablonun adı, kesiti ve kataloğu yazılmaz.
- **Koruma cihazları.** Cihazlar cetvelin modelinden gelir: devre başına MCB + isteğe bağlı KAK. RCBO / MCCB ayrımı katalog kimliğindedir (`Reference`, `KatalogKimligi`), PredefinedType'ta değildir.
- **Değerler.** Prizlerin anma akımı / gerilimi ve kutu ölçüleri PROJE KABULÜdür. Gerçek ürün verisi kataloğa kullanıcı tarafından girilir.
- **Gizlilik ve veri.** Ağ erişimi yoktur. Örnek IDS ve örnek çizim kurgusaldır. Üretici verisi, buildingSMART şeması ya da üçüncü taraf kitaplığı içerilmez.
