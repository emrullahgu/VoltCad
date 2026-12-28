# FV string boyutlandırma — katalog türleri, PAN/OND okuyucu, IEC 62548-1 denetimi (Dalga 2e-6)

**Ne yapar:** Kataloğa iki yeni kayıt türü ekler — **FV modülü** (`PV_MODULE`) ve **FV eviricisi** (`PV_INVERTER`) — ve bunları kullanıcının kendi `.PAN` / `.OND` metin dosyalarından içe aktarır. **STRING** penceresi seçilen modül + evirici + saha sıcaklıkları için seri modül sayısı (Ns) ve MPPT başına paralel string sayısı (Np) sınırlarını hesaplar, verilen düzeni denetler, ters akım (string aşırı akım koruması) gereksinimini belirler, DC/AC oranını verir ve uygun düzen önerir. Bulgular **"pv" kural paketiyle** MESAJLAR / KURALDENETIM'de görünür; işaretli tasarımlar elektrik hesap raporuna yazılır.

> Ön tasarım denetimidir. Dayanak: **IEC 62548-1:2023** (FV diziler — tasarım gereklilikleri; IEC 62548:2016'nın yerini aldı) ve **IEC 60364-7-712:2017**. Standart metni ve tabloları çoğaltılmaz; bağıntılar yeniden türetilmiştir. Madde numaraları ve çarpanlar lisanslı metinden **doğrulanmalıdır** (aşağıda "doğrulanmalı" diye işaretli). Gölge, uyumsuzluk, DC kablo kesiti/gerilim düşümü ve DC koruma cihazı seçimi burada hesaplanmaz: kablo ve koruma için `GESDC`, kayıplar için `GESVERIM`.

## Komutlar
| Komut | Diğer adlar | İş |
|---|---|---|
| `STRING` | `FVSTRING`, `DIZIBOYUT`, `GESDIZI` | String boyutlandırma penceresi (Hesap sekmesinde de: "FV string boyutlandırma (IEC 62548-1)") |
| `PVIMPORT` | `PANOND`, `FVKATALOGAL` | `.PAN` (modül) / `.OND` (evirici) dosyasını kataloğa aktarır (kullanıcı kütüphanesi ya da proje) |

- `.PAN` / `.OND` dosyası **Aç** ya da sürükle-bırak ile açıldığında da içe aktarma penceresi gelir (`registerFileImporter`).
- **Elektrik → Güneş enerjisi (GES)** menüsü: "FV string boyutlandırma…", "FV modül / evirici içe aktar (PAN, OND)…" (ikincisi **Dosya → İçe aktar** altında da vardır).

## Veriler (`data/pv/schema.json`, `src/pv/schema.js`)
Katalog kaydı biçimi değişmez (`src/catalog.js`, `voltcad.catalog/1`); FV verisi kaydın yeni **`pv`** alt nesnesindedir. <!-- geliştirici -->Birimler alan adındadır. `data/pv/schema.json`, `PV_SCHEMA`'nın dosya kopyasıdır (test eşitliği denetler); `$defs.module` ve `$defs.inverter` iki türün şemasıdır.<!-- /geliştirici -->

**Modül (`PV_MODULE`)** — zorunlu: `Pmax_W`, `Voc_V`, `Isc_A`, `Vmp_V`, `Imp_A` (STC). İsteğe bağlı: `tolPlus_pct`, `tolMinus_pct`, sıcaklık katsayıları **%/K**: `alphaIsc_pct`, `betaVoc_pct`, `betaVmp_pct`, `gammaPmp_pct`; `NOCT_C`, `NMOT_C`; `technology`, `cellsSeries`, `cellsParallel`, `bypassDiodes`; `VsysMax_V` (IEC en yüksek sistem gerilimi), `VsysMaxUL_V`; **`ImaxOCPR_A`** (I_MOD_MAX_OCPR, en büyük seri sigorta değeri); `bifaciality`; `kI` (kayda özel K_I önerisi). Boyutlar ve ağırlık katalogun `mech` alanında (mm, kg).

**Evirici (`PV_INVERTER`)** — zorunlu: `Vdc_max_V`, `Vmppt_min_V`, `Vmppt_max_V`, `nMppt`, `Pac_nom_W`. İsteğe bağlı: `Vstart_V`, `Vdc_nom_V`, `inputsPerMppt`, **`Imax_mppt_A`** (MPPT başına en büyük işletme akımı), **`Isc_max_mppt_A`** (MPPT başına en büyük kısa devre akımı), `Pdc_max_W`, `Pac_max_W`, `Vac_V`, `phases` (1/3), `Iac_max_A`, `f_Hz`, `eta_max_pct`, `eta_euro_pct`, `eta_cec_pct`, `effCurve` (`[[Pdc W, η %], …]`), `effCurves` (`[{V, points}]`), `transformer`. MPPT başına alanlar sayı (tüm MPPT'ler aynı) ya da MPPT sırasıyla dizi olabilir (`"13/13/26"` dizgisi sırası korunarak diziye çevrilir; eksik MPPT'ye son değer uygulanır).

**Anlam denetimleri:** Vmp < Voc, Imp ≤ Isc; Pmax ≈ Vmp·Imp (%3) uyarısı; βVoc / γPmp işareti; VsysMax, I_MOD_MAX_OCPR, NOCT/NMOT eksikse uyarı; MPPT alt < üst ≤ Vdc,maks; dizi uzunluğu ≠ MPPT sayısı uyarısı; Isc sınırı < işletme akımı uyarısı; verim noktaları 0…100 %.

**Örnek kayıtlar:** `data/catalog/generic/pv-ornek.json` — iki modül (400 / 550 Wp) ve iki evirici (10 / 50 kW). **Kurgusaldır**, gerçek bir ürüne ait değildir; "tipik değer" işaretlidir ve üretici alanı boştur. Gerçek veri kullanıcı tarafından içe aktarılır.

## PAN / OND okuyucu (`src/pv/import-panond.js`)
Kamuya açık belgelenmiş "anahtar=değer" metin yapısı (`PVObject_=pvModule … End of PVObject pvModule`, iç içe `PVObject_Commercial=pvCommercial` …) savunmacı biçimde okunur: büyük/küçük harf duyarsız anahtarlar, eksik ya da eşleşmeyen `End of` satırları (uyarı), BOM, UTF-8 / Windows-1252, virgüllü ondalık, bilinmeyen anahtarlar (yok sayılır). Eski **ikili** sürüm dosyaları okunmaz (açık hata iletisi). Tür uzantıdan, yoksa içerikten (`pvModule` / `pvGInverter`) belirlenir.

Eksik `End of PVObject` satırı: alt nesnenin içi açılış satırından daha içeride (girintili) yazılmışsa, açılış girintisine ya da daha dışa dönen ilk satırda alt nesne kapatılır (uyarı) — böylece kapanmamış `pvCommercial` bloğundan sonraki kök anahtarlar (PNom, Voc, Isc …) yine köke yazılır. Girintisiz dosyada eksik `End of` satırı sınırı belirlenemez; sonraki anahtarlar alt nesnede kalır (kök değerleri eksik görünürse hata iletisi verilir). `End of PVObject X` satırında X nesne türü (`pvCommercial`) ya da `pv` + nesne adı (`pvProfilPIOV1`) olabilir; ikisi de eşleşme sayılır.

| Dosya anahtarı | Katalog alanı | Dönüşüm |
|---|---|---|
| `PNom`, `Voc`, `Isc`, `Vmp`, `Imp` | `Pmax_W` … `Imp_A` | — (PNom yoksa Vmp·Imp, uyarı) |
| `muISC` [mA/K] | αIsc | muISC / (10·Isc) |
| `muVocSpec` [mV/K] | βVoc | muVocSpec / (10·Voc) |
| `muPmpReq` [%/K] | γPmp | — |
| `NCelS`, `NCelP`, `NDiode`, `Technol` | hücre sayıları, baypas diyot, teknoloji | ör. mono-Si |
| `VMaxIEC` (yoksa `VMaxUL`) | `VsysMax_V` | — |
| `NOCT` | `NOCT_C` | — |
| sigorta anahtarı (eşanlamlılar) | `ImaxOCPR_A` | dosyada genellikle yoktur → uyarı, elle girilir |
| `Width`, `Height`, `Depth`, `Weight` | `mech` | m → mm |
| `PNomConv`, `PMaxOUT`, `PMaxDC` (yoksa `PNomDC`) | `Pac_nom_W`, `Pac_max_W`, `Pdc_max_W` | kW → W |
| `VMppMin`, `VMPPMax`, `VAbsMax`, `VMinStart` | MPPT penceresi, `Vdc_max_V`, `Vstart_V` | — |
| `NbMPPT`, `NbInputs` | MPPT sayısı, MPPT başına giriş | girişler / MPPT |
| `IMaxDC` | `Imax_mppt_A` | MPPT başına değer yoksa IMaxDC / NbMPPT (**eşit dağılım kabulü**, uyarı) |
| `EfficMax`, `EfficEuro` | `eta_max_pct`, `eta_euro_pct` | — |
| `ProfilPIOV1..3` `Point_n=Pin,Pout` [kW], `VNomEff` | Verim eğrisi (orta gerilim ve üç gerilim) | η = Pout/Pin |
| `MonoTri`, `Transfo`, `VOutConv`, `IMaxAC` | `phases`, `transformer`, `Vac_V`, `Iac_max_A` | — |

MPPT başına kısa devre akımı sınırı dosyada çoğunlukla yoktur: uyarı verilir, veri sayfasından elle girilmelidir. Dosya kullanıcının kendi verisidir; VoltCAD bu dosyalardan veritabanı dağıtmaz. Ürün adları ve tescilli kütüphaneler kullanılmaz.

## Hesap modeli (`src/pv/strings.js`)
Sıcaklık düzeltmesi: **X(T) = X_STC · [1 + c_X/100 · (T − 25 °C)]** (c_X %/K).

- **Hücre sıcaklıkları.** T_hücre,min = sahanın en düşük ortam sıcaklığı (şafakta ışınım varken hücre ≈ ortam; güvenli taraf). T_hücre,maks = T_ortam,maks + (NOCT − 20)·G/800 (G varsayılan 1000 W/m²); NOCT yoksa NMOT aynı bağıntıyla; ikisi de yoksa **ortam + 30 K kabulü**. Elle T_hücre,maks girilebilir (çatıya bitişik montaj).
- **Katsayılar.** βVoc yoksa −0,30 %/K kabul edilir (uyarı). βVmp verisi yoksa **βVmp ≈ γPmp − αIsc** (Pmp = Vmp·Imp → βVmp = γPmp − αImp; αImp yerine αIsc almak katsayıyı daha negatif yapar, iki Vmp denetimi için de güvenli taraf); o da yoksa βVoc.
- **Gerilim sınırı** (IEC 62548-1:2023, DC gerilim: en düşük hücre sıcaklığında Voc — madde no. doğrulanmalı; IEC 60364-7-712 712.512.1.1 donanım gerilimi — doğrulanmalı): **Ns·Voc(T_hücre,min) ≤ min(U_DC,maks evirici, U_sistem,maks modül)** → **N_maks = floor(U_sınır / Voc(T_min))**.
- **MPPT penceresi** (evirici verisi): Ns·Vmp(T_hücre,maks) ≥ U_MPPT,min → **N_min = ceil(U_MPPT,min / Vmp(T_maks))**; Ns·Vmp(T_hücre,min) ≤ U_MPPT,maks (aşılırsa soğukta evirici MPP dışında çalışır — uyarı). Başlama gerilimi varsa Ns·Voc(T_maks) ≥ U_başlama (bilgi).
- **Akım** (IEC 62548-1:2023 tanımı, doğrulanmalı): **ISC MAX = K_I · ISC STC**, **K_I ≥ 1,25** (daha küçük girilirse 1,25 alınır ve uyarı verilir; çift yüzlü modül / yansıma için büyük değer girilir). K_I önceliği: tasarımda elle girilen değer → modül kaydının K_I önerisi → 1,25 (tasarım alanı boş bırakılırsa kayıt değeri kullanılır). Denetim: **Np·ISC MAX ≤ I_SC,maks,MPPT** (hata). Evirici Isc sınırı yoksa en büyük giriş akımıyla **yaklaşık** denetlenir (uyarı). İşletme: Np·Imp ≤ I_maks,MPPT (aşılırsa evirici akımı sınırlar — uyarı). Giriş sayısı: Np ≤ MPPT başına giriş (hata; harici birleştirme gerekir).
- **Ters akım / string aşırı akım koruması** (IEC 62548-1:2023 ölçütü; IEC 60364-7-712:2017 712.433 — doğrulanmalı): **(Np − 1)·ISC MAX > k·I_MOD_MAX_OCPR** ise koruma gerekir. **Np paralel string sayısıdır, seri modül sayısı Ns değildir** (alan raporundaki Ns yazımı yanlış sigorta kararı verir). k = 1 (varsayılan, IEC 62548-1) ya da 1,35 (IEC 60364-7-712 seçeneği; çarpan doğrulanmalı). Np, aynı noktaya paralel bağlanan string sayısıdır: varsayılan **MPPT başına** (bağımsız MPPT girişleri arasında ters akım yolu olmadığı kabul edilir); ortak baralı birleştirme kutusu için "Ortak bara paralel string sayısı" girilir. Koruma gerekiyorsa gösterge gPV aralığı **1,5·Isc < In < 2,4·Isc, In ≤ I_MOD_MAX_OCPR** (ikincil kaynaklar; ayrıntılı seçim `GESDC`) ve korumasız string kablosunun taşıması gereken akım (Np − 1)·ISC MAX verilir. "String sigortası öngörüldü" işaretliyse denetim geçer. I_MOD_MAX_OCPR yoksa "kontrol edilemedi".
- **DC/AC oranı** = Σ(Ns·Np)·Pmax / (n_evirici·P_AC,anma); hedef aralık (varsayılan 0,9…1,3) dışı: üstte uyarı (kırpma), altta bilgi. Bu bir **tasarım tercihidir**, standart sınırı değildir. Evirici başına DC güç ≤ `Pdc_max_W` (uyarı).
- **Verim.** verim eğrisinde doğrusal ara değer (yoksa Avrupa / en yüksek verim) — bilgi amaçlı.

**Örnek (araştırma belgesi §4.2.5, testte elle doğrulanır):** Voc = 49,5 V, βVoc = −0,27 %/K, T_min = −15 °C → Voc = 49,5·(1 + 0,0027·40) = 54,85 V → 1100 V için N_maks = floor(20,06) = **20**. Aynı modül (Vmp 41,3 V, γPmp −0,35, αIsc 0,05 %/K, NOCT 45 °C), T_ortam,maks 40 °C → T_hücre,maks = 71,25 °C, Vmp = 33,66 V → 200 V MPPT için N_min = 6; Isc 10,25 A → ISC MAX = 12,81 A → 32 A Isc sınırlı MPPT'de Np ≤ 2; 3 string ortak barada (3 − 1)·12,81 = 25,6 A > 20 A → string sigortası gerekli (gösterge 16 A ya da 20 A gPV).

**Öneriler:** Ns ∈ [N_min, N_maks] (gerilim ve MPPT penceresi kesişimi), tüm kullanılan MPPT'lerde eşit Np (1…Np,maks), kullanılan MPPT sayısı 1…n. Uyarısız seçenekler önce; sonra hedef DC/AC oranına (varsayılan 1,15) yakınlık; eşitlikte büyük Ns. Np için sabit üst sınır yoktur (yalnız evirici akımı / giriş sayısı; merkezi eviricide yüzlerce paralel string olabilir). Hesap her tuşta yapıldığından tüm bileşenler sıralanmaz: sabit (Ns, MPPT sayısı) için DC/AC oranı Np ile doğrusal olduğundan yalnız hedef orana en yakın Np'nin ±(istenen seçenek sayısı) komşuluğu değerlendirilir ve en iyi seçenekler sıralı bir tamponda tutulur — sonuç tam sıralamayla aynıdır. Ns aralığı en çok 200 değerle sınırlıdır. Başlıktaki toplam, tüm geçerli bileşenlerin sayısıdır (Ns × MPPT seçeneği × Np,maks). "Uygula" düğmesi düzeni tasarıma yazar.

**Adetler:** Kullanılan MPPT sayısı eviricidekinden fazlaysa sonuç uygun değildir. Seri modül, paralel string, MPPT ve evirici sayısı tam sayı olmalıdır; kesirli değer "kontrol edilemedi" verir.

## Kural paketi "pv" (`src/rules/pv-strings.js`)
Yerleşik paket (kimlik `pv`, kaynak `pv`, kapsam `project`); tasarımlar `project.ext.pvstrings.designs`'tan okunur. Kodlar: `PV.VOC.INV`, `PV.VOC.MOD` (hata), `PV.ISC`, `PV.INPUTS`, `PV.MPPT` (hata), `PV.VMP.MIN`, `PV.VMP.MAX`, `PV.IMP`, `PV.REV`, `PV.DCAC`, `PV.PDC`, `PV.KI` (uyarı), `PV.VSTART` (bilgi), `PV.INPUT` (eksik veri, kontrol edilemedi). Geçen denetimler bulgu üretmez; bulgu kimliği tasarım kimliği + kod + MPPT'den türetilir (yok sayma kalıcıdır). Girdi değişince canlı denetim (RULELIVE) yeniden planlanır.

## Nerede saklanır
- Tasarımlar pano projesinin eklenti verisinde: `ext.pvstrings = {v: 1, designs: [...], cur}` (.vcad "panels" ve tarayıcı deposu). Her tasarım `{id, name, moduleId, moduleLabel, module, inverterId, inverterLabel, inverter, site, opts, config: {ns, np, mpptsUsed, nInv | mppts: [{ns, np}]}, stringFuse, parallelGroup, report}` tutar.
- Modül / evirici verisi tasarıma **kopyalanır** (katalog olmadan da denetlenir) ve kayıt **proje kataloğuna gömülür** (`ext.catalog`), böylece .vcad kendi başına yeterlidir. DXF'e yazılacak çizim nesnesi yoktur (yerleşim ve string kablolama `GESYERLES` komutundadır).

## Rapor
"Elektrik hesap raporuna ekle" işaretli tasarımlar "3A. Ek hesaplar" altında: modül/evirici özeti, saha, düzen, Ns aralığı, denetim tablosu (renkli durum), kabuller. Hatalar "4. Sonuç" listesine eklenir.

## Kabuller ve sınırlar
- Hücre ≈ ortam (en düşük sıcaklıkta), NOCT bağıntısı (en yüksek sıcaklıkta); rüzgâr / montaj tipi ayrıca modellenmez (elle T_hücre,maks girilir).
- Işınım fazlası ve sıcaklık etkisi akımda yalnız K_I ile temsil edilir (ayrıca αIsc uygulanmaz).
- Farklı MPPT'ler arasında ters akım yolu olmadığı kabul edilir; ortak bara için kullanıcı Np girer.
- Modül toleransı, LID / yaşlanma, uyumsuzluk, gölge ve kablo kayıpları hesaba katılmaz (bunlar `GESVERIM` hesabındadır).
- MPPT başına akım OND dosyasında yoksa toplam akım eşit dağıtılır (asimetrik MPPT'li eviricilerde elle düzeltin).
- gPV gösterge aralığı ve 1,35 çarpanı ikincil kaynaklara dayanır; DC koruma seçimi `GESDC` ile yapılır.
- Bu hesap bir mühendislik yardımcısıdır; onaylı tasarım hesabının ve üretici verisinin yerine geçmez.
- Öneriler tasarımdaki string sigortası ve ortak bara ayarıyla değerlendirilir: ters akım sigorta gerektiriyorsa ve sigorta işaretli değilse öneri "uygun" değil, "string sigortası gerekli" uyarısıyla gösterilir. Np = 0 yazılan MPPT kullanılmış sayılmaz.
- Ortak bara paralel string sayısı aynı MPPT'deki Np'den küçük olamaz: küçük girilirse Np kullanılır (STRING ve GESDC).

## Dosyalar
`src/pv/schema.js`, `src/pv/import-panond.js`, `src/pv/strings.js`, `src/rules/pv-strings.js`, `src/ext/pvstrings.js`, `data/pv/schema.json`, `data/catalog/generic/pv-ornek.json`; `src/catalog.js` ve `data/catalog/catalog-record-1.schema.json`'da yalnız tür listesi ve `pv` alanı eklendi. Testler: `tests/pvstrings.test.js`, `tests/pvstrings-ext.test.js` (örnek veriler `tests/pvstrings-fixtures.js`, kurgusal).

- Tasarım numarası (`fv-1` …) hiçbir zaman yeniden verilmez: silinen tasarımın GESDC ayarı ve saha ölçümleri yeni tasarıma geçmez.
