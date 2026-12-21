# Eşik artışı fTI ve kenar oranı REI, EN 13201-3 (road-ti-rei) — Dalga 4C

İki saf modül:

- `src/road/ti.js`: eşik artışı fTI (yeti kaybettiren kamaşma). M sınıflarında yol yüzeyi parıltısı L̄ ile, C ve P sınıflarında uyum parıltısı La ile hesaplanır.
- `src/road/rei.js`: kenar aydınlık düzeyi oranı REI. Yol kenarının hemen dışındaki şeridin, hemen içindeki şeride göre ne kadar aydınlatıldığını gösterir.

İkisi de DOM kullanmaz ve `node --test` ile doğrudan sınanır. Test: `tests/road-ti-rei.test.js`.

Bu birim komut eklemez. YOLHESAP komutu ve arayüz road-ext (4D), rapor road-report (4E) biriminde gelir. Sonuçlar road-rules sınıf denetimine (`src/road/classes.js` `checkClass`) `fTI` ve `REI` anahtarlarıyla girer: `tiClassValues(res)` ve `reiClassValues(res)` bu anahtarları verir. road-luminance `classValues` çıktısıyla birleştirilerek M sınıfı denetimi tamamlanır.

Girdiler önceki birimlerden gelir:

- yol modeli ve armatür yerleşimi: `src/road/model.js` (road-model);
- L̄ ve boyuna ızgara: `src/road/en13201-3.js` (road-luminance);
- q0: `src/road/rtable.js` (road-rtable);
- aydınlık düzeyi ve göz düzlemi ölçüsü: `src/light/illum.js` (`contribution`, `illuminanceAt`, `Eeye`).

Göz aydınlık düzeyi yardımcısı (`eyeIlluminance`) `ti.js` içindedir. `src/light/outdoor.js` (EN 12464-2 GR) değişmedi.

## Kaynaklar

- prEN 13201-3:2026 §8.5.1–8.5.3 (fTI) ve §8.6 (REI). Plan bu maddeleri gösteriyor. Taslağın son hâli ve madde numaraları **doğrulanmalı**.
- EN 13201-3:2015'in eşdeğer bölümleri (madde numaraları **doğrulanmalı**).
- CIE 140:2019 (yol aydınlatması hesap yöntemi).
- CIE 146:2002 (yaş çarpanı, Vos bağıntısı).

Standart metinleri ve tabloları teliflidir. Bu modüllerde metin ya da tablo kopyası yoktur. Bağıntılar ilk ilkelerden kurulmuştur. Sınıf sınır değerleri (ör. M3 için en büyük fTI) dağıtılmaz; kullanıcı `src/rules/en13201-2.json` şablonuna kendi nüshasından girer.

## fTI

### Örtü parıltısı

Lv = K · Σₖ E_göz,k / θₖ²   [cd/m²], θ derece

| Simge | Anlamı |
|---|---|
| E_göz,k | k. armatürün gözde, bakış doğrultusuna dik düzlemde oluşturduğu aydınlık düzeyi [lx] |
| θₖ | Bakış doğrultusu ile göz → armatür doğrultusu arası açı |
| K | 9,86 · (1 + (A / 66,4)⁴). A gözlemci yaşıdır, varsayılan 23 yıl, K ≈ 10,0. `K` seçeneği ile sabit (ör. 10) verilebilir. Hangi baskının hangi katsayıyı kullandığı **doğrulanmalı**. |

Açı kuralları:

- θ < 1,5° ise θ = 1,5° alınır (kırpma). Kırpılan armatür varsa uyarı çıkar.
- θ > 60° olan armatür hesaba girmez (dışlama).
- Perdeleme: göz yüksekliğinden geçen yatay düzlemin 20° üstünde kalan armatürler (taşıt tavanı) hesaba girmez.
- Bakış yönünde gözlemcinin arkasında kalan ya da 500 m'den ileride olan armatür hesaba girmez.

Hepsi seçenekle değiştirilebilir: `thetaMin`, `thetaMax`, `screen` (`null`: perdeleme yok), `reach`. Değerler **doğrulanmalı**.

### fTI bağıntısı

| L̄ | fTI [%] |
|---|---|
| L̄ ≤ 5 cd/m² | 65 · Lv / L̄^0,8 |
| L̄ > 5 cd/m² | 95 · Lv / L̄^1,05 |

İki bağıntı L̄ = 5'te sürekli değildir. 65/5^0,8 ≈ 17,94 ve 95/5^1,05 ≈ 17,54, fark yaklaşık %2,3'tür. L̄ sınıra ±0,25 cd/m² yakınsa (`splitBand`) uyarı çıkar. Uyarı iki bağıntının verdiği değeri de gösterir. Sonuçta `fTIlow` ve `fTIhigh` alanları ayrıca durur.

### Gözlemci (M sınıfları)

- Göz yüksekliği 1,5 m.
- Enine her trafik şeridinin ortası.
- Bakış yol eksenine paralel ve yatayın 1° altında.
- Başlangıç: alanın başındaki armatür tam perdeleme sınırında olacak biçimde, x = x0 − (H − 1,5) / tan 20°. H sıraların en büyük montaj yüksekliğidir.
- Gözlemci, parıltı ızgarasının boyuna aralığı D ile N konum ilerler (bir S boyunca).
- Taşıt yolunun fTI değeri bütün gözlemci konumlarının en büyüğüdür. En elverişsiz konum `fields[i].worst` alanındadır.
- `direction: -1` verilirse gözlemci alanın sonundan başlar ve −x yönüne bakar. Çift yönlü yolda yön şerit başına verilir; biçim road-luminance ile aynıdır.

500 m erim için armatür sırası hesap sırasında yeniden çoğaltılır (`tiReplicate`). Yol modelinin kendi çoğaltma ayarı değişmez.

Başlangıç konumu ve adım kuralı **doğrulanmalı**.

### Akı kuralı

- `fluxRule: 'initial'` (varsayılan): Lv ve L̄ ilk akıyla, yani MF = 1 ile hesaplanır.
- `fluxRule: 'maintained'`: ikisi de MF ile hesaplanır.

fTI ∝ Lv / L̄^0,8 olduğundan iki kural arasındaki oran MF^0,2'dir. Kural **doğrulanmalı**; sonuçta her zaman uyarı çıkar.

### L̄ kaynağı (M sınıfları)

Öncelik sırasıyla:

1. `Lavg`: sayı ya da taşıt yolu başına dizi. Hangi bakım katsayısıyla hesaplandığı `LavgMF` ile verilir (verilmezse `MF`). `initial` kuralında L̄ / LavgMF kullanılır.
2. `luminance`: road-luminance `computeLuminance` sonucu. Sonuçtaki MF ile ilk akıya çevrilir.
3. `table`: r-tablosu. Parıltı bu birimde hesaplanır.

### C ve P sınıfları

`family: 'C'` ya da `'P'` seçilir. Yol yüzeyi parıltısı yerine uyum parıltısı La kullanılır:

- `La` verilirse o kullanılır.
- Verilmezse La = q0 · Ē alınır. Ē `Eavg` ile verilir. q0 `q0` ile verilir; verilmezse `table`dan (r-tablosu) hesaplanır.

Bu varsayım **doğrulanmalı**; sonuçta uyarı çıkar. Gözlemci kuralı M sınıflarıyla aynıdır. Kavşak ve meydan gibi düzensiz alanlar road-junction biriminde gelir; o birim `veilingLuminance` ve `fTIFromLv` işlevlerini kendi gözlemci noktalarıyla çağırabilir.

### Sonuç nesnesi (`vcroad-ti/1`)

| Alan | İçerik |
|---|---|
| `edition`, `standard` | `'2015'` → `EN 13201-3:2015`, `'prEN2026'` → `prEN 13201-3:2026` |
| `family`, `fluxRule`, `MF`, `K` | Kullanılan seçenekler |
| `observer` | `{eyeHeight, sightDown, screen, reach, back}`; `back` başlangıç geri uzaklığıdır |
| `luminaires` | Hesaba katılan (çoğaltılmış) armatür sayısı |
| `fields[]` | Taşıt yolu başına: `Lavg` (kullanılan L̄ ya da La), `Lv`, `fTI`, `formula`, `nearSplit`, `fTIlow`, `fTIhigh`, `worst`, `observers[]` |
| `fTI` | En elverişsiz taşıt yolunun fTI değeri |
| `warnings[]` | `{msgId, params, message}` |

## REI

REI = Ē_dış / Ē_iç

- Ē_iç: taşıt yolu kenarının hemen içindeki şeritte ortalama yatay aydınlık düzeyi.
- Ē_dış: aynı kenarın hemen dışındaki, aynı genişlikteki şeritte ortalama yatay aydınlık düzeyi.

### Şerit genişliği

w = en küçüğü(5 m, taşıt yolu genişliğinin yarısı, kenarın dışındaki engelsiz şeridin genişliği)

Örnekler:

| Taşıt yolu | Dış şerit | w |
|---|---|---|
| 6 m | 10 m yeşil alan | 3 m (W/2) |
| 12 m | 10 m yeşil alan | 5 m |
| 7 m | 2 m kaldırım | 2 m |

Engelsiz dış genişlik, en kesitte kenara bitişik ve taşıt yolu olmayan şeritlerin toplamıdır: kaldırım, bisiklet yolu, yeşil alan, banket, refüj.

- En kesitin dış ucunda hiç şerit tanımlı değilse dış genişlik sınırsız kabul edilir ve uyarı çıkar.
- `outside` seçeneği dış genişliği açıkça verir. Sayı: bütün kenarlar. `{A, B}`: yolun iki dış kenarı. Dizi: taşıt yolu sırasına göre `{lo, hi}`.
- Dış genişlik 0 ise o kenar değerlendirilmez.

Kural **doğrulanmalı**.

### Kenarlar

- Her taşıt yolunun iki kenarı ayrı değerlendirilir. Yolun REI değeri kenarların en küçüğüdür. Taşıt yolu başına değer `carriageways[]` alanındadır.
- İki taşıt yolu arasında ayırıcı şerit yoksa ortak kenar değerlendirilmez.
- Refüje bakan kenarlar varsayılan olarak değerlendirilir; uyarı çıkar. `medianEdges: false` ile dışarıda bırakılır. Baskının kuralı **doğrulanmalı**.

### Hesap noktaları

- Boyuna: parıltı ızgarasıyla aynı (S ≤ 30 m → N = 10; aksi hâlde D ≤ 3 m).
- Enine: her şeritte n = en büyüğü(2, ⌈w / 1,5⌉) nokta, d = w / n, ilk nokta kenardan d/2.

Nokta kuralı **doğrulanmalı**.

Aydınlık düzeyi `src/light/illum.js` ile hesaplanır. REI bakım katsayısından bağımsızdır, çünkü pay ve payda aynı çarpanla ölçeklenir. İç şeritte aydınlık düzeyi sıfırsa REI `null` olur ve uyarı çıkar. `evalPoint` seçeneğiyle aydınlık düzeyi başka bir motordan verilebilir. `visible` seçeneği engelleri (görünürlük) hesaba katar.

### Sonuç nesnesi (`vcroad-rei/1`)

| Alan | İçerik |
|---|---|
| `edition`, `standard`, `MF` | Kullanılan seçenekler |
| `edges[]` | Kenar başına: `carriageway`, `side` (`lo`/`hi`), `roadSide` (`A`/`B`/null), `w`, `inner`, `outer`, `outside`, `assumed`, `median`, `N`, `n`, `Ein`, `Eout`, `REI` |
| `carriageways[]` | `{carriageway, REI}` |
| `REI` | Kenarların en küçüğü |
| `warnings[]` | `{msgId, params, message}` |

## Sınırlar

- Kuru yol ve yalnız doğrudan bileşen hesaplanır.
- Sonuç tasarım yardımıdır. TEDAŞ onayı ya da kabul ölçümü yerine geçmez. Paket sertifikalı değildir.
- prEN 13201-3:2026 henüz son EN değildir. Bu birim 2026 baskısında da 2015 bağıntılarını kullanır ve uyarı verir.
- "Doğrulanmalı" işaretli bütün değerler kullanıcının kendi standart nüshasıyla kontrol edilmelidir.
- Bu birim ağ kullanmaz; çizim verisi makineden çıkmaz.

## Kullanım (kod)

```js
import { computeLuminance, classValues } from './src/road/en13201-3.js';
import { computeTI, tiClassValues } from './src/road/ti.js';
import { computeREI, reiClassValues } from './src/road/rei.js';
import { checkClass } from './src/road/classes.js';

const lum = computeLuminance(road, types, rTable, { MF: 0.8 });
const ti = computeTI(road, types, { luminance: lum, MF: 0.8 });
const rei = computeREI(road, types, { MF: 0.8 });
const res = checkClass(rules, 'M3', { ...classValues(lum), ...tiClassValues(ti), ...reiClassValues(rei) });
```
