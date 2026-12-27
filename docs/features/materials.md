# Render malzemeleri ve ışık renkleri (`vcmat/1`)

Dalga 4B, iş birimi **render-materials** (bkz. `docs/arastirma/2026-12-13-dalga-4-plani.md` §2.2 ve §3.7).

Elektrik tesisine özgü bir PBR malzeme kütüphanesi ve ışık rengi (renk sıcaklığı) kütüphanesidir. Malzemeler nesnelere, bloklara ve katman desenlerine atanır. Atamalar render sahnesinde (`vcrender/1`, bkz. [renderscene](renderscene.md)) saklanır. Sonraki render birimleri (gerçekçi raster, glTF / Blender paketi) malzemeyi buradan okur.

- Saf mantık: `src/render/materials.js` (renk ve ρ dönüşümü, CCT, EN 12464-1 aralıkları, şema, atama çözümü, glTF / three.js çıktısı). <!-- geliştirici -->DOM ve three.js kullanmaz.<!-- /geliştirici -->
- Yerleşik kütüphane: `data/render/materials.json` (35 malzeme, 9 ışık rengi).
- Arayüz ve kayıt: `src/ext/materials.js` (komut, diyalog, geri alma, katman adı değişimi kancası).
- Test: `tests/materials.test.js`.

> **Görselleştirme — fotometrik hesap değildir.** Kütüphanedeki ρ değerleri yaklaşıktır, ölçülmüş değildir (**doğrulanmalı**). Radyozite ve oda hesabı ρ değerini ODA tanımından alır. Bu birim radyozite koduna dokunmaz.

## Komutlar

| Komut | Takma adlar | İş |
|---|---|---|
| `MALZEME` | `RMAT`, `RMALZEME`, `RENDERMALZEME`, `MATERIALS` | Malzeme kütüphanesi ve atama diyaloğunu açar. |

Menü: **Görünüm → 3B görünüm → Render malzemeleri ve ışık renkleri…**

Diyalogda şunlar yapılır:

- Malzeme seçilir (kategoriye göre gruplu liste, arama). Renk örneği, ρ, metal, pürüzlülük, geçirgenlik ve rol uyarısı görünür.
- **Seçili nesnelere ata** / **Seçimden kaldır**: nesnenin kalıcı kimliğine (uid) atama.
- **Seçili blokların tanımına ata**: seçimdeki blok eklemelerinin blok adına atama (o bloğun bütün eklemeleri).
- **Katman kuralı ekle / güncelle**: katman deseni (`*`, `?` joker) ve isteğe bağlı yüzey rolü (tavan, duvar, zemin, çalışma yüzeyi, nesne). Kurallar ↑ / ↓ ile sıralanır, ✕ ile silinir.
- **Proje varsayılanı yap** / **Varsayılanı kaldır**.
- **Malzeme düzenle / kopyala**: yerleşik malzemenin kopyası ya da proje malzemesi kaydedilir. Proje malzemesi silinebilir.
- **Kütüphane içe aktar (JSON)…** / **Proje malzemelerini dışa aktar…**: `vcmatlib` paketi, yalnız yerel dosya.
- **Işık renkleri**: hazır renk sıcaklıkları ya da özel K değeri; **Tüm render ışıklarına uygula** render sahnesindeki ışıkların `color` ve `cct` alanlarını yazar. Şiddet (`intensity`) de `Y(color) · intensity` sabit kalacak biçimde düzeltilir; yoksa 'en büyük kanal 1' rengi ışığı karartırdı (2700 K'de Y ≈ 0,52). Geri alma renk, `cct` ve şiddeti birlikte geri yükler.

Her değişiklik **tek geri alma adımıdır** (Ctrl+Z). Katman yeniden adlandırılınca deseni tam olarak eski ada eşit kurallar yeni adı alır; joker desenler değişmez.

## Atama önceliği

1. **Nesne**: nesnenin uid'si. Blok içindeki nesnede önce kendi uid'si, sonra eklemenin uid'si.
2. **Blok**: blok adı (eklemenin kendisi ya da blok içindeki nesne).
3. **Katman deseni**: kurallar yukarıdan aşağı denenir, ilk eşleşen kazanır. Büyük / küçük harf duyarsızdır; Türkçe `i`, `ı`, `I`, `İ` aynı sayılır. Eşleyici doğrusal iki işaretçili joker algoritmasıdır (en kötü O(desen · ad)); düzenli ifade kullanılmaz, çok yıldızlı desenler arayüzü kilitlemez. Blok içindeki `0` katmanındaki nesne eklemenin katmanını alır (AutoCAD kuralı).
4. **Proje varsayılanı**.
5. **Yerleşik varsayılan**: `varsayilan-gri` (ρ 0,5).

Tanımsız bir malzemeye başvuran atama atlanır ve bir alt düzeye düşülür. Diyalog bu başvuruları uyarı olarak listeler.

## Malzeme modeli

glTF 2.0 metallic-roughness (ISO/IEC 12113:2022) ve şu eklentiler: `KHR_materials_ior`, `KHR_materials_transmission`, `KHR_materials_clearcoat`, `KHR_materials_emissive_strength`.

```js
{
  id, name, category, role?,            // role: 'ceiling' | 'wall' | 'floor' | 'work' | 'object'
  baseColor: [r, g, b],                 // doğrusal sRGB 0…1 (metalde F0 yansıma rengi)
  alpha, metallic, roughness, ior, transmission, clearcoat, clearcoatRoughness,
  emissive: [r, g, b], emissiveStrength, emissiveCct?,
  maps?: { baseColor|normal|roughness|metallic|emissive: { name, scaleM } },   // yalnız dosya adı
  note?
}
```

Kütüphane dosyasında difüz malzeme `rho` + `hex` ile yazılabilir: `hex` yalnız renk tonunu verir; renk, Y = ρ olacak biçimde ölçeklenir. Bir kanal 1'i aşarsa renk aynı Y'yi koruyarak griye doğru doygunluk kaybeder.

### ρ ↔ baseColor

```
ρ = Y(baseColor) · (1 − metallic) · (1 − transmission)
Y(c) = 0,2126·R + 0,7152·G + 0,0722·B      (doğrusal sRGB → CIE Y; IEC 61966-2-1:1999, ITU-R BT.709-6)
```

Difüz malzemede (metal 0, geçirgenlik 0) ρ = Y(baseColor). Gidiş-dönüş 1e-6 içinde kalır (test). glTF dielektrik modelindeki Fresnel aynasal katmanı (ior 1,5 → F0 ≈ 0,04) ρ'ya katılmaz, çünkü radyozite yüzeyleri tam yayıcı (Lambert) kabul eder. Metal ya da çoğunlukla geçirgen malzemede diyalog "Lambert ρ ile temsili zayıf" notu gösterir.

### Işık rengi (CCT)

- Planck eğrisi: Krystek (1985) rasyonel yaklaşımı, CIE 1960 (u, v), 1000–15 000 K, |Δuv| < 1e-4. c2 = 1,4388e-2 m·K kabulüyle (CIE 15:2018; madde numarası **doğrulanmalı**).
- xy → XYZ → doğrusal sRGB: IEC 61966-2-1 matrisi (D65). Gamut dışı negatif kanallar 0'a kırpılır.
- Işık rengi en büyük kanal 1 olacak biçimde verilir (`KHR_lights_punctual` `color` 0…1). Dönüşteki `y = Y(color)`; render şiddeti `cd / y` ile düzeltilirse fotometrik şiddet korunur. `applyCctToLight` bunu yapar: `intensity ← intensity · Y(eski renk) / Y(yeni renk)`. `normalize: 'Y'` seçeneği Y = 1 verir.
- Ters yön (xy → CCT): Planck eğrisine en yakın nokta, mired ekseninde altın oran araması. Duv işaretlidir; |Duv| > 0,05 ise CCT geçersiz sayılır (**doğrulanmalı**).
- <!-- geliştirici -->Test: 2700 / 4000 / 6500 K xy ve RGB, Planck tablo değerleriyle 0,01 içinde (gerçekte 1e-3).<!-- /geliştirici --> CIE A kaynağı (2856 K, c2 = 1,435e-2) x = 0,44757, y = 0,40745 ile 5e-4 içinde.
- Gerçek lambaların eğriden sapması (Duv) ve renksel geriverim hesaba katılmaz. Yüksek basınçlı sodyum gibi kaynaklar eğriden belirgin sapar; renkleri yaklaşıktır.

### EN 12464-1 yararlı yansıtma aralıkları

| Rol | Aralık |
|---|---|
| Tavan | 0,7–0,9 |
| Duvar | 0,5–0,8 |
| Zemin | 0,2–0,4 |
| Çalışma yüzeyi / büyük nesneler | 0,2–0,7 (**doğrulanmalı**) |

Değerler EN 12464-1:2011 §4.2.2 ile aynıdır. 2021 baskısındaki madde numarası ve çalışma yüzeyi aralığı **doğrulanmalı**. Rolü olan katman kuralı (kural rolü, yoksa malzeme rolü) ve rolü olan proje malzemeleri denetlenir. Uyarı kodları `MAT.RHO.LOW` ve `MAT.RHO.HIGH`'dır. Yerleşik kütüphanede bilinçli tek istisna koyu halıdır (ρ 0,12), uyarı örneği olarak durur.

## Nerede saklanır

Silinen nesnenin ataması kendiliğinden kalkmaz; "Seçimden kaldır" ile kaldırılır.

Atamalar render sahnesiyle `.vcad` dosyasında saklanır. Boş durum yazılmaz.

```js
{
  format: 'vcmat', v: 1,
  library: { [id]: malzeme },                    // proje malzemeleri; yerleşik kimlikli kayıt yerleşiği geçersiz kılar
  assign: {
    objectsByMat: { [id]: [uid, …] },            // nesne atamaları malzemeye göre gruplu (eski objects {uid: id} de okunur)
    blocks:  { [blokAdı]: id },
    layers:  [ { pattern, mat, role? } ],         // sıralı
    default: id | null
  }
}
```

Okumada bozuk girdiler atlanır ve hata listesine yazılır (diyalog "Kayıtta düzeltilen sorun sayısı" gösterir). Sınırlar: 2048 proje malzemesi, 20 000 nesne ataması, 20 000 blok ataması, 1024 katman kuralı. Asıl sınır alanın JSON boyutudur: render sahnesi `materials` alanını en çok 200 000 karakter saklar (`src/render/scene.js` `LIMITS.extrasChars`; aşan alan kayıtta boşalırdı). Sığmayan değişiklik uygulanmaz ve uyarı verilir. 25 karakterlik UID ile gruplu biçimde yaklaşık 7 000 nesne ataması sığar; daha büyük çizimlerde katman / blok kuralı kullanın.

<!-- geliştirici -->
Silinen nesnelerin atamaları otomatik budanmaz: UID'ler model ve paftalar boyunca tek kapsamdadır ve model belgesinde görünmeyen (pafta, blok içi) nesnelerin ataması yanlışlıkla silinebilirdi. "Seçimden kaldır" ile elle kaldırılır.
<!-- /geliştirici -->

<!-- geliştirici -->
Kütüphane anahtarları malzeme kimliği kurallarına uyar (1–64 karakter); `__proto__`, `constructor`, `prototype` kimlik olarak, `__proto__` nesne / blok anahtarı olarak reddedilir.
<!-- /geliştirici -->

## Diğer birimler için arayüz

```js
import { materialForEntity, materialsStateOf, commitMaterials } from './src/ext/materials.js';
materialForEntity(doc, ent, { block, insertUid, insertLayer })   // → { id, source, material }

import { toGltfMaterial, toThreeParams, reflectanceOf, cctToRgb } from './src/render/materials.js';
toGltfMaterial(mat)   // → { material (glTF 2.0 JSON, extras.voltcad.rho), extensionsUsed }
toThreeParams(mat)    // → MeshPhysicalMaterial parametreleri (doğrusal renkler)
```

Doku başvuruları (`maps`) glTF çıktısına yazılmaz; dokuları paketleyen tüketici kendi `images` / `textures` dizinleriyle ekler.

## Lisans ve veri

- Kod GPL-3.0-or-later. Yeni bağımlılık yoktur.
- Yerleşik kütüphanedeki değerler VoltCAD tarafından yazılmış yaklaşık değerlerdir. Metal F0 renkleri gerçek zamanlı PBR literatüründeki yaygın tablolardan alınmıştır (**doğrulanmalı**).
- **Doku dağıtılmaz.** Doku dosyaları kullanıcıdan gelir. ambientCG ve Poly Haven CC0 dokularının kullanım koşulları **doğrulanmalı** (plan §5).
- Ticari renk sistemi adları (ör. RAL) kullanılmaz. Kullanıcı kendi renk tablosunu `vcmatlib` JSON olarak içe aktarabilir<!-- geliştirici --> (K-R3 kararı bekleniyor)<!-- /geliştirici -->.
- Ağ erişimi yoktur. İçe ve dışa aktarma yalnız yerel dosyadır. Doku girdisi yalnız dosya adıdır; yol ya da adres reddedilir.

## Sınırlar

- ρ yaklaşıktır, spektral değildir. Tek sayı (CIE Y) renk bilgisini kaybeder.
- Çok katmanlı malzemeler (KHR_materials_sheen, _volume, _diffuse_transmission vb.) yoktur. Opal difüzör `transmission` + pürüzlülükle yaklaşık temsil edilir.
- Malzeme ataması radyozite ρ'sunu değiştirmez. ODA tanımındaki ρ ile malzeme ρ'su arasındaki bağ ileride ele alınacaktır.
