# İklim verisinden gün ışığı (Dalga 4, dl-climate)

<!-- geliştirici -->

**Ne yapar:** Kullanıcının iklim dosyasından (EPW) saatlik dış gün ışığı serisi üretir. Dosyada aydınlık alanları varsa onları okur. Yoksa ışınımdan Perez 1990 ışık etkinliği modeliyle aydınlık düzeyini hesaplar. Yıllık metrikler için kullanım takvimi maskesi üretir. EN 17037 hedefleri için gereken dış yaygın aydınlık medyanını (Ev,d,med) kullanıcının kendi EPW'sinden hesaplar.

Bu birimin arayüzü ve komutu yoktur. Saf, DOM'suz modüllerdir, işçi (worker) içinde de çalışır. Kullanan birimler: dl-en17037 (Ev,d,med), dl-annual (saatlik seri, takvim), dl-dc (saatlik gök).

> Hesap tamamen yereldir, ağ kullanılmaz; iklim dosyası makineden çıkmaz. Perez 1990 katsayıları yayımlanmış makale değerleridir, VoltCAD ekibince makalenin özgün nüshasından **doğrulanmamıştır** (`kullanici_dogruladi: false`). Kullanıcı aynı biçimde kendi tablosunu verebilir.

## Dosyalar
| Dosya | İçerik |
|---|---|
| `src/daylight/efficacy.js` | `perezIlluminance` (Evg, Evb, Evd, Lvz), `dewPoint`, `precipitableWater`, `validateEfficacyTable`, `PEREZ_EFFICACY` |
| `src/daylight/epwillum.js` | `parseEpwIllum` (EPW + aydınlık alanları), `daylightSeries`, `illuminanceSums`, `compareFileModel`, `medianDiffuseIlluminance`, `evdMedFromEpw`, `resolveEvdMed`, `hourSky`, `median`, `EPW_ILLUM_FIELDS`, `SOURCE`, `EVD_BASES`, `EVD_SOURCES` |
| `src/daylight/schedule.js` | `occupancySchedule`, `localStandardTime`, `scheduleLabel`, `SCHEDULE_PRESETS`, `SCHEDULE_KINDS` |
| `src/rules/perez-efficacy.json` | Perez 1990 katsayıları (4 bağıntı × 8 ε kutusu), model uçları için VoltCAD varsayılanları; `kullanici_dogruladi: false` |
| `tests/daylight-climate.test.js` | Kabul sınamaları (aşağıda) |

`src/pv/weather.js` **değiştirilmedi** (§6 K-G6: ayrı okuyucu). `parseEpwIllum` önce `parseEpw`'yi çağırır, sonra aynı satır süzgeciyle aydınlık alanlarını ekler. Böylece zaman dizisi, ışınım ve uyarılar PV hesabıyla birebir aynıdır.

## Perez ışık etkinliği (`efficacy.js`)
Kaynak: Perez R., Ineichen P., Seals R., Michalsky J., Stewart R. (1990), "Modeling daylight availability and irradiance components from direct and global irradiance", *Solar Energy* 44(5):271–289.

| Çıktı | Bağıntı (Z: güneş zenit açısı, radyan) |
|---|---|
| Küresel yatay Evg | G·(a + b·W + c·cos Z + d·ln Δ) |
| Dolaysız normal Evb | I·max(0, a + b·W + c·exp(5,73·Z − 5) + d·Δ); dolaysız yatay Evbh = Evb·sin h |
| Yaygın yatay Evd | D·(a + b·W + c·cos Z + d·ln Δ) |
| Zenit parıltısı Lvz | D·(a + c·cos Z + c′·exp(−3·Z) + d·Δ) |

- ε ve Δ, dl-sky'nin `perezParams` işlevinden gelir (Perez 1990 denklem 1–2). ε kutusu `src/pv/transpose.js` `perezBin`'dendir. Yeni algoritma yazılmadı.
- DHI = 0 iken (gündüz, DNI > 0) ε sonsuza gider: en açık gök kutusu (8) ve Δ = 0 (ln Δ için `deltaMin` tabanı) kullanılır, `epsilon: Infinity` döner. Böylece DHI = 0 ile DHI → 0⁺ arasında sıçrama olmaz.
- Yoğuşabilir su W [cm] = exp(0,07·Td − 0,075) (Wright, Perez, Michalsky 1989). Td, EPW'nin çiy noktası alanından okunur. Alan yoksa kuru termometre ve bağıl nemden Magnus bağıntısıyla hesaplanır (Alduchov & Eskridge 1996 katsayıları).
- Model uçları için VoltCAD seçimleri (makalede yok, **doğrulanmalı**): ln Δ için Δ ≥ 0,01; çiy noktası yoksa W = 2 cm; W 0,1–8 cm aralığına kırpılır. Değerler `perez-efficacy.json` `varsayilanlar` bölümündedir.
- Negatif çıkan etkinlik 0'a kırpılır.
- Güneş yüksekliği ≤ 0 ya da ışınım yoksa bütün çıktılar 0'dır (`night: true`).

## EPW aydınlık alanları (`epwillum.js`)
EnergyPlus "EPW Data Dictionary" alan sırası (1'den sayılır): 8 çiy noktası [°C] (eksik 99,9), 17 küresel yatay aydınlık [lx], 18 dolaysız normal aydınlık [lx], 19 yaygın yatay aydınlık [lx] (eksik ≥ 999900), 20 zenit parıltısı [cd/m²] (eksik ≥ 9999).

- Bazı dönüştürücüler aydınlık alanlarını gündüz saatlerinde de 0 yazar. Gündüz toplamı 0 ise alanlar eksik sayılır (`illum.zeroFilled`), uyarı yazılır ve model kullanılır.
- **Zaman kuralı `weather.js` ile aynıdır.** Etiket h, (h−1, h] aralığının sonudur ve yerel **standart** saattir. Değerler aralığın ortalamasıdır. Güneş konumu aralık ortasında, yani etiketten 30 dakika önce hesaplanır.
- **Yaz saati uygulanmaz.** EPW standart saattedir. Seri UTC'ye sabit saat dilimiyle çevrilir. Mart ve ekim geçişlerinde ne güneş konumu ne de takvim kayar.
- **Gece saatleri 0'dır.** Aralık ortasında güneş ufkun altındaysa, dosyada değer olsa bile bütün aydınlık değerleri 0 yazılır (`SOURCE.NIGHT`).

### Saatlik seri (`daylightSeries`)
| `source` | Davranış |
|---|---|
| `auto` (varsayılan) | O saatte dosyada yaygın aydınlık varsa dosya, yoksa Perez modeli |
| `file` | Yalnız dosya. Eksik saat `SOURCE.MISSING` ve NaN olur |
| `model` | Her zaman Perez modeli (dosyadaki ışınımdan) |

Her saat için kaynak `series.source[i]` dizisinde, sayılar `series.counts` içinde tutulur. `compareFileModel` dosya ile modelin yıllık toplamlarını karşılaştırır.

### Saatlik gök (`hourSky`)
Perez tüm-hava gök biçimi (dl-sky) o saatin Evd değerine ölçeklenir. O saatte DHI ışınımı yoksa, yani yalnız dosyadaki aydınlık alanı varsa, biçim için CIE kapalı gök kullanılır (`shape: 'cie-overcast'`). Ölçekleme sürekli tümlemedir. 8760 saatlik döngülerde dl-sky'nin `skyVector(..., {normalize: 'discrete'})` işlevi tercih edilmelidir.

## Ev,d,med
EN 17037:2018+A1:2021 Ek A, iç hedef aydınlık düzeyini gün ışığı faktörüne D_T = E_T / Ev,d,med bağıntısıyla çevirir. Ev,d,med, dış yaygın yatay aydınlık düzeyinin gün ışığı saatlerindeki medyanıdır.

| `basis` | Seçilen saatler |
|---|---|
| `half-year` (varsayılan) | Güneş yüksekliği en büyük olan yılın yarısı (saatlik veride 4380 saat) |
| `sun-up` | Güneşin ufkun üstünde olduğu bütün saatler |
| `mask` | Yalnız maskede işaretli saatler (ör. kullanım takvimi) |

- "Gün ışığı saatleri"nin yılın yarısı (4380 saat) olarak alınması, EN 17037'deki "gün ışığı saatlerinin yarısı" kavramının VoltCAD yorumudur. Ek A metninden **doğrulanmalıdır**. Standardın tablo değerleri dağıtılmaz.
- §6 K-G2 gereği değer kullanıcının EPW'sinden hesaplanır (`evdMedFromEpw`). İl ya da istasyon değeri `resolveEvdMed({manual})` ile elle girilebilir. Bu durumda kaynak `'manual'` olarak işaretlenir ve değerin dayanağı kullanıcının sorumluluğundadır. `resolveEvdMed`'de `source` Ev,d,med kaynağıdır (`'epw'` ya da `'manual'`; `'manual'` değer ister, `'epw'` elle girilen değeri yok sayar). EPW metninden kurulan saatlik serinin kaynağı ayrı bir seçenektir: `seriesSource` (`'auto'`, `'file'`, `'model'`). `evdMedFromEpw` ve `daylightSeries`'te ise `source` saatlik serinin kaynağıdır.
- Eksik (NaN) saatler atlanır. Sonuçta kaç saatin dosyadan, kaçının modelden geldiği de döner (`fileHours`, `modelHours`).

## Kullanım takvimi (`schedule.js`)
Saat, iklim verisinin yerel standart saatine göre değerlendirilir. Aralık ortası [start, end) içindeyse saat kullanımdadır. Örnek: 08–18, etiketleri 09…18 olan on saatlik aralıktır.

| Tür | Tanım |
|---|---|
| `lm83` (varsayılan) | 08:00–18:00, haftanın her günü, yılda 3650 saat. IES LM-83 yıllık metriklerinin çözümleme dönemi. LM-83-23 sürümünde aynen korunduğu **doğrulanmalı**. LM-83-12 §2.1 dönemi "yerel saat" (local clock time) diye tanımlar; VoltCAD bilerek yerel standart saati kullanır (yaz saati yok). DST uygulanan bölgelerde sonuçlar duvar saatiyle çalışan araçlardan ayrılabilir; bu yorum **doğrulanmalı** (Türkiye'de 2016'dan beri fark yok) |
| `office` | 08:00–18:00, pazartesi–cuma. VoltCAD örneğidir, bir standarttan alınmamıştır |
| `sun-up` | Güneş ufkun üstündeyken |
| `always` | Bütün saatler |
| `custom` | `start`, `end` (0–24), `days` (1 = pazartesi … 7 = pazar), `holidays` ('AA-GG') |

## Hatalar ve worker
Doğrulama hataları dl-sky'nin `skyError` işleviyle üretilir. Her hata kararlı bir kod taşır (ör. `eff/table-row`, `epw/source`, `epw/basis`, `epw/manual`, `sched/range`), ayrıca çevrilmemiş anahtar (`i18nKey`) ve parametreler (`i18nParams`) bulunur. `scheduleLabel` ve EPW uyarıları ana iş parçacığında çevrilir.

## Kabul sınamaları (`tests/daylight-climate.test.js`)
Sınamalarda kullanılan EPW dosyaları kurgusaldır, gerçek istasyon verisi değildir.

- **Yıllık toplam ±%5:** Aydınlık alanları dolu sentetik EPW'de dosya değerleri, saat içindeki dört alt adımın ortalamasıdır. Model ise saat ortasındaki tek noktadan hesaplar. Yıllık küresel ve yaygın toplamlar ±%5 içinde olmalıdır. Ölçülen sapma %0,05'in altındadır. Aydınlık alanı olmayan aynı dosyada modelin toplamı da aynı sınırdadır.
- **Gece saatleri 0:** Dosyaya gece saatine değer yazılsa bile üç kipte de gece değerleri 0'dır.
- **Yarım saat kaydırma:** Seri zamanı etiket − 30 dk'dır. Güneş yüksekliği aralık ortasındaki konumla eşleşir, etiket anıyla eşleşmez.
- **DST'de kayma yok:** Bütün günlerde, yaz saati geçiş günleri dahil (26 Mart ve 29 Ekim 2023), tam 10 kullanım saati vardır ve ilk etiket 9'dur. Ardışık saatler arası tam 1 saattir. Güneş öğlesi geçiş öncesi ve sonrası aynı etikettedir.
- **Ev,d,med kullanıcının EPW'sinden:** Sabit ve mevsimlik yaygın aydınlıkla bilinen medyanlar elde edilir. Yılın yarısı kipinde tam 4380 saat seçilir ve bağımsız hesapla aynı sonuç çıkar. Elle girilen değer ve hata durumları da sınanır.
- Perez etkinliği: elle hesaplanmış başvuru değerleri (kapalı gök effD = 115,38 lm/W; açık gök effG/effB/effD/Lvz) ve tablo hücreleri sabitlenir; DHI = 0 ile DHI = 10⁻³ aynı etkinliği verir. Gece 0, bütün ε kutularında sonlu ve negatif olmayan değerler, tipik etkinlikler fiziksel aralıkta. Kapalı gökte Lz/Evd, CIE kapalı gökteki 9/(7π) oranının %20'si içindedir.
- Takvim: LM-83 3650 saat, 2023 ofis 2600 saat, tatiller, özel aralık ve hatalar.
- Bütün yeni Türkçe metinlerin İngilizce karşılığı `src/locales/en/w4b-dl-climate.json` dosyasındadır.

## Sınırlar
- Perez 1990 katsayıları ve model uçları **doğrulanmalı**dır.
- Saatten kısa adımlı (alt saatlik) EPW'de seri adım uzunluğuyla çalışır. LM-83 takviminde saat sayısı adıma göre ölçeklenir. Bu kullanım ayrıca sınanmadı.
- Sabah ve akşam alacakaranlığında, aralık ortasında güneş ufkun altında kalan saatlerin küçük aydınlığı 0 sayılır.
