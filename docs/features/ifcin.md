# IFC içe aktarma: mimari altlık, kat kesiti, IfcSpace → oda (Dalga 3, ifcin)

<!-- geliştirici -->Kaynak: Dalga 3 planı §2.1 "ifcin" ve §0; genel yol haritası §4 Dalga 3 "IFC içe aktarma"; diğer araçlar araştırması §8.2
"IFC içe aktarma (kat kesiti + federasyon)".<!-- /geliştirici --> Mimarın IFC modeli **salt okunur bir referans** olarak alınır. Model 3B görünümde
kilitli bir referans model olarak gösterilir. Seçilen katın yatay kesiti kilitli `IFC-*` katmanlarında 2B altlık olur. IfcSpace
mahalleri, aydınlatma hesaplarının kullandığı oda modeline (`src/light/room.js`) çevrilir. Tam BIM ve iki yönlü senkron
kapsam dışıdır (plan §0 madde 8).

| Dosya | Görev |
|---|---|
| `src/ifc/step.js` | STEP fiziksel dosyası (ISO 10303-21) okuyucu: tek geçişte dizinleme, bağımsız değişkenler erişildiğinde çözümlenir |
| `src/ifc/geom.js` | Yerleşik geometri değerlendiricisi: yerleşimler, profiller, ekstrüzyon, faceted brep, üçgen / çokgen yüz kümeleri, eşlenmiş öğe, boolean yaklaşımı, kulak kırpma |
| `src/ifc/model.js` | Anlamsal model (birimler, katlar, mahaller, elemanlar, miktarlar, boşluklar), 3B ağ grupları, kat kesiti |
| `src/ifc/loader.js` | İşçi protokolü (`createIfcHandler`) ve istemci (`createIfcClient`; işçi yoksa zaman dilimli satır içi) |
| `src/ifc/worker.js` | Modül işçisi giriş noktası |
| `src/ifc/webifc.js` | İsteğe bağlı web-ifc geometri bağdaştırıcısı (paketlenmez, bkz. §2.3) |
| `src/ifc/spaces.js` | IfcSpace → `buildRoom` girdisi, kapı / pencere bağlama, alan denetimi |
| `src/ifc/underlay.js` | Kat kesiti → kapalı LWPOLYLINE + mahal yazıları, duvar boşluklarının 2B farkı |
| `src/ifc/sample.js` | KURGUSAL örnek IFC üreticisi (sınama, tanıtım) |
| `src/ext/ifc.js` | Komutlar, diyaloglar, 3B sağlayıcısı, oda sağlayıcısı, .vcad / DXF saklama |
| `src/ext-api.js` (`d3b/ifcin`) | `registerIfcSource(fn)`, `ifcModels(ctx)` |
| `tests/ifcin-model.test.js`, `ifcin-rooms.test.js`, `ifcin-ext.test.js`, `ifcin-worker.test.js` | Kabul testleri |

## 1. Komutlar ve ayarlar

| Komut | Takma adlar | İşlev |
|---|---|---|
| `IFCAL` | `IFCIMPORT`, `IFCICEAKTAR`, `IFCİÇEAKTAR` | IFC dosyası seçilir ve arka planda yüklenir. Ardından kat seçim diyaloğu açılır. Diyalogda kat, kesit yüksekliği, kategoriler, yerleşim, mahal yazıları, "mahaller oda olarak", "3B referans" seçilir. Sonra kat kesiti çizilir. |
| `IFCKAT` | `IFCSTOREY`, `IFCKATKESITI`, `IFCKATKESİTİ` | Yüklü modelden başka bir katın kesitini alır. Aynı katın kesiti yeniden alınırsa eskisinin yerine geçer. |
| `IFCMODELLER` | `IFCMANAGER`, `IFCLISTE`, `IFCLİSTE` | Modeller: özet, 3B göster / gizle, mahalleri oda olarak ver / verme, mahal alanlarının IfcQuantityArea ile karşılaştırması, kat kesiti, dosyayı yeniden bağla, kaldır. |
| `IFCYENILE` | `IFCYENİLE`, `IFCRELOAD` | Kayıtlı modelin dosyasını yeniden bağlar. .vcad dosyasında 3B ağ saklanmaz (bkz. §7). Yerleşim ve kesit kayıtları korunur. |
| `IFCKALDIR` | `IFCREMOVE` | Modeli ve tüm altlığını kaldırır. Model kaydı ve altlığın silinmesi tek geri alma adımıdır; geri alınan modelin 3B görünümü ve yeni kesiti için `IFCYENILE` gerekir (3B ağ bırakılır). |
| `IFCORNEK` | `IFCÖRNEK`, `IFCSAMPLE` | Yerleşik KURGUSAL örnek modeli yükler (tanıtım). |

- `.ifc` dosyası **Aç** ya da sürükle-bırak ile de içe aktarılır (`registerFileImporter('ifc')`).
- Menü (`Ekle → IFC modeli`): "IFC içe aktar …", "IFC kat kesiti …", "IFC modelleri …". "IFC içe aktar …" `Dosya → İçe aktar` menüsünde de vardır.

| Sistem değişkeni | Varsayılan | Anlam |
|---|---|---|
| `IFCKESITKOT` (gerçek, kayıt defteri) | 1,0 | Kat kesitinin kat kotunun üstündeki yüksekliği, metre. Diyalogda her kesit için değiştirilebilir. |
| `IFCMOTOR` (tam sayı, kayıt defteri) | 0 | 0: yerleşik geometri. 1: web-ifc (kuruluysa, bkz. §2.3). Anlamsal model her durumda yerleşik okuyucudan gelir. |

## 2. Yükleme ve işçi

### 2.1 Akış

1. Dosya arka planda okunur. <!-- geliştirici -->İşçi `src/ifc/worker.js`, Vite `new Worker(new URL(...))` kalıbıyla paketlenir.<!-- /geliştirici -->
2. DATA bölümü tek geçişte dizinlenir (`parseStepSteps`). Her örnek için kimlik, tür ve bağımsız değişken metninin konumu tutulur (`Int32Array` / `Uint16Array`). Bağımsız değişkenler yalnız erişildiğinde çözümlenir ve önbelleğe alınır.
3. İlişkiler, birimler, katlar ve miktarlar okunur. Ardından eleman başına geometri hesaplanır ve mahal ayak izleri çıkarılır.
4. Yanıtla birlikte özet (üçgensiz) ve kategori başına birleştirilmiş `Float32Array` ağları döner. Ağlar transfer listesiyle taşınır. İşçi, eleman ağlarını kat kesiti için önbellekte tutar.

Adımlar üreteç (generator) olarak yazılmıştır. İşçi her 50 ms'de bir, satır içi kip her 16 ms'de bir olay döngüsüne döner.
<!-- geliştirici -->Böylece iptal iletisi işlenir ve ilerleme bildirilir. Satır içi kip, Worker olmayan ortamlar (Node testleri) içindir; zaman
dilimli çalıştığı için büyük dosyada da arayüzü dondurmaz.<!-- /geliştirici -->

<!-- geliştirici -->

### 2.2 Protokol

| İstek | Yanıt |
|---|---|
| `load(key, data, {name, engine, spaces3d, onProgress})` | `{key, summary, meshes: [{cat, color, positions}], engine, warnings}`; ara iletiler `{type: 'progress', p: {phase, frac}}` |
| `cut(key, {z, cats, storey, onlyStorey})` | `storeyCut` çıktısı (§3) |
| `cancel(requestId)` | Süren yükleme `AbortError` ile reddedilir |
| `drop(key)`, `keys()`, `terminate()` | — |

İşçi çökerse bekleyen istekler "IFC işçisi durdu" hatasıyla reddedilir ve istemci satır içi kipe geçer.

<!-- /geliştirici -->

<!-- geliştirici -->

### 2.3 web-ifc

Plan, web-ifc'yi (That Open Engine, MPL-2.0) işçide değiştirilmemiş bir bağımlılık olarak öngörür. Bu birim paralel birleştirme
kuralı gereği `package.json`'a dokunamadığı için web-ifc **paketlenmedi**. Bunun yerine iki parça hazırlandı:

- **Yerleşik okuyucu ve değerlendirici** (§4). Varsayılan ve tam sınanmış yoldur. Katlar, mahaller, miktarlar ve ilişkiler her durumda buradan gelir.
- **`src/ifc/webifc.js` bağdaştırıcısı.** Çalışma anında bir web-ifc modülü sağlanırsa (`globalThis.WebIFC` ya da çözümlenebilen `web-ifc` içe aktarması) yalnız eleman üçgenlerini web-ifc'den alır. `IFCMOTOR = 1` ile seçilir. Modül bulunamazsa yerleşik motora düşer ve uyarı verir.
  - Sözleşme: `IfcAPI.Init`, `OpenModel`, `StreamAllMeshes`, `GetGeometry`, `GetVertexArray`, `GetIndexArray`, `flatTransformation` (sütun düzeni).
  - web-ifc ağları Y yukarıdır, bağdaştırıcı Z yukarıya çevirir: (x, y, z)_Z = (x, −z, y).
  - Sahte API ile sınanmıştır.

Birleştirme sonrasında web-ifc tam sürümle sabitlenip NOTICE'a eklenirse (plan §0 madde 6) bağdaştırıcı değişmeden kullanılır.
0.0.x API'si kırılabildiği için sürüm sabitlenmelidir.

<!-- /geliştirici -->

## 3. Kat kesiti ve altlık

**Kesit düzlemi:** z = kat kotu + h. Varsayılan h = 1,0 m'dir (`IFCKESITKOT`). Kat kotu, katın yerleşim zincirinin dünya z
değeridir. Yerleşimi olmayan katta `Elevation` özniteliği kullanılır.

- **Eleman seçimi.** Sınır kutusu düzlemi kesen ve seçili kategorideki her eleman alınır. Kesiti geçen başka katların elemanları da (ör. çok katlı kolon) dahildir. "Yalnız bu kata bağlı elemanlar" seçeneği bunları dışarıda bırakır.
- **Kesişim.** Her elemanın kapalı ağı için ayrı bir BVH kurulur ve `intersectPlane` (`src/geom/bvh.js`, bvhcommon §3.4) uygulanır. Kural simgesel pertürbasyondur: düzlemdeki köşeler pozitif yanda sayılır. Bu yüzden kapalı ağda sonuç her zaman kapalı halkalardır. section3d birimine bağımlılık yoktur.
- **Duvar boşlukları.** `IfcRelVoidsElement` ile bağlı `IfcOpeningElement`'in aynı kottaki kesiti, ana elemanın kesitinden 2B boolean fark ile çıkarılır (`src/region.js` `subtractAll`, CavalierContours yöntemi). Örnekte kapı ve pencere, duvar kesitini ikiye böler. Fark başarısız olursa kesit boşluksuz bırakılır ve uyarı verilir.
- **Açık ağ.** Ağ açıksa (yüzey modeli) açık çoklu çizgiler de çizilir ve sayıları bildirilir.

**Altlık nesneleri:**
- Her halka `colorIndex 256` (ByLayer) değerli kapalı bir LWPOLYLINE olur.
- Mahal ayak izleri `IFC-MAHAL` katmanına yazılır. İsteğe bağlı olarak ad ("Z01 Ofis A") ve alan ("43,32 m²") TEXT'leri eklenir. Yazı noktası ağırlık merkezidir; merkez halkanın dışındaysa en geniş yatay iç aralığın ortası alınır.
- Katmanlar:

| Kategori (IFC türleri) | Katman |
|---|---|
| Duvar (IfcWall*, IfcCurtainWall) | `IFC-DUVAR` |
| Kolon (IfcColumn*) | `IFC-KOLON` |
| Döşeme (IfcSlab*, IfcFooting, IfcPile) | `IFC-DOSEME` |
| Kapı / pencere (IfcDoor*, IfcWindow*) | `IFC-KAPI`, `IFC-PENCERE` |
| Merdiven / rampa (IfcStair*, IfcRamp*) | `IFC-MERDIVEN` |
| Korkuluk | `IFC-KORKULUK` |
| Kiriş / eleman (IfcBeam*, IfcMember*) | `IFC-KIRIS` (varsayılan kapalı) |
| Çatı | `IFC-CATI` (varsayılan kapalı) |
| Mobilya | `IFC-MOBILYA` (varsayılan kapalı) |
| Kaplama | `IFC-KAPLAMA` (varsayılan kapalı) |
| Diğer (IfcBuildingElementProxy, IfcPlate …) | `IFC-DIGER` |
| Mahal | `IFC-MAHAL` |

- **Kilitli katmanlar.** Katmanlar oluşturulurken kilitlenir. Var olan katman yeniden kilitlenir.
- **Etiket.** Her nesne `_ifc = {m: model, s: kat GlobalId, g: eleman GlobalId, t: IFC türü}` etiketini taşır.
- **Yeniden kesit ve geri alma.** Aynı model ve kat için yeniden kesit alınırsa eski nesneler silinir, yenileri eklenir. Bu tek bir `doc.commit` adımıdır. Geri al / yinele, model kaydındaki "kesiti alınan katlar" listesini de geri alır. Böylece oda sağlayıcısı geri alınan katın odalarını vermez.
- **Yerleşim.** çizim = IFC (metre) · k + (ox, oy), k = 1000 / (çizim birimi başına mm).
  - Varsayılan olarak IFC koordinatları korunur.
  - İlk kesitte "model sınır kutusunun köşesini orijine taşı" seçilebilir.
  - <!-- geliştirici -->Ağlar işçide, ilk köşeden yuvarlanmış bir başlangıca göre `Float32Array` olarak tutulur.<!-- /geliştirici --> Kesit koordinatları bu yüzden ≈ 10⁻⁶ m duyarlıdır. Büyük coğrafi koordinatlarda duyarlılık korunur.

## 4. Desteklenen IFC içeriği (yerleşik değerlendirici)

Şemalar IFC2X3, IFC4 ve IFC4X3'tür. Öznitelik konumları IFC4 (ISO 16739-1:2018) varlık tanımlarına göre okunur.
Kullanılan öznitelikler IFC2X3'te aynı konumdadır.

- **Uzamsal yapı.**
  - `IfcRelAggregates` / `IfcRelNests`: RelatingObject 4, RelatedObjects 5.
  - `IfcRelContainedInSpatialStructure`: RelatedElements 4, RelatingStructure 5. Elemanın katı bu iki ilişkinin zinciriyle bulunur.
  - `IfcRelVoidsElement`: 4 → 5.
  - `IfcRelDefinesByProperties` → `IfcElementQuantity` (Quantities 5) → `IfcQuantityArea` / `Length` / `Volume`, değer özniteliği 3.
- **Birimler.** `IfcProject.UnitsInContext` → `IfcSIUnit` (önek × ad; SQUARE_METRE için önekin karesi, CUBIC_METRE için küpü) ya da `IfcConversionBasedUnit` → `IfcMeasureWithUnit`. Uzunluk ölçeği geometriye ve uzunluk miktarlarına uygulanır. Alan ve hacim miktarları kendi birimleriyle çarpılır. Düzlem açı birimi (ör. DEGREE) kırpılmış eğri parametrelerinde kullanılır. Birim yoksa metre ve radyan varsayılır.
- **Yerleşim.**
  - `IfcLocalPlacement`: PlacementRelTo zinciri çarpılır.
  - `IfcAxis2Placement3D`: X = RefDirection'ın Z'ye dik izdüşümü, Y = Z × X.
  - `IfcAxis2Placement2D`.
  - `IfcCartesianTransformationOperator2D/3D` (+ NonUniform).
  - `IfcGridPlacement` kimlik olarak alınır (yaklaşık).
- **Temsil seçimi.** Önce `Body` tanımlayıcısı aranır, sonra `Facetation` / `Mesh`, sonra 3B tipli diğer temsiller, en son `Box` (IfcBoundingBox).
- **Katılar ve yüzeyler.**
  - `IfcExtrudedAreaSolid` (Tapered: yaklaşık, sabit kesit).
  - `IfcFacetedBrep` (WithVoids: dış kabuk), `IfcClosedShell` / `IfcOpenShell`, `IfcShellBasedSurfaceModel`, `IfcFaceBasedSurfaceModel`. `IfcPolyLoop` sınırları; iç sınırlar delik olarak işlenir.
  - `IfcTriangulatedFaceSet` (PnIndex dahil), `IfcPolygonalFaceSet` (`IfcIndexedPolygonalFaceWithVoids` dahil).
  - `IfcMappedItem`: dönüşüm = MappingTarget · MappingOrigin.
  - `IfcBooleanResult` / `IfcBooleanClippingResult`: UNION'da iki işlenen; DIFFERENCE / INTERSECTION'da **yalnız ilk işlenen** (yaklaşık; yarım uzay kırpması 3B'de yapılmaz).
  - `IfcCsgSolid`, `IfcBlock`, `IfcBoundingBox`.
- **Profiller.**
  - Dikdörtgen (yuvarlatılmış: köşesiz, yaklaşık), içi boş dikdörtgen, çember, içi boş çember, elips.
  - I (asimetrik: simetrik yaklaşık), L, T, U, C (yaklaşık; köşe yuvarlatmaları yok sayılır).
  - `IfcArbitraryClosedProfileDef`, `IfcArbitraryProfileDefWithVoids`, `IfcDerivedProfileDef`, `IfcCompositeProfileDef`.
- **Eğriler.**
  - `IfcPolyline`.
  - `IfcIndexedPolyCurve`: `IfcLineIndex` ve `IfcArcIndex`; yay üç noktadan geçen çemberdir (ilk noktaya göre hesaplanır; harita koordinatında da duyarlıdır).
  - `IfcCompositeCurve` (SameSense).
  - `IfcTrimmedCurve`: IfcLine / IfcCircle / IfcEllipse temeli; kartezyen ya da parametre kırpması.
  - `IfcCircle`, `IfcEllipse`. Çember ve yaylar tam çember başına 24 parçayla çokgenleştirilir.
- **Üçgenleme.** Yüzeyler ve kapaklar kulak kırpma ile üçgenlenir (Meisters 1975). Delikler, hiçbir kenarı kesmeyen en yakın dış köşeye köprüyle bağlanır (Eberly'nin "Triangulation by Ear Clipping" notundaki köprü fikri; kod yeniden yazıldı). Ekstrüzyonda köşe değerleri bir kez hesaplanır. Komşu yüzler bit düzeyinde aynı köşeyi paylaşır; bu, düzlem kesişimindeki kaynak için gereklidir.
- **Desteklenmeyen öğeler.** Desteklenmeyen öğeler (ör. `IfcAdvancedBrep`, `IfcSweptDiskSolid`, `IfcRevolvedAreaSolid`, NURBS) atlanır. Tür ve sayıları özette ve `IFCMODELLER`'de "desteklenmeyen geometri" olarak listelenir. Bu öğeler için web-ifc motoru (§2.3) önerilir.

## 5. IfcSpace → oda modeli

<!-- geliştirici -->`src/ifc/spaces.js` her mahal için `buildRoom` girdisi üretir. `src/light/room.js` değiştirilmez.<!-- /geliştirici -->

- **Ayak izi.**
  - Gövde tek bir düşey ekstrüzyonsa (eşlenmiş öğe zinciri dahil; profil normali ve ekstrüzyon yönü |z| > 0,999) profil dış halkası ve delikleri kullanılır (kaynak: `profile`).
  - Değilse mahal ağı yükseklik ortasından kesilir (`intersectPlane`). En büyük kapalı halka dış sınır, onun içindekiler delik sayılır (kaynak: `mesh`).
- **Alan** (Gauss alan formülü, Green teoremi): A = ½ Σ (xᵢ·yᵢ₊₁ − xᵢ₊₁·yᵢ) − Σ |A_delik|.
- **Yükseklik ve taban.** H, ekstrüzyon derinliği × |d_z| ya da ağın z aralığıdır. Bu yoksa Qto `Height` / `FinishCeilingHeight`, o da yoksa 3 m alınır. zf mahal tabanının mutlak kotudur.
- **Yansıtma (ρ).** <!-- geliştirici -->room.js <!-- /geliştirici -->varsayılanları kullanılır: tavan 0,7, duvar 0,5, döşeme 0,2 (PROJE KABULÜ). IFC malzeme yansıtması okunmaz.
- **Açıklıklar.**
  - Aynı kattaki IfcDoor / IfcWindow ağlarının plan dışbükey zarfı alınır (Andrew'un monoton zinciri, 1979).
  - Zarf, `attachToWall` ile oda kenarına bağlanır. Tolerans 0,4 m'dir: duvar kalınlığının yarısı artı pay. Ağırlık merkezi duvar içinde kalan kapı / pencere iç yüze bu mesafede durur.
  - Denizlik = eleman z_min − zf, lento = z_max − zf; değerler tavana kırpılır.
  - İki oda arasındaki kapı iki odaya da bağlanır.
- **Kimlik ve ek bilgi.** Kimlik `ifc:<model kimliği>:<GlobalId>` biçimindedir; aynı dosya iki ayrı model olarak yüklense de kimlikler çakışmaz (saf işlevde `model` verilmezse `ifc:<GlobalId>`). `room.ifc = {gid, storey, qArea}`.
- **Delikler.** Ayak izindeki delikler (avlu, şaft) oda modelinde yoktur; yok sayılır ve uyarı verilir.

**Sağlayıcı.** <!-- geliştirici -->Odalar mevcut `registerRoomProvider` ile verilir.<!-- /geliştirici --> Yalnız kesiti alınmış katların mahalleri verilir ve
"mahaller oda olarak" seçeneği açık olmalıdır. Böylece ODAUF, RADYOZITE ve ARMYERLES IFC
mahallerini kendiliğinden görür. ODAUF ve ODAYUZEY önce çizimdeki ODA nesnelerini kullanır; çizimde oda yoksa (ve seçim yoksa) IFC mahallerini kullanır. Odalar modelin sürümüne göre önbelleğe alınır.

**Alan denetimi.** `IFCMODELLER`, her mahal için ayak izi alanını IfcQuantityArea (NetFloorArea, yoksa GrossFloorArea) ile
karşılaştırır ve göreli farkı gösterir.

## 6. Örnek model (kurgusal) ve sınamalar

<!-- geliştirici -->`src/ifc/sample.js` kendi ürettiğimiz kurgusal bir modeldir; gerçek bir yapıya ya da kitaplığa dayanmaz.<!-- /geliştirici -->

- **Yapı.** İki katlı (0,0 ve 3,2 m), 12 × 8 m ofis.
  - 0,2 m dış duvarlar ve RefDirection ile döndürülmüş iç duvar.
  - Kapı ve pencere (boşluk elemanlarıyla), r = 0,15 m kolon, döşeme.
  - 2. katta eşlenmiş öğeli duvar.
- **Mahaller.** Dikdörtgen profil (43,32 m²), L biçimli çokgen profil (35,48 m²) ve faceted brep (7,84 m²). IFC4'te ayrıca IfcIndexedPolyCurve profil ve IfcTriangulatedFaceSet mahal bulunur.
- **Varyantlar.** IFC4 / IFC2X3 × mm / m. `largeIfc(n)` n² duvarlı büyük dosya üretir (n = 100 → ≈ 5,6 MB).

| Kabul ölçütü (plan §2.1) | Sınama |
|---|---|
| Mahal sayısı ve alanları IfcQuantityArea ±%1 | `ifcin-model`: 4 varyantta 5 mahal; alan farkı < %1 (gözlenen ≈ 10⁻¹² göreli); yükseklik, taban kotu, kat, birim ölçekleri |
| Kat kesitinde duvar çizgileri | `ifcin-model`: her katta 5 duvar (kapalı halka), kapı / pencere boşluğu ana duvara bağlı, döndürülmüş duvar konumu; `ifcin-ext`: kilitli `IFC-DUVAR` üzerinde boşlukla bölünmüş 7 halka, net kesit alanı |
| IfcSpace odası ile UF / radyozite çalışır | `ifcin-rooms`: `utilisationFactor` 0 < UF < 1; `solveRoom` enerji dengesi < 10⁻⁶ (dikdörtgen ve L biçimli oda); kapı ve pencere doğru duvarda; `ifcin-ext`: `getRooms` IFC odalarını verir |
<!-- geliştirici -->| Büyük dosyada arayüz donmaz | `ifcin-worker`: satır içi kipte ≈ 5 MB / 10 000 duvar yüklenirken olay döngüsü boşluğu < 150 ms; worker_threads ile gerçek işçide ana iş parçacığı < 100 ms bekler, tampon devredilir; iptal |<!-- /geliştirici -->

<!-- geliştirici -->Ölçüm (Node 22, tek iş parçacığı): 8 MB / 14 400 duvar ≈ 0,45 s. Ölçek doğrusaldır, 50 MB için birkaç saniyelik işçi süresi
beklenir.<!-- /geliştirici --> Bu süre boyunca arayüz serbesttir ve ilerleme bildirilir.

## 7. Kalıcılık

- **.vcad.** Belge verisi `ifc` (`registerNativeHook`) şu model kayıtlarını saklar:
  - ad, şema, motor, yerleşim {k, ox, oy};
  - özet: katlar, mahal ayak izleri ve miktarları, kapı / pencere zarfları, sayımlar, desteklenmeyen türler;
  - kesiti alınan katlar, "oda olarak" ve "3B" seçenekleri.

  3B ağ ve eleman geometrisi **saklanmaz**: büyük modelde .vcad şişer. Yeniden açılışta odalar ve altlık hemen kullanılabilir. 3B referans ve yeni kesit için `IFCYENILE` ile dosya yeniden bağlanır.
- **Altlık nesneleri.** Altlık nesneleri sıradan çizim nesneleridir; .vcad ve DXF'e yazılır. `_ifc` etiketi DXF 2004'te VOLTCAD XDATA alanı olarak `model|kat|GlobalId|tür` biçiminde saklanır (`registerXdataField`).
- <!-- geliştirici -->**3B referans.** 3B referans `registerView3dProvider({scene})` ile `collect3D`'ye verilir.<!-- /geliştirici --> Görsel stiller, Z kesit düzlemi, 3B ölçüm ve 3B dışa aktarma bu yüzden modeli görür. Model seçilemez ve düzenlenemez. `IFC-3B` katmanı (kilitli) kapatılırsa ya da modelde "3B referans" kapalıysa gizlenir.
<!-- geliştirici -->- **Sonraki birimler.** IFC4 dışa aktarma, çakışma ve federasyon modellere `ifcModels(ctx)` ile ulaşır (ext-api `d3b/ifcin`). Dönen kayıt {id, name, summary, place, imported, mesh}'tir.<!-- /geliştirici -->

## 8. Kabuller ve sınırlar

- **Salt okunur.** IFC'ye geri yazma, mimari elemanların düzenlenmesi ve iki yönlü senkron yoktur. Yeni bir IFC sürümü geldiğinde dosya `IFCYENILE` ile yeniden bağlanır ve kesit yeniden alınır (eskisinin yerine geçer).
- **3B boolean yok.** Boolean fark 3B'de uygulanmaz. Duvarlardaki boşluklar 3B görünümde dolu görünür; kesitte 2B fark ile doğrudur. Yarım uzayla kırpılmış (ör. çatı altında eğik kesilen) duvarlar kesilmemiş gövdeyle gösterilir. Kesit düzlemi kırpma bölgesinin altında kaldıkça (1 m) kat kesiti etkilenmez.
- **Eğri ve profil yaklaşımları.** Eğriler çokgendir (24 parça / tam çember). Profil köşe yuvarlatmaları yok sayılır.
- **Desteklenmeyen geometri.** Desteklenmeyen temsiller (§4 sonu) atlanır ve listelenir.
- **Koordinat duyarlılığı.** Kat kesiti koordinatları ≈ 10⁻⁶ m duyarlıdır (Float32 ağ önbelleği). Mahal ayak izi ve alanı çift duyarlıklıdır.
- **Kat kotu.** Kat kotu yerleşim zincirinden alınır. Yerleşimi tutarsız modellerde kesit yüksekliği diyalogda düzeltilmelidir.
- **Oda modeli sınırları.** Oda modelinde delik ve eğik tavan yoktur. ρ değerleri IFC'den okunmaz.
- **Ağ ve gizlilik.** Hiçbir ağ erişimi yoktur (plan §0 madde 10). IFC dosyası kullanıcıdan alınır. Örnek veri kurgusaldır.
- **web-ifc.** web-ifc bu dalda paketlenmedi (§2.3).
- **Federasyon.** Birden çok IFC modeli (ör. mimari + taşıyıcı) aynı belgeye ayrı modeller olarak yüklenebilir. Her model kendi yerleşimini, kesitlerini ve 3B görünürlüğünü taşır. Modeller arası çakışma denetimi yoktur.
