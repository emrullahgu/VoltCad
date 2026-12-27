# Fotometrik render ışıkları ve IES yazıcı

<!-- geliştirici -->

Dalga 4B, iş birimi **render-photolights** (bkz. `docs/arastirma/2026-12-13-dalga-4-plani.md` §2.2 ve §3.7).

Bu birim armatürleri render ışığına çevirir. Girdi, hesap çekirdeğinin armatür örnekleri ve tipleridir: EULUMDAT ya da IES LM-63 fotometrisi, isteğe bağlı L3D geometrisi. Çıktı `vcrender/1` sahne ışıklarıdır (bkz. [renderscene](renderscene.md)). EULUMDAT dosyalarını IES bekleyen motorlara vermek için bir LM-63-2019 yazıcı da vardır.

- Saf mantık: `src/render/photolights.js` (armatür → ışık), `src/light/ieswrite.js` (LM-63-2019 yazıcı). DOM ve three.js kullanmazlar.
- Okunan modüller (değişmedi): `src/photometry.js`, `src/light/phfile.js`, `src/light/illum.js`, `src/light/l3d.js`.
- Test: `tests/photolights.test.js`, `tests/ieswrite.test.js`.
- Arayüz komutu yoktur. Bu modülleri render-gltf-blender-bundle (GLB + IES + Blender paketi) ve render-realistic-raster kullanır.

> **Görselleştirme — fotometrik hesap değildir.** Punctual ışık (nokta / spot) dağılımı yalnız yaklaşık verir. IES profilini destekleyen motor (Blender Cycles) tam dağılımı kurar. Aydınlık düzeyi ve uygunluk değerleri FOTOMETRİ, radyozite ve gün ışığı motorlarından gelir.

## Armatür → ışık

```js
import { photoLightsFromInstances, applyPhotoLights } from './src/render/photolights.js';
const res = photoLightsFromInstances(instances, types, { unitM: S.unit.m, origin: S.origin });
applyPhotoLights(S, res);           // önceki fotometrik ışıkları değiştirir, elle eklenen ışıklara dokunmaz
```

`instances` illum.js armatür örnekleridir (`resolveInstances` çıktısı; konum metre, açılar radyan). Ek alanlar isteğe bağlıdır: `uid`/`ref` (armatür UID'si), `group` (SAHNE kontrol grubu), `dim` (0…1).

Her ışık için:

| Alan | Değer |
|---|---|
| `id` | `pl:<UID>`; UID yoksa `pl:<sıra>`. Yinelenen kimliğe `_` eklenir. |
| `type` | `spot` ya da `point` (aşağıdaki seçim kuralı) |
| `intensity` | cd (KHR_lights_punctual birimi). Spot: tepe şiddet × k. Nokta: akı eşdeğeri Φ·k / 4π. |
| `dim` | Örneğin kısması. Tasarım şiddeti değişmez, kısma bu alanda durur. Etkin şiddet `intensity · dim · k_g` (scene.js `effectiveLights`). |
| `translation` | Metre, Y yukarı. L3D ağı varsa ışık yayan nesnelerin alan ağırlıklı merkezi, yoksa ekleme noktası. |
| `direction` | Işık ekseni (armatür nadiri; eğim ve yanal eğim uygulanmış) |
| `spot` | `innerConeAngle` = ışın yarı açısı, `outerConeAngle` = alan yarı açısı (radyan, ≤ π/2) |
| `cct` | Dosyada "4000K" biçiminde renk sıcaklığı varsa (K). "840" gibi renk kodları yorumlanmaz. |
| `group`, `ref` | Örnekten |

Toplam çarpan hesap çekirdeğiyle aynıdır (illum.js `prepareInstance`, bakım faktörü 1):

```
k = fluxScale_tip · lampSetScale · fluxScale_örnek · TILT çarpanı
```

### Işık başına üst veri

Punctual ışıkta bulunmayan bilgiler sahnenin `extras.photolights` alanında saklanır ve `.vcad` gidiş-dönüşünde korunur. Sahnenin bütün `extras` alanı 200 000 karakterle sınırlıdır (scene.js `LIMITS.extrasChars`; aşılırsa `normalizeScene` bütün `extras`'ı atar). Bu yüzden kayıt sıkıştırılmıştır: ortak bilgiler tip tablosunda, ışık başına yalnız farklar durur, sayılar 6 anlamlı haneye yuvarlanır. 25 karakterlik UID'lerle 3000 ışık yaklaşık 177 000 karakter tutar.

```
extras.photolights = { v: 2, types: [tip kaydı], lights: { "<kimlik>": ışık kaydı } }
```

Tam üst veriyi `photoLightMeta(S, kimlik)` açar:

| Alan | Anlamı |
|---|---|
| `profile` | Fotometri dosyasının içerik özeti (`type.hash`; yoksa `type:<id>`). IES metni sahnede saklanmaz; tüketici `writeIes` ile üretir. |
| `scale` | k: IES profiline uygulanacak çarpan (Blender'da IES düğümünün gücü) |
| `flux`, `peak` | Armatür akısı (lm) ve tepe şiddet (cd), k dahil |
| `lampFlux` | Seçilen lamba setinin akısı × akı ölçekleri (lm) |
| `approx`, `reason` | `spot` / `point`; nokta seçildiyse neden: `upward`, `peak`, `wide` |
| `beamDeg`, `fieldDeg`, `upward` | Işın ve alan açısı (tam açı, °), yukarı akı oranı (tip başına) |
| `rotation` | Işık düğümü dördeyi (glTF): yerel −Z ışık ekseni, yerel +X C0 yönü. Saklanmaz; ışık yönü ve `c0Deg` açısından kurulur (`rotationFromDirection`). |
| `c0Deg` | C0 yönünün ışık ekseni çevresindeki açısı (°). Başvuru: sahne +X'in eksene dik izdüşümü; eksen +X'e yakınsa sahne −Z'nin. |
| `mirror` | Aynalı ekleme: C90 yönü yerel −Y'dir |
| `emit` | L3D ışık yayan nesneleri: toplam alan (m²), sayı, tek nesnede şekil |
| `gen` | Çizimden üretilen `dim`, `group`, `name` değerleri (aşağıya bakın) |

Tip kaydı: `typeId`, `profile`, `file`, `n` (üretilen ad), `k`, `flux1`, `peak1` (k = 1), `approx`, `reason`, `beamDeg`, `fieldDeg`, `upward`, isteğe bağlı `absolute`, `lampFlux1`, `emit`. Işık kaydı: `t` (tip sırası), ve yalnız gerekirse `k` (tipinkinden farklı çarpan), `a` (C0 açısı), `m` (ayna), `f` (örnek akı ölçeği), `d` (üretilen kısma), `g` (üretilen grup).

**Sınırlar.** `applyPhotoLights` ışık sayısını `LIMITS.lights` (4096) ile sınırlar: kullanıcı ışıklarından sonra kalan yer kadar ışık eklenir, fazlası için uyarı verilir. Üst veri yine de `extras` sınırını aşarsa sırayla şunlar bırakılır, her adımda uyarı verilir: önce üretim değerleri (`nogen: true`), sonra ışık tablosu (`truncated: true`), en son bütün fotometrik üst veri. Başka birimlerin `extras` verisi hiçbir durumda silinmez.

**Yeniden üretim.** Önceki fotometrik ışıklar `extras.photolights.lights` tablosundaki kimliklerdir. Tablo yoksa (kaybolmuş ya da kırpılmış), `pl:` önekli ışıklar fotometrik sayılır. Bu önek fotometrik ışıklara ayrılmıştır. Böylece kaydet / aç / yeniden üret döngüsünde ışıklar ikiye katlanmaz. `keep` seçeneği (varsayılan) eski ışığın `dim`, `group` ve `name` değerini yalnız kullanıcı bunu render sahnesinde değiştirdiyse korur. Bunu kayıtlı üretim değeriyle (`gen`) karşılaştırarak anlar. Değer değişmediyse çizimden gelen yeni değer yazılır. Böylece çizimdeki kısma, grup ya da tip değişikliği render sahnesine ulaşır. Üretim değerleri saklanamadıysa (`nogen`) çizimdeki değerler yazılır.

### Spot mu, nokta mı?

Işın ve alan açıları CIE 121:1996 eşikleriyle bulunur: şiddetin tepe değerin %50'sine ve %10'una düştüğü açılar (madde numarası **doğrulanmalı**; IES RP-16 "beam angle / field angle" tanımları da aynı eşikleri kullanır). Her C düzleminde (15° aralık) o düzlemin tepe şiddetinin γ açısından dışa doğru ilk düşüş noktası alınır, sonra düzlemlerin ortalaması kullanılır. Böylece eksen şiddeti tepenin yarısından az olan eksen dışı tepeli dağılımda da ışın kenarı tepenin dış yanında ölçülür. Eşiğe hiç ulaşmayan düzlem 0° sayılır.

Spot yaklaşığı şu durumlarda kötüdür. O zaman akıyı koruyan nokta ışık verilir:

| Koşul | `reason` |
|---|---|
| Yukarı akı oranı > %5 | `upward` |
| Tepe şiddetin γ açısı > 30° (yarasa kanadı, asimetrik yol armatürü) | `peak` |
| Alan yarı açısı > 85° | `wide` |

Eşikler `SPOT_RULES` içindedir ve VoltCAD kabulüdür (standart değeri değildir). `mode: 'point' | 'spot'` ve `intensity: 'peak' | 'axial' | 'flux'` seçenekleri kuralı geçersiz kılar.

Sınama örnekleri: I = I₀·cosⁿγ dağılımında ışın yarı açısı acos(0,5^(1/n)), alan yarı açısı acos(0,1^(1/n))'dir. Lambert dağılımında (n = 1) ışın açısı 120°, alan açısı 168,5°'dir. 1000 lm izotrop kaynak Φ/4π = 79,58 cd verir.

### Koordinatlar

Armatür yerel çerçevesi tip C'dir: nadir (ışık ekseni) −Z, C0 +X, C90 +Y. Dünya ← yerel dönüşüm `R·S`'dir (illum.js `poseMatrix`; aynalı eklemede S = diag(1, −1, 1)). Sahneye dönüşüm renderscene ile aynıdır: `p_sahne = (x − ox·m, z − oz·m, −(y − oy·m))`. Burada x, y, z metredir; orijin çizim birimindedir.

L3D kabulleri `src/light/l3d.js` ile aynıdır: ışık yayan nesne yerel −Z yönünde yayar, konumlar metredir.

## LM-63-2019 IES yazıcı

```js
import { writeIes, ldtToIes, iesFileName } from './src/light/ieswrite.js';
const { text, warnings } = ldtToIes(ldtMetni, 'armatur.ldt');   // ya da writeIes(ph, seçenekler)
```

Yazıcı ayrıştırılmış tip C fotometriyi kabul eder: EULUMDAT, IES ya da okumada C'ye çevrilmiş tip B. Yazılan şiddetler okunan mutlak şiddetlerin aynısıdır (EULUMDAT'ta cd/klm · Φ₁/1000 · çevirme katsayısı). Lamba adedi ve lamba başına akı 1. setten gelir. Böylece göreli fotometri korunur.

| Alan | Kaynak |
|---|---|
| 1. satır | `IES:LM-63-2019` |
| `[TEST]` `[TESTLAB]` `[ISSUEDATE]` `[MANUFAC]` (zorunlu) | IES anahtarları; EULUMDAT'ta armatür numarası, firma, dosya tarihi. Boşsa `N/A` yazılır ve uyarı verilir. |
| `[LUMCAT]` `[LUMINAIRE]` `[LAMP]` | Armatür numarası, adı, lamba tipi |
| `[_VOLTCAD_SOURCE]` | Kaynak biçim ve dosya adı, seçilen lamba seti, ölçek |
| TILT | Okunan TILT tablosu varsa `TILT=INCLUDE`, yoksa `TILT=NONE` |
| Açıklık | EULUMDAT satır 16–17 ışık yayan alan (m; en 0 ise yuvarlak: negatif çap). EULUMDAT boyu C90–C270 doğrultusundadır ve LM-63 genişliği olarak yazılır, eni LM-63 boyu olur (`phfile.js emitDims` ile aynı kural). |
| Yatay açılar | Simetriye göre: dönel `0`, çeyrek `0…90`, C0–C180 `0…180`, C90–C270 `90…270`, simetri yok `0…360` |
| Düşey açılar | Dosyadakiler. LM-63 tip C kuralı: 0 ya da 90°'de başlar, 90 ya da 180°'de biter. Değilse hata verilir. |

Seçenekler: `lampSet` (set numarası ya da `'sum'`; şiddet Φ_set/Φ₁ ile ölçeklenir), `scale` (şiddete ek çarpan), `keywords`, `date`, `opening`, `tilt: false`, `fileGenType`, `maxLine`, `eol`, `sig`. `fileGenType` tek bir ondalık sayı olmalıdır (ör. `1.10000`) ve metni olduğu gibi yazılır. Başka bir değer verilirse (satır sonu, fazladan belirteç) yok sayılır, `1.00001` yazılır ve uyarı verilir.

Sayılar üstel gösterimsiz ve 10 anlamlı haneyle yazılır. Gidiş-dönüş (EULUMDAT → IES → `parseIes`) bütün simetri türlerinde sınanır. Şiddet farkı I_max'a göre 1e-6'nın, akı farkı %0,5'in altındadır. Pratikte fark 1e-9'un altında kalır.

Anahtar değerleri ASCII'ye indirgenir. Türkçe harfler eşlenir (ş → s), aksanlar atılır, kalan karakterler `?` olur. Uzun değerler `[MORE]` satırlarıyla sürer.

**Doğrulanmalı.** LM-63-2019 metni elde değildir. Şu değerler yaygın uygulamadan alınmıştır:

- dosya üretim türü kodu `1.00001` ("tanımsız"),
- satır uzunluğu sınırı (burada güvenli taraf: LM-63-2002'nin 132 karakteri),
- `[ISSUEDATE]` biçimi (burada ISO 8601 `YYYY-AA-GG`),
- satır sonu CR LF ve karakter kümesi (burada ASCII).

## Standartlar ve kaynaklar

- ANSI/IES LM-63-2019 (IES dosya biçimi) — alan düzeni `src/photometry.js` ayrıştırıcısıyla aynı; metin kopyalanmadı.
- EULUMDAT biçimi (satır düzeni `src/photometry.js parseLdt` açıklamasında).
- CIE 121:1996 (armatür fotometrisi; ışın / alan açısı eşikleri — madde no. doğrulanmalı).
- Khronos KHR_lights_punctual (birimler: candela / lüks; spot koni açıları ≤ π/2).
- L3D (globallightingdata/l3d, MIT) — okuyucu `src/light/l3d.js`.
