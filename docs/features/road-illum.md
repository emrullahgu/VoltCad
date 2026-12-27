# Yol aydınlatması: aydınlık düzeyi sınıfları C, P, HS, SC, EV (`src/road/en13201-3-illum.js`)

<!-- geliştirici -->

Dalga 4 / 4B birimi **road-illum**. EN 13201-3'e göre aydınlık düzeyi ölçülerini hesaplar ve sonucu EN 13201-2
sınıflarıyla karşılaştırır. Girdi road-model yerleşimi (`layoutRoad`) ve `src/light/illum.js` sahnesidir. Sınıf
denetimi road-rules biriminin `checkClass` işlevini kullanır. Modül DOM kullanmaz.
`node --test tests/road-illum.test.js` ile sınanır.

Arayüz ve komutlar bu birimde yoktur. YOLHESAP diyaloğu road-ext biriminde (4D) gelir. Parıltı (M sınıfları)
road-luminance birimindedir.

## Ölçüler

Nokta kaynak bağıntıları `illum.js`'tedir. ε geliş doğrultusunun düşeyle açısıdır. α, gelişin yataydaki izdüşümü ile
yarım silindirin baktığı yön arasındaki açıdır.

| Ölçü | Bağıntı | Yükseklik | Yön |
|---|---|---|---|
| Eh (yatay) | I·cos ε / d² | yol yüzeyi | — |
| Ehs (yarı küresel) | I·(1 + cos ε) / (4 d²) | yol yüzeyi | — |
| Esc (yarı silindirik) | I·sin ε·(1 + cos α) / (π d²) | 1,5 m | varsayılan 0° ve 180° (yol ekseni boyunca) |
| Ev (düşey düzlem) | I·cos θ / d² | 1,5 m | varsayılan 0° ve 180° |

1,5 m yükseklik ve varsayılan yönler **doğrulanmalı** (EN 13201-3:2015 §7.2). Yükseklik `height`, yönler
`directions` seçeneğiyle değiştirilebilir. Esc ve Ev için her yön ayrı hesaplanır. Sınıf değeri yönler arasındaki
en küçük minimumdur. En fazla 360 yön kabul edilir (`MAX_DIRECTIONS`); nokta × yön sayısı da sınırlıdır.

## Hesap ızgarası

EN 13201-3:2015 §7.2 ve prEN 13201-3:2026 §7.2.2–7.2.9. Madde eşlemesi **doğrulanmalı**.

- **Boyuna:** D = S/N. S ≤ 30 m ise N = 10. S > 30 m ise N, D ≤ 3 m veren en küçük tam sayıdır. İlk sıra alanın
  başından D/2 uzaktadır.
- **Enine:** d = W/n. n ≥ 3 olur ve d ≤ 1,5 m veren en küçük tam sayıdır. İlk nokta kenardan d/2 uzaktadır.
  Örnek: 3,5 m'de 3 nokta, 7 m'de 5 nokta.
- **Düzensiz alan** (kavşak, meydan; `{loops}`): sınır kutusunda aralığı en çok `maxSpacing` olan hücre merkezleri
  alınır. Varsayılan 1,5 m'dir. Bu değer enine kuraldan türetilmiş bir varsayımdır ve **doğrulanmalı**. Çokgen dışında
  kalan noktalar atılır. Delikler çift-tek kuralıyla işlenir (`calcsurf.js` `pointInLoops`). Küçük alanda bile eksen
  başına en az 3 hücre alınır (enine kuraldaki n ≥ 3 gibi); tek noktalı ızgarada Uo kendiliğinden 1 olurdu. Alanda 9'dan
  az nokta kalırsa "Hesap noktası az" uyarısı eklenir.
- **Hazır noktalar** (`{points}`): çağıran tarafın verdiği noktalar olduğu gibi kullanılır.

prEN 2026 baskısında ızgara kuralı 2015 ile aynı varsayılır ve sonuca uyarı eklenir.

## Sınıf ölçütleri

Sınır değerleri `src/rules/en13201-2.json`'dadır. Programla gelen şablonda bütün sınırlar boştur (`null`), çünkü
standart tabloları telifli olduğu için dağıtılmaz. Kullanıcı kendi nüshasından girer. Sınır boşsa denetim "–" gösterir
ve sonuç `ok: null` olur. TEDAŞ 2022 md. 8, Çizelge 5–6 aynı ölçüt adlarıyla girilir (**doğrulanmalı**).

| Aile | Ölçüler | Ölçüt anahtarları |
|---|---|---|
| C | Eh | `E_ort`, `Uo` = Emin/Ē |
| P | Eh (+ yüz tanımada Ev, Esc) | `E_ort`, `E_min` (+ `Ev_min`, `Esc_min`) |
| HS | Ehs | `Ehs_ort`, `Uo` = Ehs,min/Ehs,ort |
| SC | Esc | `Esc_min` |
| EV | Ev | `Ev_min` |

**Aşırı aydınlatma:** Ortalama, sınıf değerinin 1,5 katını aşarsa `overLighting.flag` kalkar ve uyarı eklenir.
Dayanak EN 13201-2:2015 P sınıfı çizelge notudur. Aynı çarpanın C ve HS'ye uygulanması proje kabulüdür ve
**doğrulanmalı**. Çarpan `overFactor` ile değiştirilebilir. Bayrak sınıf uygunluğunu (`ok`) değiştirmez.

## API

```js
import { evaluateRoadIllum, evaluateIllum } from './src/road/en13201-3-illum.js';

// Yol modelinde: her seçili şerit ayrı hesap alanıdır (x0 … x0 + S)
const r = evaluateRoadIllum(road, types, { cls: 'C3', MF: 0.8, strips: 'carriageway', rules });
// strips: 'carriageway' (varsayılan) | 'all' | 'footway' | ['footway', 'cycleway'] | [0, 2]
// r.ok: hepsi sağlıyorsa true, biri sağlamıyorsa false, karar verilemiyorsa null
// MF verilmezse 1 varsayılır; r.mfDefaulted = true ve uyarı eklenir (EN 13201-2 sınırları bakımlı değerdir)
// Hazır yerleşim (layoutRoad çıktısı) verilecekse tam olmalı (luminaires, road, cs, field); eksikse hata

// Serbest alan (kavşak, meydan): hazırlanmış illum.js sahnesiyle
const a = evaluateIllum(scene, { loops: [[0, 0, 20, 0, 20, 15, 0, 15]], maxSpacing: 1.5 }, { cls: 'C2', edition: '2015' });
```

Sonuç nesnesi şunları taşır: `schema: 'vcroad-illum/1'`, `edition` (`'2015' | 'prEN2026'`), `rulesEdition`, `cls`,
`grid` (N, n, D, d, nokta sayısı), `measures` (ölçü ve yön başına istatistik), `values` (ölçüt değerleri), `check`
(`checkClass` çıktısı), `overLighting`, `ok`, `warnings`. `keepValues: true` ile nokta değerleri de döner.

Yardımcılar: `longitudinalCount`, `transverseCount`, `stripGrid`, `areaGrid`, `measureValues`, `valueStats`,
`classValues`, `overLighting`, `familyMeasures`.

## Sınırlar

- Yalnız doğrudan bileşen hesaplanır. Yüzeylerden yansıyan ışık eklenmez. Yol aydınlatmasında bu olağan
  varsayımdır.
- Engel ve gölge yoktur. `visible` seçeneğiyle çağıran taraf görünürlük işlevi verebilir.
- Islak yol, tünel ve uyarlanabilir aydınlatma kapsam dışıdır (§6 K-Y6, Dalga 5).
- Kavşak ve meydanlarda çizimdeki direklerle değerlendirme road-junction birimindedir (4C). Bu birimin `evaluateIllum`
  işlevini kullanır.

## Test

`tests/road-illum.test.js` şunları sınar:

- izotrop armatür altında Eh = I/H²;
- Esc ve Ehs bağıntıları (%0,5) ve Ev;
- 3,5 m'de 3 nokta, 7 m'de 5 nokta; S = 25/30/36/40 m'de N;
- düzensiz alan ızgarası (delikli çokgen);
- Ē > 1,5 × sınıf değerinde aşırı aydınlatma bayrağı;
- C, P (yüz tanıma), HS, SC, EV aileleri;
- yol modelinde karşılıklı düzende simetri, bakım faktörü ölçeklemesi ve şerit seçimi.

Testlerdeki sınır değerleri uydurmadır, standart değeri değildir.
