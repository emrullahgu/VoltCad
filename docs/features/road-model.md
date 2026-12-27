# Yol modeli: en kesit ve armatür düzeni (`src/road/model.js`)

<!-- geliştirici -->

Dalga 4 / 4A birimi **road-model**. Yol aydınlatması hesabının (road-luminance, road-illum, road-ti-rei, road-ext)
ortak girdisidir. Modül DOM kullanmaz. Doğrudan `node --test tests/road-model.test.js` ile sınanır.

Arayüz ve komutlar bu birimde yoktur. YOLKESIT / YOLDUZEN diyalogları road-ext biriminde (4D) gelir.

## Koordinat çerçevesi

- `x`: yol boyunca. `y`: yolun enine. `z`: yukarı. Yol yüzeyi `z = 0`. Birim metredir.
- En kesit `y = 0`'dan başlar. Şeritler art arda dizilir.
- **A kenarı:** ilk taşıt yolunun alt (küçük `y`) bordürü. **B kenarı:** son taşıt yolunun üst bordürü.
- Hesap alanı aynı sıradaki iki ardışık armatür arasıdır: `x0 … x0 + S`. `layout.fields` her taşıt yolu için ayrı
  alandır (EN 13201-3 alanı taşıt yolu başına tanımlar); hesap ızgarası bunlarla kurulur. `layout.field` yalnız
  `kerbA … kerbB` zarfıdır ve çift taşıt yolunda refüjü de içerir.

## Model (`vcroad/1`)

```js
{
  schema: 'vcroad/1',
  edition: '2015' | 'prEN2026',          // §6 K-Y3: iki baskı birden, sürüm alanıyla
  profile: [{ kind, width, lanes? }],     // kind: carriageway | median | footway | cycleway | verge | shoulder
  arrangement: { type, side?, median?, rows? },
  geometry: { H, overhang, tilt, spacing, x0 },   // m, m, °, m, m
  replicate: {} | { before?, after? } | { count },   // {}: geometriden (5H)
  typeId: null,
}
```

`normalizeRoad` eksik alanları doldurur ve virgüllü sayıları çevirir. Geçersiz modelde ileti kimlikli hata fırlatır
(`msgId`, `params`). İki kez uygulanınca aynı nesneyi verir. Bu yüzden `.vcad` gidiş-dönüşü kararlıdır.
`validateRoad` hata ve uyarıları ayrı listeler halinde döndürür.

## Düzenler

| `type` | Sıralar | Açıklama |
|---|---|---|
| `single` | A veya B (`side`) | Tek taraflı |
| `opposite` | A, B | Karşılıklı. Aynı `x`, taşıt yolu eksenine göre `y` simetrisi |
| `staggered` | A, B | Kaydırılmış (zikzak). B sırası `S/2` faz farkıyla |
| `median-twin` | M−, M+ | Refüjde çift konsol. Aynı direkten iki taşıt yoluna bakış |
| `median-twin-opposite` | M−, M+, A, B | Refüj + iki dış kenar |
| `custom` | `rows` | Serbest sıra: `{y | ref:'A'|'B', facing:±1, phase, H?, tilt?, overhang?}` |

Konum: `x = x0 + (i + phase)·S`, `z = H`. A sırası `y = kerbA + overhang`. B sırası `y = kerbB − overhang`.
Refüj sıraları iki yandaki taşıt yolunun bordüründen yolun içine doğru `overhang` kadar uzaktadır (M− `y = lo.y1 − overhang`,
M+ `y = hi.y0 + overhang`); refüjle taşıt yolu arasında yeşil alan ya da banket olabilir.

Mutlak `y` ile verilen serbest sırada sarkma, armatürün baktığı yöndeki taşıt yolundan ölçülür: `facing = +1` için
üst kenarı `y`'nin ötesindeki ilk taşıt yolu (bordür `y0`), `facing = −1` için alt kenarı `y`'nin berisindeki son
taşıt yolu (bordür `y1`). O yönde taşıt yolu yoksa en yakını alınır. `y` verilen sırada `overhang` yok sayılır (uyarı).

**Sarkma (overhang):** armatürün fotometrik merkezi ile en yakın taşıt yolu kenarı arasındaki yatay uzaklık.
Yolun içine doğru pozitiftir.

## Çoğaltma

- `{count: n}`: sıra başına `n` armatür, `i = 0 … n−1`.
- `{before: b, after: a}`: `i = −b … a`. Sıra başına `a + b + 1` armatür.
- Varsayılan `replicate: {}`: sayılar geometriden türetilir (`autoReplicate`). Hesap alanının her noktasından `5·H`
  uzaklığa kadar olan armatürler sayılır (H sıraların en büyüğü):
  `before = ⌈5H/S + maxFaz⌉ + 1`, `after = ⌈1 + 5H/S − minFaz⌉ + 1`. Örnek: H = 12, S = 24 → önce 4, sonra 5.
- Yalnız `before` ya da `after` verilirse diğeri türetilir. `layout.replicate` kullanılan sayıları verir.
- Açık verilen sayılar 5H bölgesini kapsamıyorsa uyarı üretilir. **Doğrulanmalı:** bölge tanımı EN 13201-3 baskısına
  göre değişebilir; road-luminance gerekirse açıkça verir.

## Girdi sınırları (`LIMITS`)

`.vcad` güvenilmeyen girdidir. Şerit ≤ 50, trafik şeridi 1–20, şerit genişliği ≤ 200 m, H ≤ 100 m, |sarkma| ≤ 100 m,
S 0,5–1000 m, serbest sıra ≤ 50, |faz| ≤ 10, |x0| ≤ 10⁶ m. `normalizeRoad` yalnız bilinen anahtarları saklar
(`arrangement`: type, side, median, rows; `geometry`: H, overhang, tilt, spacing, x0; `replicate`: count, before, after;
sıra: id, y, ref, facing, phase, H, overhang, tilt). `typeId` metin ya da `null` olmalıdır.

## Duruş ve C/γ dönüşümü

Armatür örnekleri `src/light/illum.js` çerçevesine çevrilir (`toInstances`, `prepareRoadScene` → `prepareScene`).

- Yerel +X = C0, +Y = C90, γ = 0 nadir.
- C0 yol boyuncadır. C90 yolun içine bakar. +y'ye bakan sıra `rotZ = 0`, −y'ye bakan sıra `rotZ = π`.
- Uygulama eğimi (ışık eksenini yolun içine kaldıran dönüş) illum.js'te `roll`'dur.

`anglesTo(prep, nokta)` bir noktanın `C`, `γ` ve uzaklığını verir. `aimPoint` eğimli ışık ekseninin yolu kestiği noktadır.

Elle türetilen denetimler (`tests/road-model.test.js`):

- Eğimsiz armatürün nadirinde γ = 0.
- Eğim ψ = 10°, H = 10 m. Armatürün tam altında γ = ψ, C = 270°. `y = ov + H·tanψ` noktasında γ = 0.
- Aynı armatürde `y = ov + H` noktasında γ = 45° − ψ = 35°, C = 90°.
- Yol boyunca `x = H` noktasında yerel vektör `(H, −H sinψ, −H cosψ)` olur. Bu yüzden γ = atan(√(1+sin²ψ)/cosψ).

## Direk ve konsol (`poleGeometry`)

Girdi: direk boyu `poleH`, konsol boyu `arm`, konsolun yatayla açısı `armAngle`, direğin bordür gerisindeki uzaklığı
`setback`, ek eğim `extraTilt`. Çıktı:

- `H = poleH + arm·sin(armAngle)`
- `overhang = arm·cos(armAngle) − setback`
- `tilt = armAngle + extraTilt`

Armatürün konsolla aynı eksende takıldığı varsayılır. Parametre adları TEDAŞ Usul ve Esaslar 2022 Ek-2 çizimine
karşılık gelir. Bu eşleme **doğrulanmalı**.

## Kaynaklar

- EN 13201-3:2015 ve prEN 13201-3:2026 §6.2–6.4: yol ve armatür düzeni tanımları.
- TEDAŞ Yol Aydınlatması Usul ve Esaslar (2022) md. 12, Ek-2: direk ve konsol geometrisi.

Standart ve şartname metni kopyalanmamıştır. Tanımlar ilk ilkelerden kurulmuştur.

## Sınırlar

- Yol düz ve yataydır. Eğimli yol, viraj ve kavşak yoktur (kavşak: road-junction, viraj parıltısı: Dalga 5, §6 K-Y6).
- Hesap noktaları, gözlemciler ve ızgara bu birimde yoktur (road-luminance, road-illum).
