# Yol aydınlatması: enerji göstergeleri D_P ve D_E, dimleme, TEDAŞ W/km ve tesis kodu (`src/road/en13201-5.js`)

Dalga 4 / 4C birimi **road-energy**. EN 13201-5'e göre güç yoğunluğu göstergesini (D_P) ve yıllık enerji tüketimi
göstergesini (D_E) hesaplar. Gece dimleme profilini dilimlere böler. TEDAŞ için km başına kurulu gücü (W/km) ve tesis
kodunu üretir. Girdi road-model modeli (ya da `layoutRoad` çıktısı) ve isteğe bağlı olarak road-illum sonucudur
(`evaluateRoadIllum`). Modül DOM kullanmaz. `node --test tests/road-energy.test.js` ile sınanır.

Arayüz ve komutlar bu birimde yoktur. YOLHESAP diyaloğu road-ext biriminde (4D) gelir. Direk düzeni optimizasyonu
(road-optimize) ve yol raporu (road-report) bu modülü kullanır.

## Bağıntılar

Kaynak EN 13201-5:2015'tir. Madde numaraları **doğrulanmalı**. Standart metni kopyalanmamıştır; bağıntılar ilk
ilkelerden kurulmuştur.

| Gösterge | Bağıntı | Birim |
|---|---|---|
| Güç yoğunluğu D_P | P / Σ (Ē_i · A_i) | W/(lx·m²) |
| Yıllık enerji tüketimi D_E | Σ_j (P_j · t_j) / A | Wh/(m²·yıl) |
| Km başına kurulu güç | n · P · 1000 / S | W/km |
| Km başına armatür | n · 1000 / S | adet/km |

- **P:** Hesap bölümündeki armatürlerin toplam sistem gücüdür (sürücü dahil). Yol bölümü, aynı sıradaki iki ardışık
  armatür arasıdır (uzunluk S).
- **Ē_i, A_i:** i. alt alanın bakımlı ortalama yatay aydınlık düzeyi ve alanı. road-illum sonucu verilirse her şerit
  ayrı alt alandır (A_i = şerit genişliği · S). Yalnız Ē verilirse bütün taşıt yolları aynı Ē ile alınır ve uyarı
  eklenir. M sınıfı yollarda da D_P yatay aydınlık düzeyiyle hesaplanır.
- **n (düzen çarpanı):** S boyunca düşen armatür sayısıdır. Tek taraflı 1, karşılıklı 2, kaydırılmış 2 (her sıra
  S'de bir, yarım faz), refüjde çift konsol 2, refüjde çift konsol + karşılıklı 4, serbest düzende sıra sayısı.
- **P_j, t_j:** j. çalışma diliminde çekilen güç ve dilimin yıllık süresi. Dimlemede güç oranı
  p(k) = p0 + (1 − p0)·k'dır (`src/light/energy.js` `dimPower` ile aynı doğrusal model). p0 varsayılanı 0'dır.
  Sürücünün gerçek dimleme eğrisi ürün belgesinden alınmalıdır.
- **Bekleme gücü:** Çalışılmayan saatlerdeki güç (`standby`, armatür başına W) isteğe bağlıdır, varsayılanı 0'dır.
  D_E'ye eklenip eklenmeyeceği **doğrulanmalı**.

Örnek (kabul ölçütü): P = 60 W, S = 40 m, tek taraflı, 7 m yol, Ē = 15 lx →
D_P = 60 / (15 · 280) = 0,01429 W/(lx·m²) ve 1500 W/km.

## Yıllık çalışma saatleri ve dimleme dilimleri

Armatürler alacakaranlık anahtarıyla güneş yükseltisi h0'da açılıp kapanır. Varsayılan h0 = −0,833°'dir (gün
batımı/doğumu tanımı). Fotosel eşiği **doğrulanmalı**; `h0` ile değiştirilir. Gün batımı ve doğumu saat açısından
hesaplanır:

- cos ω0 = (sin h0 − sin φ · sin δ) / (cos φ · cos δ)
- öğle = 12 − EoT/60 + (15·tz − λ)/15 (yerel standart saat)

δ (deklinasyon) ve EoT (zaman denklemi) `src/pv/sun.js`'ten gelir. Yaz saati yoktur; saat dilimi sabittir (Türkiye
UTC+3). Her günün gecesi o günün batımından ertesi günün doğumuna kadardır. Yılın ilk sabahı (00:00 → doğum) ve son
gecesi (batım → 24:00) yıl sınırında kesilir.

Gece saat sınırlarıyla dilimlere bölünür. Varsayılan sınırlar 22:00, 00:00 ve 05:00'tir (proje varsayımı). Bu dört
dilim verir: akşam–22:00, 22:00–00:00, 00:00–05:00, 05:00–sabah. Varsayılan profilde üçüncü dilim dimlidir
(`dim`, ör. 0,5). Her dilimin düzeyi `levels` ile ayrı verilebilir. Sınır gecenin dışında kalırsa dilim kısalır ya
da boşalır.

Dilimler elle de verilebilir: `{h: yıllık saat, level}` ya da `{share: toplam saatin kesri, level}`.

## TEDAŞ

TEDAŞ Usul ve Esaslar 2022 md. 13–15. Madde eşlemesi **doğrulanmalı**.

- **W/km denetimi:** Üst sınır `src/rules/tedas-yol-2022.json` içindeki `enerji.w_km_ust_sinir` alanındadır. Programla
  boş (`null`) gelir (§6 K-Y2). Sınır boşsa denetim `ok: null` verir ve uyarı eklenir. Profil doğrulanmamışsa
  (`dogrulandi: false`) ayrıca uyarı eklenir.
- **Tesis kodu:** Her direk grubu için `<armatür kodu>-<direk yüksekliği m>-<konsol kol sayısı>` yazılır. Gruplar
  ` / ` ile ayrılır, aynı kod bir kez yazılır. Örnek: `S3-12-1 / S2-10-0`. Alanların anlamı ve sırası TEDAŞ
  nüshasından **doğrulanmalı**. Biçim `template` ile değiştirilebilir (yer tutucular `{tip}`, `{H}`, `{kol}`).
  Yüksekliğin tam sayı değilse bir ondalığı nokta ile yazılır (ör. `A1-7.5-2`).
- **Yoldan direk grupları:** Refüjde çift konsolda iki sıra aynı direği paylaşır (kol 2). Yan sıralarda kol sayısı
  `kol` seçeneğidir (varsayılan 1: tek kollu konsol; 0: direk tepesi). Armatür kodu tek metin ya da sıra kimliği →
  kod eşlemesi olarak verilir (`{median: 'S3', A: 'S2', B: 'S2'}`; `'*'` diğerleri için).

## API

```js
import { roadEnergy, nightProfile, profileEnergy, installationCode } from './src/road/en13201-5.js';

const r = roadEnergy(road, {
  P: 60,                       // armatür başına sistem gücü [W]
  illum,                       // evaluateRoadIllum sonucu (ya da Eavg: 15)
  profile: { lat: 41, lon: 29, tz: 3, dim: 0.5 }, // ya da slices: [{h, level}, …]
  p0: 0, standby: 0,           // dimleme taban güç oranı, bekleme gücü [W/armatür]
  tedas,                       // normalizeTedasProfile çıktısı (varsayılan: programla gelen şablon)
  tip: 'S3', kol: 1,           // verilirse tesis kodu üretilir
});
// r.DP, r.wPerKm, r.luminairesPerKm, r.annual.{E, DE, kWhPerKm, perSlice, hours}, r.tedas.{ok, limit}, r.code, r.warnings
```

Sonuç `schema: 'vcroad-energy/1'`, `edition`, `arrangement`, `n`, `S`, `P`, `Psec` (bölüm gücü), `areas`, `A` ve
`clauses` (kaynak maddeleri) de taşır. Yardımcılar: `arrangementFactor`, `powerDensity`, `wattsPerKm`,
`luminairesPerKm`, `switchHourAngle`, `sunEvents`, `annualNightSlices`, `normalizeSlices`, `energyDensity`,
`tedasPowerCheck`, `groupCode`, `roadPoleGroups`, `sliceNames`.

## Sınırlar

- EN 13201-5 D_P ve D_E için sınır değeri vermez. Karşılaştırma için kullanıcı kendi proje hedefini kullanır.
- Uyarlanabilir aydınlatma (trafik/hava durumuna göre anlık sınıf değişimi) kapsam dışıdır (§6 K-Y6, Dalga 5).
  Burada yalnız saate bağlı sabit dimleme profili vardır.
- Fotosel eşiği, bekleme gücünün D_E'ye katılması ve TEDAŞ tesis kodunun alan sırası **doğrulanmalı**.
- Sürücü kaybı ve dimleme eğrisi doğrusal kabul edilir.

## Test

`tests/road-energy.test.js` şunları sınar:

- P = 60 W, S = 40 m, tek taraflı, 7 m, Ē = 15 lx için D_P = 0,01429 W/(lx·m²) ve 1500 W/km;
- karşılıklı ve kaydırılmış düzende çarpan 2 (D_P ve W/km iki katı); çarpanın yerleşimdeki armatür yoğunluğuyla aynı
  olduğu;
- %50 dimlemede dört dilimin enerji toplamı (elle);
- p0, bekleme gücü ve kesirli dilimler;
- h0 = 0'da saat açısının `sunsetHourAngle` ile aynı olduğu; ekvatorda 12 h gün; İstanbul öğle saati;
- yıllık dilim toplamının günlük gece süreleri toplamıyla eşleştiği; 22–24 ve 00–05 dilimlerinin 41°K'de tam
  730 h ve 1825 h olduğu;
- road-illum sonucuyla D_P; TEDAŞ sınırı boş/dolu; tesis kodu `S3-12-1 / S2-10-0` ve refüjde çift konsol.

Testlerdeki TEDAŞ sınırı uydurmadır, TEDAŞ değeri değildir.
