# Yol modeli: en kesit ve armatür düzeni (`src/road/model.js`)

Dalga 4 / 4A birimi **road-model**. Yol aydınlatması hesabının (road-luminance, road-illum, road-ti-rei, road-ext)
ortak girdisidir. Modül DOM kullanmaz. Doğrudan `node --test tests/road-model.test.js` ile sınanır.

Arayüz ve komutlar bu birimde yoktur. YOLKESIT / YOLDUZEN diyalogları road-ext biriminde (4D) gelir.

## Koordinat çerçevesi

- `x`: yol boyunca. `y`: yolun enine. `z`: yukarı. Yol yüzeyi `z = 0`. Birim metredir.
- En kesit `y = 0`'dan başlar. Şeritler art arda dizilir.
- **A kenarı:** ilk taşıt yolunun alt (küçük `y`) bordürü. **B kenarı:** son taşıt yolunun üst bordürü.
- Hesap alanı aynı sıradaki iki ardışık armatür arasıdır: `x0 … x0 + S`.

## Model (`vcroad/1`)

```js
{
  schema: 'vcroad/1',
  edition: '2015' | 'prEN2026',          // §6 K-Y3: iki baskı birden, sürüm alanıyla
  profile: [{ kind, width, lanes? }],     // kind: carriageway | median | footway | cycleway | verge | shoulder
  arrangement: { type, side?, median?, rows? },
  geometry: { H, overhang, tilt, spacing, x0 },   // m, m, °, m, m
  replicate: { before, after } | { count },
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
Refüj sıraları refüj kenarından taşıt yolunun içine doğru `overhang` kadar uzaktadır.

**Sarkma (overhang):** armatürün fotometrik merkezi ile en yakın taşıt yolu kenarı arasındaki yatay uzaklık.
Yolun içine doğru pozitiftir.

## Çoğaltma

- `{count: n}`: sıra başına `n` armatür, `i = 0 … n−1`.
- `{before: b, after: a}`: `i = −b … a`. Sıra başına `a + b + 1` armatür.
- Varsayılan `before = 3`, `after = 3`. **Doğrulanmalı:** hesaba katılacak armatür bölgesi EN 13201-3 baskısına göre
  değişir. road-luminance birimi bu değeri baskıya göre açıkça verir.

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
