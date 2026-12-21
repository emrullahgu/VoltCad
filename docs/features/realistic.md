# Gerçekçi 3B görsel stil (WebGL raster)

Dalga 4C, iş birimi **render-realistic-raster** (bkz. `docs/arastirma/2026-12-13-dalga-4-plani.md` §2.3 ve §3.7).

3B görüntüleyiciye beşinci görsel stil olarak **Gerçekçi** eklenir. Stil, render birimlerinin verisini doğrudan ekranda gösterir:

- **Malzemeler:** render malzemeleri ([materials](materials.md), MALZEME). Nesne > blok > katman deseni > varsayılan önceliğiyle çözülür. Malzeme atanmamış yüzey nesnenin görüntü rengini alır (mat boya: pürüzlülük 0,7, metal 0).
- **Işıklar:** render sahnesinin ışıkları ([renderscene](renderscene.md), RSAHNE; [photolights](photolights.md) ile armatürlerden gelenler dahil). Karartma düzeyi ve bağlı ışık sahnesinin grup düzeyi uygulanır.
- **Pozlama:** render sahnesindeki etkin kameranın pozlaması (otomatik, EV100, elle).
- **Güneş:** render sahnesindeki güneş (azimut, yükseklik). Tarih, saat ve konumdan hesaplanabilir.
- **Ortam aydınlatması:** three.js RoomEnvironment + PMREMGenerator (görüntü tabanlı aydınlatma).
- **Ortam kapatması:** three.js GTAOPass. Köşe ve birleşim yerlerini koyulaştırır.
- **Gölge:** güneşte (ya da stüdyo kipinde ana ışıkta) gölge haritası.

> **Görselleştirme — fotometrik hesap değildir.** Aydınlık düzeyi, düzgünlük ve UGR değerleri FOTOMETRİ, radyozite ve ilgili hesaplardan gelir. Bu stil yalnız görüntüdür. Işıklar arası yansıma (dolaylı ışık) hesaplanmaz; ortam aydınlatması bunun yerine görsel bir dolgu verir.

## Dosyalar

| Dosya | İş |
|---|---|
| `src/render/raster-setup.js` | Saf mantık (DOM'suz, three'siz): ışık seçimi, koordinat ve birim dönüşümü, güneş yönü, pozlama, malzeme anahtarları, stil giriş / çıkışı. Ayrıca three nesnelerini kuran işlevler (`buildRealisticGroup`, `buildLightGroup`); three dışarıdan verilir. |
| `src/ext/realistic.js` | 3B görüntüleyici eklentisi (`registerView3DAddon`), komutlar, seçenek diyaloğu, kullanıcı tercihleri. |
| `src/model3d.js` | `VISUAL_STYLES`'a tek anahtar: `realistic`. |
| `tests/realistic.test.js` | Testler. |

`src/view3d.js` değiştirilmez. Eklenti, görüntüleyicinin `render()` yöntemini yalnız o örnek için sarar. Stil gerçekçi değilken özgün yöntem aynen çağrılır.

## Komutlar

| Komut | Takma adlar | İş |
|---|---|---|
| `GERCEKCI` | `GERÇEKÇİ`, `VSREALISTIC`, `REALISTIC` | 3B görünümü açar ve gerçekçi stili açar. Yeniden çalıştırılınca önceki stile döner. |
| `GERCEKCIAYAR` | `GERÇEKÇİAYAR`, `REALISTICOPTS`, `REALISTICOPTIONS` | Seçenekler ve güneş diyaloğu. |

Stil, 3B araç çubuğundaki **Stil** listesinden de seçilir (Gerçekçi). Menü ("Araçlar ▾"): **3B: Gerçekçi görsel stil aç / kapat (GERCEKCI)** ve **3B: Gerçekçi stil seçenekleri ve güneş (GERCEKCIAYAR)…**

### Seçenekler (kullanıcı başına, tarayıcıda saklanır)

| Seçenek | Varsayılan | Açıklama |
|---|---|---|
| En çok ışık | 8 (0–16) | Kamera hedefine en yakın N ışık çizilir (aşağıya bakın). |
| Ortam kapatması (GTAO) | açık | Grafik sürücüsü desteklemezse kendiliğinden kapanır ve bildirilir. |
| Gölgeler | açık | Güneşte ya da stüdyo kipinin ana ışığında gölge haritası (2048²). |
| Kenar çizgileri | kapalı | Açıkken yüz kenarları ince koyu çizgi olarak kalır. |
| Ortam aydınlatması gücü | 1 | Görüntü tabanlı aydınlatmanın çarpanı (0–10). |
| Kuzeyin çizim açısı | 90° | +X ekseninden saat yönünün tersine. Çizimde kuzey yukarıysa 90°. |

Güneş ayarı (açık / kapalı, azimut, yükseklik) render sahnesine yazılır ve `.vcad` ile kaydedilir. Bu değişiklik **tek geri alma adımıdır**. Diyalogdaki **Güneş konumunu hesapla** düğmesi enlem, boylam, tarih, saat ve saat diliminden güneşin konumunu bulur. Hesap `src/pv/sun.js` dosyasındadır: Meeus, *Astronomical Algorithms* böl. 25, kırılma düzeltmeli.

## Kipler ve pozlama

**Fotometrik kip.** Sahnede yanan bir ışık ya da ufkun üstünde güneş varsa bu kip kullanılır.

- Işık birimleri KHR_lights_punctual ve three.js fiziksel ışık birimleriyle aynıdır. Nokta ve spot ışık candela, yönlü ışık lükstür.
- three uzaklığı sahne biriminde ölçer ve ters kare yasasıyla zayıflatır (E = I / d²). Görüntüleyici çizim biriminde çalıştığından şiddet `I / s²` ile ölçeklenir. Burada s, çizim biriminin metre karşılığıdır (mm için 10⁶).
- Lambert yüzeyin görüntü ışıklılığı L = ρ·E/π olur.
- Pozlama çarpanı `1 / L_max` (`src/render/camera.js`; ISO 12232, ISO 2720) ışık şiddetlerine uygulanır. Renderer'ın pozlaması 1 kalır. Böylece ışıksız çizgiler, kesit düzlemi ve ölçü işaretleri pozlamadan etkilenmez.
- Otomatik pozlamada ortalama ışıklılık kamera hedefindeki yaklaşık aydınlık düzeyinden alınır: L̄ = 0,5·E/π. Burada ρ̄ = 0,5 kabul edilir; spot konisi ve gölge ihmal edilir.
- Ton eşleme Khronos PBR Neutral'dır: taban renklerini korur, yalnız parlak bölgeleri sıkıştırır.
- Ortam aydınlatması pozlama doygunluğunun %3'ü kadar görsel bir dolgu verir. Bu değer görseldir, ölçüm değildir.
- Ortam türü "Düz renk" ya da "Gökyüzü" ise arka plan bu renk olur. Arka plan pozlamadan bağımsızdır.

**Stüdyo kipi.** Sahnede ışık ve güneş yoksa bu kip kullanılır. Ortam aydınlatması ve sabit bir ana yönlü ışık (gölgeli) vardır, kazanç 1'dir. Bu kip malzemeleri önizlemek içindir.

**Güneşin aydınlık düzeyi.** Güneşin dik aydınlık düzeyi görselleştirme için 100 000 lx alınır (**doğrulanmalı**; açık gökte doğrudan güneş tipik olarak 10⁵ lx mertebesindedir). Gün ışığı hesapları `src/daylight/*` dosyalarındadır.

## Işık seçimi (en yakın N)

WebGL ileri (forward) gölgelendiricisinde her ışık her piksel gölgelendiricisine eklenir. Bu yüzden ışık sayısı sınırlıdır: varsayılan 8, en çok 16. Seçim şöyle yapılır:

1. Kapalı ışıklar (karartma 0 ya da ışık sahnesinde grup düzeyi 0) atlanır.
2. Kalan ışıklar kamera hedefine (yörünge merkezi) uzaklığa göre sıralanır. Yönlü ışıkların konumu yoktur, uzaklıkları 0 sayılır.
3. Eşit uzaklıkta etkin şiddeti büyük olan, o da eşitse sahnedeki sırası önce olan seçilir.
4. İlk N ışık çizilir. Dışarıda kalan varsa bir kez bildirim gösterilir.

Kamera kaydırılınca (pan) seçim yeniden yapılır. three ışıkları yalnız seçim değişince yeniden kurulur.

## Malzeme çözümü

Görüntüleyici yüzeyleri renge göre gruplar. Gerçekçi stil ise aynı geometriyi (`collect3D`) bir kez daha toplar ve bu kez malzeme anahtarına göre gruplar. Anahtar ya `m:<malzeme>` ya da `c:<renk>` biçimindedir.

- Blok içindeki nesneler en dıştaki eklemenin bağlamını alır: eklemenin uid'si, blok adı ve 0 katmanı için eklemenin katmanı.
- İç içe bloklarda blok kuralı en dıştaki bloğun adıyla eşleşir.
- Geometri yalnız model ya da malzeme durumu değişince yeniden toplanır. Toplama bitene kadar Lambert yüzeyler gerçekçi ışıkla görünür kalır.
- Saydam (cam), parlak kaplamalı ya da kırılma indisi 1,5'ten farklı malzemelerde `MeshPhysicalMaterial`, diğerlerinde `MeshStandardMaterial` kullanılır.

## Stilden çıkış

Stil kapatılınca şunlar geri yüklenir:

- Görüntüleyicinin özgün Lambert malzemeleri ve yüzey ile kenar görünürlükleri. Yüzey malzemesine girişte hiç dokunulmaz; kurallar `setStyle` ile aynıdır.
- Görüntüleyicinin sabit ışıkları.
- Renderer'ın ton eşlemesi, pozlaması ve gölge ayarı.
- Sahnenin ortamı ve arka planı.

Gerçekçi grup, ışıklar ve ortam kapatması birleştiricisi bırakılır (GPU belleği geri verilir).

## Sınırlar

- **Dolaylı ışık yoktur.** Işıklar arası yansıma için radyozite, gerçek render için Blender paketi kullanılır (render-gltf-blender-bundle, Dalga 4D).
- **Nokta ve spot ışıklarda gölge yoktur.** Gölge yalnız güneşte ve stüdyo ana ışığındadır. Çok sayıda gölgeli ışık WebGL'de çok pahalıdır.
- **IES dağılımı uygulanmaz.** Fotometrik ışıklar nokta ya da spot yaklaşığıdır ([photolights](photolights.md)).
- **WebGPU kullanılmaz.** Bu stil WebGL 2 ile çalışır; WebGPU olmayan makinelerde de çalışan yedek yoldur. WebGPU yol izleyici Dalga 5'te değerlendirilir (plan K-R5).
- **Doku haritaları yüklenmez.** Malzemelerin `maps` alanı bu sürümde kullanılmaz.
- **Büyük modeller.** Geometri ikinci kez toplanır ve ortam kapatması tam çözünürlükte çalışır. Çok büyük modelde akıcılık düşerse ortam kapatması kapatılmalıdır.

## Elle doğrulama

Otomatik testler WebGL bağlamı gerektirmeyen kısmı sınar. Görüntü elle karşılaştırılır:

1. `npm run dev` ile uygulamayı açın ve `samples/test3d.dxf` dosyasını yükleyin. 3B görünümde **Gölgeli** stilinde ekran görüntüsü alın (`once.png`).
2. `GERCEKCI` ile gerçekçi stile geçin, sonra yine `GERCEKCI` ile önceki stile dönün. Aynı görünümde yeniden ekran görüntüsü alın (`sonra.png`).
3. `python3 tools/perf-pixdiff.py once.png sonra.png fark.png` farkın 0 olduğunu göstermelidir. Bu, stil kapatılınca orijinal görüntünün geri geldiğini doğrular.

## Ağ ve gizlilik

Ağ erişimi yoktur. Çizim verisi makineden çıkmaz.

## Lisans

Kullanılan three.js r187 `examples/jsm` modülleri (RoomEnvironment, PMREMGenerator, EffectComposer, RenderPass, GTAOPass, OutputPass) three paketinin parçasıdır, MIT lisanslıdır. Yeni bağımlılık eklenmedi.
