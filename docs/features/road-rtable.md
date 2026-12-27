# Yol yüzeyi r-tablosu (road-rtable) — Dalga 4A

<!-- geliştirici -->

Saf modül `src/road/rtable.js`: yol yüzeyinin indirgenmiş parıltı katsayısı tablosu (r-tablosu) için veri modeli, içe aktarma (CSV/JSON), enterpolasyon ve türetilmiş büyüklükler (q0, S1, S2). DOM kullanmaz, `node --test` ile doğrudan sınanır. Şema: `src/road/rtable-schema.json`. Test: `tests/road-rtable.test.js`.

Bu birim komut eklemez. RTABLO komutu ve tablo saklama road-ext biriminde (4D), parıltı hesabı road-luminance biriminde (4B) gelir.

## Lisans ve veri ilkesi (plan §6 K-Y1: a + c)

- CIE r-tabloları (R1–R4, C1–C2, N1–N4) ve EN 13201 tabloları **teliflidir**. Depoda ve kurulumda **tablo değeri yoktur**, yalnız şema vardır.
- Tabloyu kullanıcı kendi lisanslı nüshasından içe aktarır. İçe aktarılan her tablo `dogrulandi: false` olarak işaretlenir. Kullanıcı değerleri nüshasıyla karşılaştırıp onaylar.
- Tablo yoksa M (parıltı) sınıfları hesaplanamaz. C/P (aydınlık düzeyi) sınıfları yine çalışır.
- `lambertTable(ρ)` tam yayıcı yüzeyin analitik tablosudur. Telifli veri değildir, yalnız sınama ve kıyas içindir.

## Tanımlar (CIE 144:2001; prEN 13201-3:2026 §5.3, Ek A)

| Büyüklük | Tanım |
|---|---|
| q(β, γ) | Parıltı katsayısı, L = q·E [cd·m⁻²·lx⁻¹] |
| r(β, γ) | r = q·cos³γ. Tablolar genelde r·10⁴ olarak yazılır (`olcek` = 1e-4). |
| β | Işığın geliş düzlemi ile gözlem düzlemi arasındaki açı, 0…180° (simetrik; −β ve 360−β aynı değeri verir) |
| tanγ | Geliş açısının tanjantı, 0…12 |
| q0 | Ortalama parıltı katsayısı: q0 = ∫Ω0 q dω / Ω0 |
| S1 | r(0, 2) / r(0, 0) |
| S2 | q0 / r(0, 0) |

Tek armatür terimi: L = r(β, tanγ)·I / H² (`luminanceTerm`). Toplam, bakım katsayısı ve gözlemci düzeni road-luminance birimindedir.

## Eksenler

CIE / EN 13201-3 ızgarası (yalnız eksen tanımı):

- β: 0, 2, 5, 10, 15, 20, 25, 30, 35, 40, 45, 60, 75, 90, 105, 120, 135, 150, 165, 180 (20 değer);
- tanγ: 0…2 arasında 0,25 adımla, 2…12 arasında 0,5 adımla (29 değer).

Başka ızgaralar da kabul edilir. Özet bu durumda "Eksenler CIE/EN 13201-3 standart ızgarasından farklı" uyarısı verir.

**Eksik satır/sütun kuralı:** Eksen standart eksenin *kesin alt kümesiyse* ve standart eksenin en az yarısı kadar değer içeriyorsa tablo bozuk sayılır (`E_MISSING_ROW` / `E_MISSING_COL`). Bu kural iç satırların düşmesini, son satırın (tanγ = 12) ve son sütunun (β = 180) düşmesini de yakalar. Hata iletisi eksik değerleri, uç değerler dahil, listeler (`RtableError.missing`). Daha seyrek, kendi ızgarası olan tablolar (ör. tanγ = 0, 1, 3, 6, 12) kabul edilir. Bilerek kesilmiş bir tablo `allowSubsetAxes: true` seçeneğiyle içe aktarılabilir. Bu denetim içe aktarma kapısıdır: `summarize`, `toCSV` ve `scaleToQ0` modele girmiş tabloyu yeniden denetlemez.

## Enterpolasyon

- r(β, tanγ) β ve tanγ eksenlerinde **ikili doğrusal** hesaplanır. Düğümlerde değer birebir aynıdır, iki düğüm arasında doğrusaldır.
- β ve tanγ sonlu sayı olmalıdır (`E_BETA`, `E_TANG`). `luminanceTerm` ayrıca ışık şiddetini (sonlu, ≥ 0; `E_INTENSITY`) ve montaj yüksekliğini (sonlu, > 0; `E_HEIGHT`) denetler. Böylece NaN sessizce toplamlara karışmaz.
- **tanγ > son eksen değeri** (ör. 12) için seçenek `outOfRange` vardır:
  - `'zero'` (varsayılan): r = 0, katkı yok;
  - `'clamp'`: son satır kullanılır. `qAt` bu durumda cos⁻³γ çarpanını da son eksen değerinde alır, q sınırsız büyümez;
  - `'error'`: hata verilir.

  prEN 13201-3:2026 §5.3.2'deki kesin kural **doğrulanmalı**.
- Boş hücre (CIE tablolarında büyük β / büyük tanγ köşesi) `null` olarak saklanır. Enterpolasyonda ve q0'da 0 sayılır, özette uyarı çıkar.

## q0 hesabı

dω = sinγ dγ dβ ve q = r/cos³γ olduğundan her β sütununda q, tanγ'ya göre düğümler arasında doğrusal alınır. Ardından ∫ q·t·(1+t²)^(−3/2) dt kapalı biçimde hesaplanır. β boyunca yamuk kuralı uygulanır. Ω0 = Δβ·(1 − 1/√(1 + tmax²)). Bu yöntem Lambert yüzeyi için tamdır (q0 = ρ/π, S2 = 1).

Not: r'yi doğrusal alıp integrallemek kaba tanγ ızgarasında Lambert için yaklaşık %1 fazla verir. Bu yüzden q'da doğrusal alınır. CIE'nin ağırlık katsayılı sayısal yöntemiyle farkı kullanıcı tablosuyla **doğrulanmalı**.

**İki ara değer farkı:** `rAt` / `qAt` r'yi doğrusal enterpole eder, `q0Of` ise q'yu (= r/cos³γ) doğrusal alır. Aynı tablo için bunlar iki farklı ara değerdir. Düğümlerde aynıdırlar, düğümler arasında kaba tanγ adımlarında yaklaşık %1 mertebesinde ayrılırlar.

**Boş hücre:** q0 integralinde boş hücre 0 sayılır. Gerçek CIE tablolarındaki boş köşenin (büyük β, büyük tanγ) q0'ı ne kadar düşürdüğü **doğrulanmadı**. CIE 144'teki q0 değerleriyle karşılaştırılmalıdır. Bu, R3 / TEDAŞ Çizelge 7 karşılaştırmasını aşağı çekebilir.

## Sınıflandırma (S1)

| Seri | Sınıf | S1 aralığı | Standart q0 (bilgi) |
|---|---|---|---|
| R | R1 | < 0,42 | 0,10 |
| R | R2 | 0,42 – 0,85 | 0,07 |
| R | R3 | 0,85 – 1,35 | 0,07 |
| R | R4 | ≥ 1,35 | 0,08 |
| C | C1 | < 0,40 | 0,10 |
| C | C2 | ≥ 0,40 | 0,07 |

Eşikler ve standart q0 değerleri **doğrulanmalı** (CIE 144 / CIE 66).

`scaleToQ0(tablo, q0)` tablonun biçimini korur, yalnız ölçeğini gerçek yüzeyin ölçülmüş q0'ına göre değiştirir.

## İçe aktarma biçimleri

**CSV** (`parseCSV`, `importTable`):

```
# ad: Kullanıcı R3
# kaynak: kendi nüsham, Tablo X
# olcek: 0.0001
# q0: 0.07
tanG\beta,0,2,5,…,180
0,…
0.25,…
…
12,…
```

- İlk veri satırı başlıktır. İlk hücre etikettir, kalan hücreler β değerleridir (°). Sonraki her satır bir tanγ değeri ve r değerlerinden oluşur.
- Düzen önce başlığın ilk hücresindeki etiketten okunur. tanγ (`tan`, `γ`, `gamma`) β'dan (`β`, `beta`) önce geliyorsa normal düzendir (`tanγ\β`). β önce geliyorsa tablo **devriktir** (`β\tanγ`: satırlar β, sütunlar tanγ). Yalnız biri adlandırılmışsa o, satır ekseni sayılır.
- Etiket boş ya da belirsizse (ör. `x`) başlığın en büyük değeri ≤ 12 ise devrik varsayılır. Bu durumda tabloya bir içe aktarma uyarısı eklenir (`uyarilar`), `summarize` bunu da gösterir.
- `transposed` seçeneği her durumda etiketi ve sezgisel kuralı ezer.
- Ayırıcı kendiliğinden bulunur: virgül, noktalı virgül ya da sekme. Noktalı virgül ve sekmede ondalık virgül kabul edilir. UTF-8 BOM atlanır.
- `#` ile başlayan satırlar yorumdur. `# anahtar: değer` biçimindeki satırlar üst veri olarak okunur: `ad`, `kaynak`, `olcek`, `q0`, `not`.
- Boş hücre, `-` ya da `–` boş hücre (`null`) sayılır.

**JSON**: `rtable-schema.json` biçimi (`format: "voltcad-rtable/1"`). `r` dizisinde satırlar tanγ, sütunlar β sırasındadır.

### Reddedilen girdiler (hata kodu `RtableError.code`)

| Kod | Durum |
|---|---|
| `E_ROW_LEN` | Eksik ya da fazla hücre (satır numarasıyla) |
| `E_MISSING_ROW` / `E_MISSING_COL` | Standart eksenden satır/sütun düşmüş (iç, son satır tanγ = 12 ya da son sütun β = 180) |
| `E_TANG0` | tanγ = 0 satırı yok |
| `E_CELL` | Metin hücre |
| `E_NEG` | Negatif değer |
| `E_AXIS_*` | Eksen sayı değil, sırası bozuk ya da aralık dışında |
| `E_R00` | r(0, 0) ≤ 0 |
| `E_BETA`, `E_TANG`, `E_INTENSITY`, `E_HEIGHT` | `rAt` / `qAt` / `luminanceTerm` girdisi geçersiz (NaN, tanımsız, negatif) |
| `E_CSV_SHORT`, `E_CSV_HEAD`, `E_JSON`, `E_FORMAT`, `E_FIELDS`, `E_SCALE`, `E_Q0` | Biçim hataları |

Hata iletileri arayüz dilindedir (`t()`). İngilizce karşılıkları `src/locales/en/w4a-road-rtable.json` dosyasındadır.

## API özeti

`validateTable`, `parseCSV`, `layoutFromLabel`, `toCSV`, `importTable`, `rAt`, `qAt`, `foldBeta`, `luminanceTerm`, `q0Of`, `s1Of`, `s2Of`, `classifyS1`, `summarize`, `scaleToQ0`, `lambertTable`. Sabitler: `FORMAT`, `CIE_BETA`, `CIE_TANG`, `DEFAULT_SCALE`, `OUT_OF_RANGE`, `CLASS_LIMITS`.

## Testler

`tests/road-rtable.test.js` şunları sınar:

- Lambert tablosu q0 = ρ/π (%0,5), S1 = cos³(atan 2), S2 = 1;
- sabit olmayan q için q0: tanγ'ya göre doğrusal q ve β'ya göre de değişen q, bağımsız Simpson integraline karşı (10⁻⁶);
- `qAt` 'clamp' kuralında sınırlı kalması; NaN / tanımsız β, şiddet ve yükseklik reddi;
- CSV düzeninin başlık etiketinden okunması, belirsiz etikette uyarı;
- düğümde birebir ve aralıkta doğrusal enterpolasyon;
- β simetrisi;
- tanγ > son eksen kuralının üç seçeneği;
- CSV gidiş-dönüş (virgül, noktalı virgül ve ondalık virgül, sekme, devrik);
- bozuk CSV reddi (iç satır, son satır tanγ = 12, son sütun β = 180, üç iç satır, kesilmiş tablo; eksik hücre, metin hücre, negatif değer);
- şemanın modelle aynı alanlara sahip olması;
- depoda tablo verisi bulunmaması.

**Kullanıcı R3 tablosu sınaması:** Kullanıcı lisanslı R3 tablosunu yerelde verirse q0, S1 ve S2, TEDAŞ Çizelge 7 değerleriyle karşılaştırılır:

```
VOLTCAD_RTABLE_R3=C:\tablolarim\r3.csv VOLTCAD_RTABLE_R3_REF=C:\tablolarim\r3-cizelge7.json npm test
```

`r3-cizelge7.json` örneği: `{"q0": …, "S1": …, "S2": …, "tol": 0.05}`. Tablo verilmezse bu test `skip` olur. Telif nedeniyle ne tablo ne de çizelge değerleri depoda yer alır.

## Sınırlar

- Yalnız kuru yol. Islak yol (W tabloları) Dalga 5'e bırakıldı (K-Y6).
- prEN 13201-3:2026 henüz son EN değildir. Tablo dışı kuralı ve q0 sayısal yöntemi **doğrulanmalı**.
- Boş hücrenin q0'da 0 sayılması CIE 144 q0 değerleriyle **doğrulanmadı** (gerçek tablo depoda yok).
- Hesap tasarım yardımıdır. TEDAŞ onayı ya da kabul ölçümü yerine geçmez.
