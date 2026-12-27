# Render sahnesi (`vcrender/1`)

Dalga 4A, iş birimi **render-scene-model** (bkz. `docs/arastirma/2026-12-13-dalga-4-plani.md` §2.1 ve §3.7).

Render sahnesi, motordan bağımsız bir tanımdır. Kameraları, pozlamayı, ışıkları, ışık sahnesi bağını, ortamı ve çıktı ayarlarını tutar. Geometri sahnede yoktur. Malzeme atamaları `MALZEME` komutuyla sahneye yazılır (bkz. [materials](materials.md)). Armatürleri sahne ışığına çeviren modül hazırdır ama arayüz komutu yoktur (bkz. [photolights](photolights.md)). Sahneyi okuyacak gerçekçi raster (render-realistic-raster) ve glTF / Blender paketi (render-gltf-blender-bundle) birimleri henüz yoktur.

- Saf mantık: `src/render/scene.js` (şema, doğrulama, göç, serileştirme, etkin ışıklar), `src/render/camera.js` (view3d ↔ glTF kamera, EV). DOM ve three.js kullanmazlar.
- Arayüz ve kayıt: `src/ext/renderscene.js` (komutlar, diyalog, `.vcad` kancası).
- Test: `tests/renderscene.test.js`.

> **Görselleştirme — fotometrik hesap değildir.** Render görüntüleri EN 12464-1 uygunluğunu kanıtlamaz. Hesap değerleri FOTOMETRİ, radyozite ve gün ışığı motorlarından gelir.

## Komutlar

| Komut | Takma adlar | İş |
|---|---|---|
| `RSAHNE` | `RENDERSAHNE`, `RENDERSAHNESI`, `RENDERSAHNESİ`, `RENDERSCENE` | Render sahnesi diyaloğunu açar. Burada kamera listesi, kamera adı, pozlama, ışık sahnesi bağı, ortam ve çıktı ayarları düzenlenir. Diyalog şema doğrulamasının sonucunu da gösterir. |
| `RKAMERA` | `RENDERKAMERA`, `RENDERCAM`, `RENDERCAMERA` | Geçerli 3B görünümü yeni render kamerası olarak ekler. 3B görünüm kapalıysa önce açılır. |

Diyalogdaki **Görünümden kamera ekle** düğmesi `RKAMERA` ile aynı işi yapar. **Görünüme uygula** seçili kamerayı 3B görüntüleyiciye geri yükler; izdüşüm, konum, hedef, yukarı yön, görüş açısı ve dik izdüşüm yüksekliği geri gelir.

Menü (`Görünüm → 3B görünüm`): `RSAHNE`, `RKAMERA`.

## Biçim

```js
{
  format: 'vcrender', v: 1,
  unit: { name: 'mm' | 'cm' | 'm' | 'in' | 'ft', m: 0.001 },   // çizim biriminin metre karşılığı
  origin: [x, y, z],                                           // sahne orijini, çizim birimi (Z yukarı)
  cameras: [{
    id, name, type: 'perspective' | 'orthographic',
    translation: [x, y, z], rotation: [qx, qy, qz, qw],        // metre, Y yukarı, birim dördey
    targetDistance,                                            // yörünge merkezine uzaklık (m)
    perspective?: { yfov, aspectRatio?, znear, zfar? },        // radyan, metre
    orthographic?: { xmag, ymag, znear, zfar },                // yarı genişlik / yarı yükseklik (m)
    exposure: { mode: 'auto' | 'ev' | 'manual', ev100, aperture, shutter, iso, compensation },
    extras?: { zoom, fovDeg }                                  // yalnız dik izdüşümde: view3d'ye kayıpsız dönüş için
  }],
  activeCamera: id | null,
  lights: [{
    id, name, type: 'point' | 'spot' | 'directional', color: [r, g, b],  // doğrusal renk
    intensity,                    // nokta / spot: cd, yönlü: lx (KHR_lights_punctual birimleri)
    dim,                          // 0…1, ışığın kendi kısması
    translation, direction,       // metre, Y yukarı; yön birim vektör
    range?, spot?: { innerConeAngle, outerConeAngle }, cct?,
    group,                        // SAHNE kontrol grubu kimliği (ör. "C:TP1/3") ya da null
    ref                           // armatür UID'si ya da null
  }],
  lightScene: { studyId, sceneId } | null,   // SAHNE çalışması ve sahnesi
  environment: { kind: 'none' | 'color' | 'sky', color, strength, sun: { on, azimuthDeg, elevationDeg } },
  output: { width, height, samples, format: 'png' | 'exr', transparent },
  materials: {},                 // render-materials birimine ayrıldı; olduğu gibi korunur
  extras: {}
}
```

Sahne koordinatları **metre** ve **Y yukarıdır** (glTF 2.0 kuralı). <!-- geliştirici -->Çizim noktasından dönüşüm `src/export3d.js` ile aynıdır:<!-- /geliştirici -->

```
p_sahne = ((x − ox)·s, (z − oz)·s, −(y − oy)·s)      s = unit.m, o = origin
```

Dışa aktarıcılar geometriyi aynı `origin` ve `unit.m` ile üretmelidir. Büyük koordinatlı çizimlerde (ör. UTM) `origin` kayan nokta hassasiyetini korur.

### Sınırlar

En çok 64 kamera, 4096 ışık, 80 karakterlik ad, 16384 piksel kenar ve 65536 örnek saklanır. `materials` ve `extras` en çok 200 000 karakterlik düz JSON olabilir; işlev ve döngü içeren alanlar atılır.

## Kamera modeli

Kamera, glTF 2.0 kamerasıdır (Khronos glTF 2.0 Specification §3.10 "Cameras"; ISO/IEC 12113:2022 aynı metni yayımlar):

- Kamera yerel −Z yönüne bakar. Yerel +Y yukarı, +X sağdır.
- Perspektif: `yfov` dikey görüş açısıdır (radyan). `aspectRatio` en-boy oranıdır. `znear` > 0 olmalıdır. `zfar` yoksa uzak düzlem sonsuzdur.
- Dik: `xmag` ve `ymag` görünen alanın yarı genişliği ve yarı yüksekliğidir (metre).
- Konum ve yön düğüm dönüşümüyle verilir: `translation` ve birim dördey `rotation` (`w ≥ 0` kanonik).

glTF hedef noktası taşımaz. Bu yüzden view3d'nin yörünge merkezi `targetDistance` olarak saklanır: `hedef = konum + ileri · targetDistance`.

### view3d ↔ vcrender

| view3d (`src/view3d.js`) | vcrender |
|---|---|
| `camera.position`, `controls.target` (çizim birimi, Z yukarı) | `translation`, `rotation`, `targetDistance` |
| `persp.fov` (derece) | `perspective.yfov` (radyan) |
| `persp.aspect` | `aspectRatio` (dikte `xmag / ymag`) |
| `camera.near`, `camera.far` | `znear`, `zfar` (metre) |
| `orthoH / zoom` (görünen yükseklik) | `2 · ymag` (metre); `zoom` ve `fovDeg` `extras`'ta |
| `camera.up` | yuvarlanma yoksa dünya Z'si, varsa kameranın kendi yukarı ekseni |

Gidiş-dönüş (view3d → vcrender → view3d) `.vcad` JSON'u üzerinden de 1e-9 bağıl hata içinde kalır. Bu mm, m ve inç birimlerinde ve büyük orijin kaydırmalarında sınanmıştır.

Yukarı yön ipucu: view3d `camera.up` değerini her zaman (0, 0, 1) tutar. Kameranın sağ ekseni yataysa (yuvarlanma yoksa) dönüşte (0, 0, 1) verilir. Değilse kameranın dikgen yukarı ekseni verilir. Tam düşey bakışta ileri yön yukarıya paraleldir; o zaman yedek yukarı yön çizim +Y'sidir.

## Pozlama (EV)

Pozlama ISO 12232:2019 ve ISO 2720:1974'teki kavramlarla hesaplanır:

```
EV100 = log2(N² / t) − log2(S / 100)        N: diyafram, t: enstantane (s), S: ISO
EV100 = log2(L̄ · 100 / K),  K = 12,5       ortalama parlaklıktan (ISO 2720 yansıyan ışık ölçer sabiti)
L_max = 78 / (100 · q) · 2^EV100 = 1,2 · 2^EV100      q = 0,65
pozlama çarpanı = 1 / L_max
```

Kipler:

- `auto`: render sırasında ortalama sahne parlaklığından hesaplanır. Parlaklık bilinmiyorsa EV100 = 0 alınır.
- `ev`: EV100 doğrudan verilir.
- `manual`: diyafram, enstantane ve ISO'dan hesaplanır.

`compensation` EV cinsinden eklenir; pozitif değer görüntüyü parlaklaştırır (EV100'den çıkarılır).

## Işık sahnesi bağı ve etkin şiddet

Render sahnesi bir SAHNE çalışmasının sahnesine bağlanabilir (`lightScene`). Etkin şiddet şöyle hesaplanır:

```
I_etkin = intensity · dim · k_g
```

`k_g`, bağlı sahnede ışığın kontrol grubunun karartma düzeyidir (`src/light/scenes.js` `levelOf`). Sahnede tanımsız grup, sahnenin varsayılan düzeyini alır. Grupsuz ışık ya da bağ yoksa `k_g = 1` olur. Örnek: %50 kısılmış grupta 1000 cd'lik ışık 500 cd verir.

Bu birim ışıkları armatürlerden üretmez. <!-- geliştirici -->Armatür → render ışığı dönüşümü (IES/LDT, spot yaklaşığı) `src/render/photolights.js` modülündedir (bkz. [photolights](photolights.md)).<!-- /geliştirici -->

## `.vcad` kalıcılığı ve göç

Sahne `.vcad` dosyasında `docExt.renderscene` altında saklanır (`registerNativeHook`). Boş sahne (kamera, ışık, bağ, malzeme ve ek alanı yok) yazılmaz. DXF ya da DWG açılınca önceki çizimin sahnesi temizlenir.

Okumada şu adımlar uygulanır:

1. Sürüm saptanır (`detectVersion`).
2. v0 ise v1'e taşınır (`migrateV0`).
3. Ham v1 doğrulanır (`validateScene`); bulunan sorunlar diyalogda "Açılışta düzeltilen sorun sayısı" olarak gösterilir.
4. Normalleştirilir (`normalizeScene`): bozuk öğeler atılır, değerler sınırlara çekilir, yinelenen kimliklere `_` eklenir.

Normalleştirme sabit noktadır: kaydet → aç → kaydet aynı JSON'u verir.

### v0 (taslak biçim)

v0 yalnız göç için okunur:

```js
{ version: 0, units: 'mm',
  camera: { eye, target, up?, fovDeg?, ortho?, height?, ev? },
  lights: [{ pos, dir?, cd, dimPct?, group?, uid?, angleDeg?, color? }],
  size?: [w, h], samples? }
```

v0 koordinatları çizim birimi ve Z yukarıdır. Karartma yüzde (0–100) olarak tutulur. `dir` verilmiş ışık spot olur; `angleDeg` tam tepe açısıdır ve dış koni açısı yarısıdır.

## Birim

Sahne birimi çizimin `$INSUNITS` değerinden alınır: 1 → in, 2 → ft, 4 → mm, 5 → cm, 6 → m. Tanımsız ya da desteklenmeyen birimde, uygulamanın geri kalanı gibi mm kabul edilir. VoltCAD'de birim değişikliği yalnız etikettir: nesne koordinatları aynı sayılarla kalır. Bu yüzden çizim birimi değişince `origin` olduğu gibi korunur. Metre cinsinden bütün uzunluklar k = yeni birim (m) / eski birim (m) ile ölçeklenir: kamera ve ışık konumu (`translation`), `targetDistance`, `znear` / `zfar`, dik izdüşümde `xmag` / `ymag` ve ışık erimi (`range`). Böylece kameralar ve ışıklar geometriye göre aynı yerde kalır. Dönüşler, açılar, ışık şiddeti ve pozlama değişmez.

## Gizlilik

Sahne yalnız yerel belgeye (`.vcad`) yazılır. Bu birim ağ erişimi yapmaz.

## Sınırlamalar

- Gökyüzü ortamı (`environment.kind = 'sky'`) yalnız bir seçenek olarak saklanır. Gökyüzü modeli dl-sky birimindedir.
- `materials` alanını `MALZEME` komutu yazar (bkz. [materials](materials.md)); bu birim içeriğini doğrulamaz.
- Işık listesi diyalogda düzenlenmez; armatürlerden üretimin de arayüz komutu yoktur (bkz. [photolights](photolights.md)).
- Etkin şiddet doğrusal kabul edilir. Sürücü verimi ve kısmada renk sıcaklığı kayması yok sayılır (SAHNE ile aynı kabul).
