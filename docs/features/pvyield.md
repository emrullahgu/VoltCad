# GES yıllık verim motoru, kayıp zinciri ve öz tüketim (Dalga 3, pvyield)

**Ne yapar:** İklim verisinin (IKLIMVERISI / pvweather) her zaman adımında eğik düzlem ışınımını, sıra gölgesini, geliş açısı ve kirlenme kayıplarını, hücre sıcaklığını, FV modülünün DC gücünü (PVWatts ya da tek diyot De Soto), MPPT gerilim penceresini, evirici verim eğrisini (OND / katalog) ve AC tarafı kayıplarını (kablo, trafo, kullanılamazlık) hesaplar. Yıllık ve aylık enerji, **performans oranı (PR)**, **kayıp şelalesi** ve isteğe bağlı saatlik yük profiliyle **öz tüketim / öz yeterlilik** verir; PDF rapor, XLSX ve saatlik CSV üretir.

> Ön fizibilite benzetimidir. Algoritmalar pvlib-python (BSD-3-Clause, © pvlib python Developers) referans uygulamasıyla aynı tanımları izler ve pvlib test girdileriyle sınanır; bankaya sunulabilir bir enerji raporunun (P50/P90 belirsizlik analizi, ölçüm verisiyle kalibrasyon) yerine geçmez. Üretici kütüphaneleri, verim eğrileri ya da ticari yazılım biçimleri programla dağıtılmaz: modül / evirici verisi kullanıcının kataloğundan, PAN / OND dosyasından gelir. Örnek yük profilleri **kurgusaldır**.

## Komutlar
| Komut | Diğer adlar | İş |
|---|---|---|
| `GESVERIM` | `GESVERİM`, `FVVERIM`, `PVYIELD`, `YILLIKVERIM` | Verim penceresi: sistem, iklim verisi, düzlem, modeller, kayıplar, öz tüketim; **Hesapla**; PDF / XLSX / saatlik CSV |
| `OZTUKETIM` | `ÖZTÜKETİM`, `PVSELF` | Aynı pencere (öz tüketim bölümü) |

- Menü: **Elektrik → Güneş enerjisi (GES) → GES yıllık verim ve öz tüketim…**. Elektrik hesap raporuna son hesabın kısa özeti eklenir.
- **Sistem:** `STRING` tasarımı (modül + evirici kaydı, MPPT başına seri modül / paralel string, evirici sayısı) ya da **basit tanım** (kWp, kW, γ, evirici anma verimi — PVWatts zinciri).
- **İklim verisi:** IKLIMVERISI'nde yüklenen veriler (etkin veri ya da seçilen kayıt); ufuk profili aynı kayıttan alınır.
- **Düzlem:** iklim penceresinin POA ayarı, GES yerleşimi (`GESYERLES` kaydının eğim / azimutu) ya da elle (eğim, azimut, albedo, gök modeli, IAM). Hiç ayarlanmamış verimde, projede arazili yerleşim varsa pencere düzlemi yerleşimden alarak ve sıra gölgesi açık başlar; seçtiğiniz ayar değişmez.
- **Eğimli arazi:** yerleşim bir arazi yüzeyindeyse gölge ve yönelim masa masa hesaplanır; sonuçta yakın arazi, masalar, gök yaygını ve yönelim farkı ayrı yazılır, düz zeminle karşılaştırılır. Büyük sahada ilerleme görünür, hesap durdurulabilir. Elle girilen sıra adımı arazili yerleşimde kullanılamaz. Ayrıntı ve sınırlar: [eğimli arazide GES](pvterrain.md).
- **Modeller:** hücre sıcaklığı (Faiman, PVsyst Uc/Uv, SAPM, NOCT), DC (PVWatts / De Soto), evirici (verim eğrisi / PVWatts / sabit verim). **PAN tek diyot değerleri…** PAN dosyasından `RSerie`, `RShunt`, `Gamma`, `NCelS` okur (De Soto için). **OND eşik / gece tüketimi…** OND'den başlama eşiği ve gece tüketimini alır.
- **Eksik iklim verisi:** ışınımı ya da hava sıcaklığı olmayan gündüz adımları sayılır; sonuç, PDF, XLSX ve hesap raporu **EKSİK VERİ** yazar, yıllık değer geçicidir. Hava sıcaklığı yoksa **Sabit hava sıcaklığı** girilebilir (raporda varsayım olarak yazılır). Rüzgâr hızı yoksa 1 m/s alınır ve not düşülür.
- **Kayıplar:** kirlenme (sabit ya da 12 aylık), modül kalitesi, LID, yaşlanma (%/yıl ve benzetim yılı), uyumsuzluk, diğer DC, DC kablo ve AC kablo (STRING tasarımında **GESDC** kablo hesabından otomatik), sıra gölgesi (GES yerleşiminden ya da elle; doğrusal / baypas blokları), trafo (Sn, P0, Pk, cos φ, sürekli / yalnız üretimde enerjili), kullanılamazlık. **PVWatts kayıp varsayımları** düğmesi PVWatts v5 kalemlerini doldurur.
- **Öz tüketim:** yük profili CSV'si ya da kurgusal örnek profil (konut / ticari / sanayi / sabit, yıllık kWh ile ölçeklenir) ve isteğe bağlı ihracat sınırı (kW).

## Dosyalar
| Dosya | İçerik |
|---|---|
| `src/pv/yield.js` | `runYield` (saatlik benzetim), `normalizeSystem`, `rowDiffuseLoss`, `STAGES` (şelale kalemleri), `PVWATTS_LOSSES`, `combinedLossPct`, `waterfallGroups`, `YIELD_DEFAULTS` |
| `src/pv/celltemp.js` | `faiman`, `pvsystCell`, `sapmCell`, `noctCell`, `cellTempFn`, `cellTempSeries`, `PVSYST_PRESETS`, `SAPM_PRESETS` |
| `src/pv/dcmodel.js` | `pvwattsDc`, `lambertW` / `lambertWexp`, `iFromV`, `vFromI`, `singleDiode`, `calcparamsDesoto`, `fitDesoto`, `desotoFromDiode`, `panDiodeHints`, `levmar`, `makeDcModel` |
| `src/pv/inverter.js` | `pvwattsAc`, `curveAc`, `makeInverterModel`, `euroEta`, `ondExtras` |
| `src/pv/selfuse.js` | `parseLoadCsv`, `toHourly`, `alignLoad`, `selfConsumption`, `profileFromShape`, `SAMPLE_PROFILES`, `packLoad` / `unpackLoad` |
| `src/pv/yieldreport.js` | `yieldReportModel`, `yieldReportPdf` (aylık çubuk ve şelale grafikleri, yer imleri), `yieldXlsxSheets`, `hourlyRows`, `hourlyCsv` |
| `src/ext/pvyield.js` | Pencere, komutlar, kalıcılık, `buildInputs`, `runProjectYield`, rapor bölümü, ext-api sağlayıcısı |
| `tests/pvyield.test.js`, `tests/pvyield-ext.test.js` | pvlib tek nokta değerleri, PVWatts başvuru zinciri, şelale korunumu, öz tüketim, rapor, eklenti |

## Benzetim zinciri ve formüller
Güçler W, enerjiler kWh; Δt adım süresi [h]. Her adımda aşağıdaki aşamalar sırayla uygulanır; **her kayıp kalemi iki ardışık aşamanın enerji farkıdır**.

1. **Işınım:** güneş konumu (`sun.js`), eksik bileşen (Erbs), POA (izotropik / Hay-Davies / Perez 1990; ayrıntı `pvweather.md`). Ufuk varsa ufuksuz POA ayrıca hesaplanır; fark "Ufuk" kalemidir. Başlangıç enerjisi E₀ = Σ G_POA,ufuksuz·P_STC/1000·Δt.
2. **Sıra gölgesi (ışınım)** — <!-- geliştirici -->`rowshade.js` <!-- /geliştirici -->geometrisi (sonsuz uzun sıralar, düz zemin): gölgeli oran f_s = clamp(1 − d·sin αp / (L·sin(αp + β)), 0, 1), profil açısı tan αp = tan αs / cos(γs − γ). N sıralı dizide ilk sıra gölgelenmez: f_s·(N − 1)/N. Direkt ve çevre-güneş bileşeni (1 − f_s) ile çarpılır. Gök yaygınının engellenen payı 2B görüş faktöründen (Hottel çapraz ip yöntemi, burada yeniden türetildi):
   ψ(s) = atan2((L − s)·sin β, d − (L − s)·cos β), engellenen pay(s) = (cos β − cos(ψ + β)) / (1 + cos β), masa derinliği boyunca ortalama (40 nokta). Zemin yansımasının sıra arası engellenmesi yoktur.
3. **IAM:** direkt + çevre-güneş IAM(θ), kalan gök yaygını IAM_gök, zemin IAM_zemin (ASHRAE / Martin-Ruiz / fizik; `pvweather.md`).
4. **Kirlenme:** G_eff = G_IAM·(1 − k_kir(ay)).
5. **Hücre sıcaklığı** (giriş: gölge sonrası, IAM öncesi POA; ws iklim dosyasının rüzgârı, genellikle 10 m):
   - Faiman (2008; IEC 61853-2:2016'daki modül sıcaklığı modelinin biçimi — madde no. lisanslı metinden doğrulanmalı): T_c = T_a + E / (U₀ + U₁·ws); U₀ = 25 W/(m²K), U₁ = 6,84 W·s/(m³K).
   - PVsyst ısıl dengesi: T_c = T_a + α·E·(1 − η_m) / (U_c + U_v·ws); α = 0,9, η_m = 0,1; U_c = 29 (serbest), 20 (yarı tümleşik), 15 (tümleşik) W/(m²K).
   - SAPM (King ve ark. 2004, SAND2004-3535, denklem 11–12): T_m = E·exp(a + b·ws) + T_a; T_c = T_m + E/1000·ΔT (açık sehpa cam/polimer a = −3,56, b = −0,075, ΔT = 3).
   - NOCT basit: T_c = T_a + (NOCT − 20)/800·E.
6. **DC model** (modül başına, N_mod ile çarpılır):
   - PVWatts (Dobos 2014, NREL/TP-6A20-62641): P = (G_eff/1000)·P₀·[1 + γ·(T_c − 25)].
   - De Soto tek diyot (De Soto, Klein, Beckman 2006): I = I_L − I₀·[exp((V + I·R_s)/a) − 1] − (V + I·R_s)/R_sh; çeviri bağıntıları I_L = S/S_ref·[I_L,ref + α_Isc·(T_c − T_ref)], a = a_ref·T_c/T_ref, R_sh = R_sh,ref·S_ref/S, I₀ = I₀,ref·(T_c/T_ref)³·exp[E_g,ref/(k·T_ref) − E_g/(k·T_c)], E_g = 1,121·[1 − 0,0002677·(T_c − T_ref)] eV. Çözüm Lambert W açık biçimiyle (Jain & Kapoor 2004), MPP altın oran aramasıyla. Parametreler veri sayfasından beş denklemle (Isc, Voc, MPP, dP/dV = 0, Voc sıcaklık katsayısı; Levenberg-Marquardt) ya da PAN değerlerinden (R_s, R_sh, γ, N_s; I₀ ve I_L kısa devre / açık devre denklemlerinden kapalı biçimde) bulunur. STC model gücü etiket gücüne ölçeklenir (×k_q, not düşülür).
   - **Işınım düzeyi** kalemi = P₀·G_eff/1000 − P(G_eff, 25 °C); **Sıcaklık** kalemi = P(G_eff, 25 °C) − P(G_eff, T_c). PVWatts'ta ışınım düzeyi kaybı 0'dır.
7. **Sıra gölgesi (elektriksel)**, yalnız "baypas blokları" seçiliyse: eğim yönünde n_b baypas bloğu olan sırada gölgelenen her blok direkt bileşenini tümüyle kaybeder: adım(f) = ⌈f·n_b⌉/n_b; ek kayıp (gölgesiz güce göre) = (N − 1)/N·(adım(f) − f)·b₀, b₀ etkin ışınımın direkt payı (yaklaşık model).
8. **Modül kalitesi, LID, yaşlanma, uyumsuzluk, diğer DC:** çarpanlar (1 − k). Yaşlanma: (1 − d)^(yıl − 1).
9. **DC kablo (omik):** kayıp oranı akımın karesiyle orantılı, gerilim sabit kabulüyle k_DC(P) = k_DC,STC·P/P_STC. k_DC,STC, STRING tasarımında GESDC'nin STC işletme akımıyla bulduğu toplam kablo kaybı yüzdesidir; aksi hâlde elle.
10. **MPPT gerilim penceresi:** MPP gerilimi V_mp·N_s (grup başına) pencere dışındaysa evirici sınır gerilimde çalışır; De Soto'da güç P(V) ile yeniden hesaplanır; PVWatts'ta gerilime bağlı kayıp hesaplanmaz, yalnız saat sayılır (uyarı).
11. **Evirici** (özdeş eviriciler, evirici başına): başlama eşiği (P < P_eşik → 0), en büyük DC güç (P_dc,max üstü kayıp), verim:
    - Verim eğrisi: OND / katalog verim noktaları arasında doğrusal; gerilime göre birden çok eğri (`effCurves`) varsa V_dc'ye göre doğrusal ara değer; ilk noktanın altında doğrusal kayıp modeli P_kayıp = L₀ + k·P (Schmidt & Sauer kayıp modelinin doğrusal kısmı).
    - PVWatts (Dobos 2014): ζ = P_dc/P_dc0; η = (η_nom/0,9637)·(−0,0162·ζ − 0,0059/ζ + 0,9858); P_ac ∈ [0, η_nom·P_dc0].
    - Sabit verim: Avrupa verimi (yoksa en yüksek verim).
    AC sınırı (P_ac,max) üstü **kırpma**; üretim yokken **gece tüketimi** (negatif enerji).
12. **AC kablo:** k_AC(P) = k_AC,nom·P/P_AC,nom; k_AC,nom GESDC evirici AC kablosu kaybından (3·I²·R / P) ya da elle.
13. **Trafo:** P_kayıp = P₀ + P_k·(S/S_n)², S = |P|/cos φ; "sürekli enerjili" seçilirse boşta kayıp gece de sayılır.
14. **Kullanılamazlık:** pozitif üretim (1 − k) ile çarpılır.

**Performans oranı** (IEC 61724-1:2021'deki tanım; madde no. lisanslı metinden doğrulanmalı): PR = Y_f / Y_r, Y_f = E_şebeke / P₀ [kWh/kWp], Y_r = H_POA / G_STC [h], G_STC = 1 kW/m². H_POA ufuk sonrası (düzlemdeki bir piranometrenin göreceği) ışınımdır; sıra gölgesi ve kirlenme PR'ye kayıp olarak girer. Aylık PR aynı tanımla. Kapasite faktörü = E_şebeke / (P_AC,nom·süre).

**Kayıp şelalesi:** `STAGES` sırasıyla 23 aşama (ışınım: ufuk, sıra gölgesi, IAM, kirlenme; FV dizisi: ışınım düzeyi, sıcaklık, elektriksel gölge, kalite, LID, yaşlanma, uyumsuzluk, diğer DC, DC kablo; evirici: MPPT, eşik, DC sınırı, verim, kırpma, gece tüketimi; AC: AC kablo, trafo, kullanılamazlık). Kalem kaybı = E_{k−1} − E_k, bağıl yüzde bir önceki aşamaya göre. Teleskopik toplam gereği **Σ kayıp = E₀ − E_şebeke** ve **evirici kalemleri toplamı = E_DC − E_AC** tam olarak sağlanır (testle sınanır). Negatif kayıp kazanç demektir (ör. soğukta sıcaklık, artı toleranslı modül kalitesi).

**Ömür boyu üretim:** E_y = E₁,değişken·(1 − d)^(y − 1) + E_sabit (varsayılan 25 yıl); E_sabit yaşlanmadan etkilenmeyen terimlerdir (üretimsiz adımlardaki evirici gece tüketimi ve trafo boşta kaybı, üretimli adımlardaki trafo P0); trafo yük kaybı ve kırpma gibi doğrusal olmayan etkiler her yıl için yeniden hesaplanmaz (yaklaşık).

## Öz tüketim (`selfuse.js`)
Adım başına: E_öz = min(E_üretim, E_tüketim); ihracat = E_üretim − E_öz (ihracat sınırı varsa sınır üstü **kısılır**); ithalat = E_tüketim − E_öz. Gece tüketimi gibi negatif üretim yüke eklenir.
**Öz tüketim oranı** = ΣE_öz / ΣE_üretim; **öz yeterlilik (otarşi)** = ΣE_öz / ΣE_tüketim; aylık döküm ve en yüksek ihracat gücü.

**Yük profili CSV'si:** ayraç (`;`, sekme, `,`) ve ondalık virgül kendiliğinden (tek sütunlu `0,55` biçimi — her satırda tek virgül, iki yanı rakam — ondalık sayılır; sol yan ardışık sıra numarasıysa iki sütun kabul edilir); başlık varsa değer sütunu adından (`kWh`, `kW`, `yük`, `tüketim`, `güç`, `load` …), zaman sütunu `zaman / tarih / time / date`, ayrı saat sütunu `saat / hour`. Biçimler: tek sütun (1 Ocak 00:00'dan adım adım; 8760/8784 saatlik, 17520 yarım saatlik, 35040 çeyrek saatlik), zaman + değer, tarih + saat + değer, **24 değer** (tipik gün, her güne yinelenir), **288 değer** (12 ay × 24 saat). Birim başlıktan (`kWh`, `Wh`, `kW`, `W`) ya da varsayılan kWh/adım (uyarı); güç birimleri adım süresiyle enerjiye çevrilir; saat altı veri saatliğe toplanır; negatif / okunamayan değer 0 (uyarı). Dilimsiz zaman iklim verisinin saat diliminde yorumlanır.
**Hizalama:** yük, üretimin her adımına yerel takvim anahtarıyla (ay, gün, saat) eşlenir; böylece farklı yıllara ait seriler takvim günüyle eşleşir; 29 Şubat yoksa 28 Şubat kullanılır; karşılığı olmayan adımlar 0 (uyarı). Birden çok yılı kapsayan seride aynı takvim saatinin yılları ortalanır ve yıllık tüketim yıllık ortalama olarak raporlanır (uyarı).

Yük CSV'sinde binlik ayraçlı değerler (`1.234,5`, `1,234.5`) okunur; eğik çizgili tarih sırası iklim CSV'siyle aynı kuralla dosya düzeyinde belirlenir (bkz. `pvweather.md`).

## Veriler ve saklama
`extData('pvyield')` → `.vcad` (pano projesi): `{v:1, source:'design'|'simple', designId, simple:{Pdc_kWp, Pac_kW, gammaPmp_pct, etaNom_pct}, weatherId, planeFrom:'weather'|'layout'|'manual', layoutId, plane, temp, dc, diode:{Rs, Rsh, gamma, Ns, src}|null, inv:{model, etaNom, Pthresh_W, nightLoss_W}, losses:{…, dcFromElec, acFromElec, shadingOn, shadingFromLayout, shading, transformerOn, transformer}, self:{load (packLoad: Wh tamsayı + t0/adım), exportLimit_kW, sampleShape, sampleAnnual_kWh}, lastSummary}`. Girdiler ve son özet `.vcad` dosyasında saklanır; saatlik sonuç saklanmaz, her açılışta yeniden hesaplanır. DXF'e bir şey yazılmaz (çizim nesnesi üretmez).

**Güncellik:** Sonuçla birlikte girdilerin izi (`fp`) saklanır. Tasarım, yerleşim, iklim, kayıp ya da yük değişirse pencere ve elektrik raporu sonucu BAYAT yazar, PDF / XLSX / CSV yeniden hesaplanana kadar yazılmaz. Çizimdeki yerleşimin modül sayısı STRING tasarımınınkinden farklıysa uyarı verilir (verim tasarımın sayısıyla hesaplanır).

MESAJLAR kayıtlı özetin girdileri değişmişse BAYAT, özet eski sürümden kalma ve iz taşımıyorsa "güncelliği kontrol edilemedi" yazar (`GESV.BAYAT`). Pencere yeniden açılınca kayıtlı değer, tarihi ve bu durumla birlikte gösterilir. Eksik veriyle bulunan güncel sonuç da MESAJLAR'da eksikleriyle yazılır (`GESV.EKSIK`).

<!-- geliştirici -->**ext-api (`// ---- d3b/pvyield ----`):** `registerPvYieldProvider((ctx) => Y | null)` ve `pvYieldResult(ctx?)` — `Y = {annual, monthly, waterfall, sizes, models, self, at, weather, system}`; `ctx.run = true` yeniden hesap ister.<!-- /geliştirici --> Ekonomi / rapor birimleri yıllık üretimi buradan alır.

## Rapor
PDF (yer imli): kapak künyesi, özet (enerji, Y_f, Y_r, PR, kapasite faktörü, kırpma saatleri, en yüksek hücre sıcaklığı) + aylık çubuk grafik, aylık tablo, kayıp şelalesi grafiği ve tablosu, modeller ve kayıp varsayımları (notlar, uyarılar), öz tüketim (aylık), ömür boyu üretim. XLSX: Özet, Aylık, Kayıp şelalesi, Öz tüketim, Saatlik (hesap anı yerel saat, POA, etkin ışınım, hücre sıcaklığı, P_DC, P_AC, P_şebeke, yük). Saatlik CSV `;` ayraçlı, ondalık virgüllü, BOM'lu.

## Doğrulama (tests/pvyield.test.js)
- pvlib tek nokta değerleri: `pvwatts_dc(900, 30, 100, −0,003) = 88,65`; `inverter.pvwatts(90, 100, 0,95) = 85,5856`; Faiman (900, 20, 5) = 35,2027 °C; PVsyst varsayılan = 45,1379 °C; SAPM açık sehpa cam/cam = 43,509 °C.
- **Kabul — PVWatts başvuru zinciri:** kurgusal bir iklim yılında pvlib `ModelChain.with_pvwatts` tanımları (Perez, fizik IAM, SAPM cam/polimer, PVWatts DC, PVWatts v5 kayıpları %14,08, PVWatts evirici) ayrı bir döngüyle hesaplanır; `runYield` yıllık AC enerjisi **±%1** (sayısal olarak 1e-6) içinde aynıdır. Bu bir **iç tutarlılık** sınamasıdır: başvuru döngüsü aynı `poaSeries` (POA, IAM) ve aynı bağıntıları kullanır; gerçek pvlib / PVWatts yıllık çıktısıyla karşılaştırma değildir (çevrim dışı ortamda dış başvuru sayısı yoktur). Bağıntıların pvlib ile birebirliği yukarıdaki tek nokta değerleriyle, POA ise pvweather testlerinde pvlib vektörleriyle ±%0,5 ayrıca doğrulanmıştır.
- **Kabul — şelale:** tüm kayıplar açıkken (ufuk, sıra gölgesi baypas, aylık kirlenme, De Soto, eşik, gece tüketimi, trafo) Σ kayıp = E₀ − E_şebeke ve evirici kalemleri = DC − AC (1e-6); aylık toplamlar = yıllık.
- **Kabul — öz tüketim:** elle hesaplanan 6 adımlık örnek (öz tüketim %50, öz yeterlilik 5/9,1, ihracat sınırıyla kısılan 2 kWh) birebir.
- De Soto: STC Isc, Voc, Imp, Vmp 1e-5 içinde; Voc sıcaklık katsayısı; PAN değerlerinden kısa devre / açık devre noktaları.
- Evirici: eğri ara değeri, eşik, DC sınırı, kırpma, kayıp korunumu, gerilime göre eğri, OND ek değerleri.
- Sıra gölgesi: sıklaşan sıra → artan kayıp; baypas modeli doğrusaldan kötü; uzak sıra → yaygın engeli ≈ 0.

## Varsayımlar ve sınırlar
- Eviriciler özdeş kabul edilir (tasarımın tek evirici tipi × adet); MPPT grupları aynı düzlemdedir (tek eğim / azimut). Farklı yönlere bakan alt diziler için ayrı hesap gerekir. Düzlem yerleşimden alınıyorsa ve aynı tasarımın yerleşimleri farklı eğim ya da azimuttaysa bu yazılır, sonuç "eksik veri" olur. Arazili yerleşimde her masanın kendi eğimi ve azimutu kullanılır; evirici yine ortak çalışıyormuş gibi hesaplanır.
- Spektral düzeltme, kar, bifasiyal arka yüz kazancı, modül sıcaklığının ısıl ataleti ve rüzgâr yüksekliği düzeltmesi yoktur. Rüzgâr hızı iklim dosyasındaki değerdir (genellikle 10 m); katsayılar bu kabulle seçilmelidir.
- Düz zeminde sıra gölgesi 2B sonsuz sıra modelidir (sıra uçları ve 3B yakın gölge yok). Arazili yerleşimde masaların ve yakın arazinin gölgesi 3B hesaplanır, gök yaygını 2B kalır. Baypas modeli yaklaşıktır; gerçek davranış modül yönüne (dikey / yatay) ve string bağlantısına bağlıdır.
- PVsyst'in tek diyot modelindeki ışınıma bağlı R_sh üstel modeli ve μγ kullanılmaz; PAN değerleri De Soto çeviri bağıntılarıyla işlenir (sonuç PVsyst'ten biraz farklı olabilir).
- DC / AC kablo kaybı gerilim sabit kabulüyle güçle doğrusal ölçeklenir; DC kablo kaybı tüm dizi için tek orandır.
- Evirici verim eğrisinin ilk noktası altındaki davranış doğrusal kayıp modeliyle tahmin edilir; sıcaklığa bağlı evirici güç düşümü (derating) yoktur.
- Öz tüketimde batarya, talep yönetimi, tarife ve mahsuplaşma (net metering) yoktur.
- Belirsizlik (P50/P90), yıllar arası değişkenlik ve iklim verisinin temsil gücü değerlendirilmez.
- Yıllık ışınım ve AC enerji, motor dışı bağımsız bir zincirle (Astronomical Almanac güneş konumu, Hay-Davies, Faiman, PVWatts, kırpma dahil) ‰5 içinde aynıdır (`tests/r5-aydinlatma-ges-inceleme.test.js`). Perez ve De Soto bu karşılaştırmanın dışındadır.
- Girdiler (sistem, düzlem, modeller, kayıplar, iklim, ufuk, yük) hesaptan sonra değişirse sonuç "BAYAT" yazılır, PDF / XLSX / CSV verilmez ve elektrik raporunda söylenir.
- γ eksi ve büyüklüğü 0,0005–0,02 1/K arasında, kayıplar %0–100 arasında olmalıdır (yalnız modül kalitesi −%5'e kadar eksi olabilir); değilse hesap yapılmaz.
- Arazili yerleşimde yüzey onay bekliyorsa ya da arazi verisi olmadığı için boş kalan masa yeri varsa sonuç "eksik veri" olur. Taşıyıcı denetimlerinin sonucu verimi durdurmaz; uygun olmayan ve kontrol edilemeyen masa sayısı sonucun altına yazılır.
- Açık olup girdisi eksik trafo ya da sıra gölgesi kaybı "eksik veri" olarak yazılır. Çatıya paralel yerleşimde sıra gölgesi yoktur.
- GESDC'den alınan DC ya da AC kablo kaybı bilinmiyorsa (ör. kablo boyu girilmemiş) sonuç "eksik veri" olur; tamamlamak için boyu GESDC'de girin ya da kutuyu kaldırıp kaybı elle yazın. Çizimdeki yerleşim eskidiyse ya da kablo arazi verisi dışından geçiyorsa GESDC'nin bulduğu kayıp yalnız geçici değerdir ve sonuç yine "eksik veri" olur.
- Çizimdeki en uzun string hattı GESDC'deki boydan uzunsa kayıp iki değerin arasındadır: GESVERIM ikisini de yazar ve sonucu "eksik veri" sayar. GESDC'de çizimdeki en uzun hattı alıp yeniden hesaplayın. Kayıp farkı en çok 0,1 puansa sonuç kesin sayılır, fark notta yazılır.
- Düzlem ya da gölge yerleşimden alınıyorsa yerleşimin kWp değeri hesaplanan sistemle karşılaştırılır; fark pencerede, raporda ve CSV dosyasını yazarken bildirilir (CSV yalnız sayıları taşır). Yerleşim ile STRING modülü farklı kaldıkça sonuç kesin sayılmaz. PAN tek diyot değerleri başka bir modül seçiliyken alındıysa bu da yazılır.
- Seçili yerleşim silinmişse başka yerleşim kullanılmaz, yeniden seçim istenir. Sırası olmayan yerleşimden sıra gölgesi alınmaz.
- Düzlem GES yerleşiminden istenmiş ama yerleşim yoksa ya da eğimi / azimutu boşsa sonuç "eksik veri" olur: yerleşimi tamamlayın ya da düzlemi elle girin.
- GESDC'de alüminyum ya da 60 °C kauçuk AC kablo seçiliyse AC kablo kaybı bilinmez: kaybı elle yazın.
- Çizimdeki modül sayısı çizimden sayılır (metrajdakiyle aynı).
- Seçili STRING tasarımı silinmişse başka tasarımın verimi verilmez, hata yazılır. Yerleşim seçilmemişse tasarıma bağlı yerleşim kullanılır.

