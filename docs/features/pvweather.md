# İklim verisi, ayrıştırma, transpozisyon, ufuk ve IAM (Dalga 3, pvweather)

**Ne yapar:** Kullanıcının indirdiği iklim dosyasını (EPW, PVGIS TMY CSV/JSON ya da genel CSV) okur, eksik ışınım bileşenlerini **Erbs** ayrıştırmasıyla tamamlar, **izotropik / Hay-Davies / Perez 1990** modelleriyle eğik düzlem (POA) ışınımını hesaplar, **ufuk profiliyle** (PVGIS ufuk dosyası ya da elle) direkt bileşeni maskeler ve **geliş açısı değiştiricisini** (IAM: ASHRAE, Martin-Ruiz, fizik tabanlı) uygular. Yıllık verim motoru (pvyield) ve gün ışığı simülasyonu bu çekirdeği kullanır; bu birimin arayüzü yalnız bir **veri yükleme penceresidir**.

> Ön fizibilite aracıdır. Algoritmalar pvlib-python (BSD-3-Clause) referans uygulamasından atıfla taşınmış ve pvlib test vektörleriyle karşılaştırılmıştır; "bankaya sunulabilir" bir verim raporu yerine geçmez. **İklim verisi programla dağıtılmaz ve VoltCAD ağa bağlanmaz**: PVGIS / EPW dosyasını kullanıcı indirir ve içe aktarır. PVGIS verisi için atıf: "PVGIS © European Union".

## Komutlar
| Komut | Diğer adlar | İş |
|---|---|---|
| `IKLIMVERISI` | `İKLİMVERİSİ`, `HAVAVERISI`, `PVWEATHER` | İklim dosyası yükle; özet (yıllık/aylık GHI, DNI, DHI, sıcaklık, rüzgâr, uyarılar); ufuk profili; eğik düzlem (POA) denetimi |
| `UFUKPROFILI` | `UFUK`, `PVHORIZON` | Aynı pencere (ufuk bölümü) |

- Menü: `Elektrik → Güneş enerjisi (GES)` ve `Dosya → İçe aktar` altında "İklim verisi ve ufuk profili (EPW, PVGIS TMY, CSV)…". `.epw` dosyası sürükle-bırak / Aç ile de içe aktarılır.
- Genel CSV için pencerede **enlem, boylam, saat dilimi, yıl** (zaman sütunu yoksa) ve **zaman etiketi** (aralık başı / ortası / sonu / anlık) seçilir. EPW ve PVGIS dosyaları konumu kendisi taşır.
- Ufuk: **Ufuk dosyası…** (PVGIS çıktısı ya da CSV), **Elle profil** (`10` ya da `0:5, 90:12, 180:3, 270:8`), **Ufku kaldır**.
- POA denetimi: eğim, yüzey azimutu (güney = 180°), albedo, gök modeli, IAM modeli, "ufuk yaygını da azaltsın" seçenekleriyle yıllık POA, direkt/yaygın, IAM kaybı ve ufuk kaybı (kWh/m²) anında gösterilir.

## Dosyalar
| Dosya | İçerik |
|---|---|
| `src/pv/weather.js` | `parseEpw`, `parsePvgisTmyCsv`, `parsePvgisTmyJson`, `parseWeatherCsv`, `parseWeather` (biçimi tanır), `detectWeatherFormat`, `parseTimeStamp`, `weatherSummary`, `packWeather` / `unpackWeather` |
| `src/pv/decomp.js` | `extraRadiation` (Spencer), `clearnessIndex`, `erbsDiffuseFraction`, `erbs`, `erbsSeries`, `closure`, `dayOfYearUtc` |
| `src/pv/transpose.js` | `aoiProjection`, `aoi`, `airmassRelative`, `isotropic`, `haydavies`, `perez` (+ `PEREZ_COEFFS`, `perezBin`), `groundDiffuse`, `SURFACE_ALBEDO`, `poaComponents`, `totalIrradiance`, `makeIam`, `solarPositions`, `completeComponents`, `poaSeries` |
| `src/pv/horizon.js` | `parseHorizon`, `manualHorizon`, `flatHorizon`, `normalizeHorizon`, `horizonElevation`, `beamVisible`, `horizonMask`, `skyViewFactor`, `packHorizon` / `unpackHorizon` |
| `src/pv/iam.js` | `iamAshrae`, `iamMartinRuiz`, `iamPhysical`, `iamFunction`, `iamMartinRuizDiffuse`, `iamDiffuseIntegrated` |
| `src/ext/pvweather.js` | Pencere, komutlar, `.epw` içe aktarıcı, `registerWeatherSource` kaydı |
| `tests/pvweather.test.js` | pvlib vektörleri, okuyucular, ufuk kabulü, uçtan uca seri |

Güneş konumu `src/pv/sun.js` (Meeus / PSA, Dalga 2e-8) ile hesaplanır; yeni bir güneş algoritması yazılmadı.

## Veriler

Yüklenen iklim verisi saatlik ya da daha sık adımlı ışınım (küresel, direkt, yaygın), hava sıcaklığı, rüzgâr, nem, basınç ve varsa zemin
yansıtmasıdır. Eksik değerler eksik kalır ve sayısı uyarı olarak yazılır.
- Aynı dosya yeniden yüklenirse yeni kayıt eklenmez, veri yenilenir ve girdiğiniz ufuk korunur.
- Serilerin toplamı tarayıcı deposuna sığmayacak kadar büyürse uyarı gösterilir; seçicide her verinin boyutu yazar.
- Veri `.vcad` dosyasındadır, DXF'e yazılmaz.

<!-- geliştirici -->
**İklim nesnesi** (`parseWeather`):

| Alan | İçerik |
|---|---|
| `source` | `epw` · `pvgis-tmy` · `csv` |
| `meta` | `name, lat, lon, elev, tz` (UTC'ye göre saat), `format`, `file`, `coercedYear`, `years`, `attribution` (PVGIS), `monthYears` (PVGIS ay→yıl), `columns` (CSV eşlemesi) |
| `n`, `stepMin` | kayıt sayısı, adım [dk] |
| `stamp` | dosyadaki zaman etiketinin anlamı (`end` EPW, `instant` PVGIS, CSV'de seçilen) |
| `t` | `Float64Array`, **güneş konumunun hesaplandığı an** (UTC ms): EPW/CSV aralık değerlerinde aralık ortası, PVGIS'te verilen an |
| `ghi, dni, dhi` | W/m² (aralık ortalaması = Wh/m² / saat), eksik = `NaN` |
| `tAir, ws, rh, pressure, albedo` | °C, m/s, %, hPa, oran |
| `warnings`, `missing` | okuma uyarıları, eksik ışınım sayıları |

**Kalıcılık:** `extData('pvweather') = {v:1, sets:[{id, name, data, horizon, added}], cur, seq, plane}` → `.vcad`. 8760 saatlik bir yıl yaklaşık 150–250 kB, 10 dakikalık bir yıl ≈ 1,3 MB tutar. Aynı dosya (kaynak, ad, kayıt sayısı, adım, ilk an) yeniden yüklenirse yeni kayıt eklenmez, mevcut kaydın verisi yenilenir (ufuk korunur). Tarayıcı deposu sınırlı olduğundan iklim serilerinin toplamı 2 milyon karakteri aşınca yüklemede ve pencerede uyarı gösterilir; seçicide her verinin boyutu yazar. `horizon` = `{az[], el[], source, name}`; `plane` = pencere POA ayarları. DXF'e bir şey yazılmaz (çizim nesnesi üretmez).

**ext-api:** `registerWeatherSource((ctx) => W | null)` ve `getWeather(ctx?)` — `W = {id, name, weather, horizon, site:{lat, lon, tz, elev}, plane}`; `ctx.id` ile belirli kayıt, yoksa etkin kayıt. pvyield seriyi buradan alır.
<!-- /geliştirici -->

## Okuyucular
### EPW (EnergyPlus Weather, veri sözlüğü)
- `LOCATION,şehir,bölge,ülke,kaynak,WMO,enlem,boylam,saat dilimi,rakım` başlığından konum; veri `DATA PERIODS` satırından sonra.
- Alanlar: 6 kuru termometre, 8 bağıl nem, 9 basınç (Pa → hPa), 13 GHI, 14 DNI, 15 DHI, 21 rüzgâr hızı, 32 albedo. Eksik kodları: ışınım 9999, sıcaklık 99,9, basınç 999999, rüzgâr/nem/albedo 999.
- Saat `h` (1…24) yerel **standart** saatte `(h−1, h]` aralığının sonudur; güneş konumu aralık ortasında (`h − 0,5`) hesaplanır. Saat altı EPW'de (dakika alanı) adım ilk iki satırdan bulunur.
- TMY'de aylar farklı yıllardan gelir; varsayılan olarak tüm satırlar ortak bir yıla taşınır (Şubat 29 varsa 2024, yoksa 2023). `coerceYear:false` dosyadaki yılları korur.

### PVGIS TMY (CSV ve JSON)
- Başlıktan `Latitude / Longitude / Elevation`, varsa `Irradiance Time Offset`, `month,year` tablosu; veri `time(UTC),T2m,RH,G(h),Gb(n),Gd(h),IR(h),WS10m,WD10m,SP`.
- Zaman `YYYYMMDD:HHMM` **UTC**; ışınım anlık değerdir (`stamp = instant`). Damgaların tümü tam saatse `Irradiance Time Offset` (saat; JSON'da `irradiance_time_offset`) damgaya eklenir ve güneş konumu bu anda hesaplanır; damga dakika taşıyorsa yeniden eklenmez. Kayma yalnız güneş konumunu etkiler; yük profili satır damgasının saatiyle eşlenir. Kaymanın işareti (damga + kayma) PVGIS belgesinden doğrulanmalıdır. Varsayılan olarak yıl 2023'e taşınır.
- Eğik düzlem saatlik seri dosyası (`G(i)`) yatay bileşen içermediği için reddedilir (açıklayıcı hata).

### Genel CSV
- Ayraç (`,` `;` sekme) ve ondalık virgül kendiliğinden bulunur. Sütunlar eş anlamlılardan tanınır (`CSV_ALIASES`): `time/timestamp/zaman/tarih saat`, `ghi/G(h)/küresel`, `dni/Gb(n)`, `dhi/Gd(h)/yaygın`, `temp_air/T2m/sıcaklık`, `wind_speed/WS10m/rüzgâr`, `rh/nem`, `pressure/SP/basınç`, `albedo`; birim ekleri (`(W/m2)`, `[°C]`) yok sayılır. `map:{ghi:'Sütun'}` ile elle eşleme.
- Zaman biçimleri: ISO 8601 (`Z` / `+03:00` destekli), `GG.AA.YYYY SS:DD`, `G/A/YYYY` ya da `A/G/YYYY` (AM/PM olabilir), `GG-AA-YYYY`, `YYYYMMDD:HHMM`, Unix saniyesi. Dilimsiz zaman `tz` yerel saatidir. Zaman sütunu yoksa seçilen yılın 1 Ocak 00:00'ından, seçilen adımla ardışık.
- Eğik çizgili tarihte sıra **dosya düzeyinde** belirlenir (`slashDayFirst`): ilk alanda 12'den büyük değer varsa gün önce, ikincide varsa ay önce; hiçbiri yoksa daha sık değişen alan gündür, o da belirsizse ay önce alınır ve uyarı verilir. Geçersiz tarih (31.02) sonraki aya kaymaz, okunamadı sayılır.
- Ayrı tarih + saat sütunları: `Tarih;Saat` / `Date;Hour` düzeninde saat sütunu tamsayı (`10`), ondalık (`10,5`) ya da `SS:DD[:ss]` (`10:00`) olabilir (`parseClock`); `Date` + `Time` sütunlarında `Time` yalnız saat taşıyorsa tarihle birleştirilir. Okunamayan saat değeri hata verir (sessizce atlanmaz).
- Zaman damgaları kesin artan olmalıdır: yinelenen ya da geri giden damga uyarı üretir; satırların yarısı ya da fazlası böyleyse (ör. saat sütunu okunamadığı için tüm satırlar aynı ana düşüyorsa) dosya reddedilir.
- Negatif ışınım 0 yapılır (uyarı); 1500 W/m² üstü değerler birim uyarısı verir; basınç ortalaması 20000'den büyükse Pa sayılıp hPa'ya, albedo 1,5'ten büyükse yüzde sayılıp orana çevrilir.

## Model ve formüller
Açılar derece; yüzey azimutu kuzeyden saat yönünde (güney 180°); β eğim, θz zenit, θ geliş açısı (AOI).

**Geliş açısı:** cos θ = cos β·cos θz + sin β·sin θz·cos(γs − γ).

**Atmosfer dışı ışınım** (Spencer 1971): B = 2π(n − 1)/365; I0 = 1366,1·[1,00011 + 0,034221 cos B + 0,00128 sin B + 0,000719 cos 2B + 0,000077 sin 2B].

**Hava kütlesi** (Kasten & Young 1989, görünür zenit): AM = 1 / [cos θz + 0,50572·(96,07995 − θz)^−1,6364]; θz > 90° → tanımsız.

**Erbs ayrıştırması** (Erbs, Klein, Duffie 1982, denklem 1): kt = GHI / (I0·max(cos θz, 0,065)), [0, 2] aralığına kırpılır;
- kt ≤ 0,22: Kd = 1 − 0,09·kt
- 0,22 < kt ≤ 0,80: Kd = 0,9511 − 0,1604·kt + 4,388·kt² − 16,638·kt³ + 12,336·kt⁴
- kt > 0,80: Kd = 0,165

DHI = Kd·GHI; DNI = (GHI − DHI)/cos θz. θz > 87°, GHI < 0 ya da DNI < 0 ise DNI = 0, DHI = GHI (pvlib kuralı). Tek bileşen eksikse kapanış denklemi GHI = DNI·cos θz + DHI kullanılır (`closure`).

**Gök yaygını:**
- İzotropik (Liu & Jordan 1963): Id = DHI·(1 + cos β)/2.
- Hay-Davies (1980): Ai = DNI/I0; Rb = max(cos θ, 0)/max(cos θz, 0,01745); Id = DHI·[(1 − Ai)(1 + cos β)/2 + Ai·Rb].
- Perez 1990 (Perez ve ark., Solar Energy 44(5), denklem 9–10, tablo 6 "all sites composite", yayımlanan 3 ondalıklı katsayılar — pvlib `allsitescomposite1990` ile aynı): ε = [(DHI + DNI)/DHI + κθz³]/(1 + κθz³), κ = 1,041 (θz radyan); Δ = DHI·AM/I0; ε kutusu (tablo 1; 1,065 / 1,23 / 1,5 / 1,95 / 2,8 / 4,5 / 6,2 sınırları, alt sınır kutuya dahil: [1,065, 1,23) …) F1 = max(f11 + f12Δ + f13θz, 0), F2 = f21 + f22Δ + f23θz; a = max(cos θ, 0), b = max(cos θz, cos 85°); Id = DHI·[(1 − F1)(1 + cos β)/2 + F1·a/b + F2·sin β] (≥ 0). Bileşenler: izotropik, çevre-güneş (F1·a/b), ufuk bandı (F2·sin β).

**Zemin yansıması:** Ig = GHI·ρ·(1 − cos β)/2. `SURFACE_ALBEDO` tipik yüzey değerleri (çim 0,20, kum 0,40, kar 0,65 …); EPW/CSV'de geçerli albedo sütunu varsa adım başına o kullanılır (`useWeatherAlbedo`).

**POA:** Ib = DNI·max(cos θ, 0); POA = Ib + Id + Ig.

**Ufuk maskesi:** Güneş yüksekliği αs, güneş azimutundaki ufuk yüksekliğinden (dairesel doğrusal ara değer) küçük ya da eşitse **direkt bileşen ve çevre-güneş bileşeni 0** (PVGIS uzak gölge yaklaşımı; PVsyst'te de çevre-güneş direkt gibi gölgelenir). İsteğe bağlı olarak izotropik yaygın bileşen yatay gök görüş faktörüyle azaltılır: SVF = (1/2π)·∫ cos² h(φ) dφ (uzak ufuk, izotropik gök). `poaSeries` ufuksuz durumla farkı `sums.horizonLoss` olarak verir.

**IAM:**
- ASHRAE (Souka & Safwat 1966; ASHRAE 93-77): IAM = 1 − b0·(1/cos θ − 1), b0 = 0,05; < 0 → 0; |θ| ≥ 90° → 0.
- Martin-Ruiz (2001, denklem 3): IAM = [1 − exp(−cos θ/ar)]/[1 − exp(−1/ar)], ar = 0,16. Yaygın (denklem 4–5): t_gök = sin β + (π − β − sin β)/(1 + cos β), t_zemin = sin β + (β − sin β)/(1 − cos β); IAM_d = 1 − exp[−(c1·t + c2·t²)/ar], c1 = 4/(3π), c2 = 0,5·ar − 0,154.
- Fizik tabanlı (De Soto ve ark. 2006): Fresnel s/p geçirgenliği ortalaması × exp(−K·L/cos θr), sin θr = sin θ/n; n = 1,526, K = 4 1/m, L = 2 mm; θ = 0'a normalize.
- ASHRAE ve fizik modeli için gök/zemin yaygın IAM'i sayısal yarıküre integraliyle (Marion 2017): IAM_d = ∫IAM(θ)cos θ dΩ / ∫cos θ dΩ.
- Etkin ışınım: E_eff = (Ib + I_çevre-güneş)·IAM(θ) + (Id − I_çevre-güneş)·IAM_gök + Ig·IAM_zemin.

## Doğrulama (tests/pvweather.test.js)
<!-- geliştirici -->pvlib-python `tests/test_irradiance.py` / `tests/test_iam.py` fikstürleri (Tucson AZ, 24.06.2014, β = 40°, γ = 180°):<!-- /geliştirici -->
- İzotropik ve Hay-Davies: 1e-3 W/m² içinde aynı; Kasten-Young AM ve Spencer I0 tam aynı.
- Perez gök yaygını ve bileşenleri, `poa_components` POA global/direkt/yaygın: **±%0,5**; Perez bileşenleri ayrıca pvlib `test_perez_components` değerleriyle **±1e-6 W/m²** sınanır (tests/pvweather-fix.test.js).
- Erbs (`test_erbs`): DNI/DHI 1e-4 içinde.
- Fizik tabanlı IAM: 22,5° / 45° / 67,5° değerleri 1e-7 içinde.
- `sun.js` zenit ±0,02°, azimut ±0,05° (pvlib ephem fikstürü).
- **Kabul:** 10° sabit ufukta güneş 0–10° arasındayken POA direkt = 0 ve çevre-güneş = 0; 10° üstünde > 0.
- Okuyucular kurgusal (uydurma) EPW / PVGIS / CSV örnekleriyle sınanır; gerçek istasyon verisi depoda yoktur.

## Varsayımlar ve sınırlar
- Perez katsayıları yalnız "all sites composite 1990" kümesidir; başka küme `coeffs:{F1, F2}` ile verilebilir. Hava kütlesi tanımsızken (θz ≥ 90°, ör. EPW saat ortasında güneş batmış ama saatlik toplamda yaygın ışınım var) pvlib Perez 0 verir; VoltCAD **izotropik değere düşer** .
- Ayrıştırma yalnız Erbs'tür (DIRINT/DISC yok). Saatlik veride gün doğumu/batımı saatlerinde güneş konumu aralık ortasında alındığından küçük kayma olabilir.
- Ufuk uzak engel kabulüdür (sonsuz uzak); yakın gölge (sıra gölgesi <!-- geliştirici -->`rowshade.js`, <!-- /geliştirici -->3B yakın gölge) bu birimde değildir. Gök görüş faktörü yatay düzlem için hesaplanır ve eğik düzlemin izotropik yaygınına çarpan olarak uygulanır (yaklaşım).
- Zemin yansıması sonsuz düz zemin; sıralar arası zemin görüş faktörü yoktur.
- Spektral, kirlenme, kar ve sıcaklık etkileri bu birimin dışındadır (pvyield).
- Saat dilimi EPW'de dosyadan, PVGIS'te UTC; yaz saati uygulanmaz (standart saat).
