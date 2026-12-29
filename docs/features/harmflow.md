# Ağ çapında harmonik yük akışı, frekans taraması, filtre tasarımı ve emisyon tahsisi (Dalga 2e-4)

Tek PCC'li `HARMONIK` hesabının (`src/harmonics.js`) ağ çapındaki genellemesidir. Ağ modeli (`src/net/model.js`) ve seçilen
işletme modu (`src/net/opmodes.js`) üzerinde, her harmonik mertebesi h için ayrı doğrusal çözümle:

- her bara için harmonik gerilimleri Vh, **THDv**, IEEE 519 ve (OG / YG barada) IEC TR 61000-3-6 planlama denetimi,
- her dal için harmonik akımları Ih, **THDi**, Irms, **K-faktörü**, **nötr harmonik akımı**,
- PCC'de (seçilen kaynak) Isc, IL, Isc/IL sınıfı, **TDD** ve bireysel akım sınırları,
- **frekans taraması**: sürüş noktası empedansı |Zkk(h)|, paralel / seri rezonanslar ve akım bulunan harmoniklere yakınlık,
- **filtre tasarımı** (filtreli kademe ve tek ayarlı filtre) ve IEEE 18 kondansatör görev denetimi,
- **IEC TR 61000-3-6 aşama 2 emisyon tahsisi** (G_h, E_Uhi, E_Ihi).

Kaynak: diğer araçlar araştırma belgesi §2.1 (harmonik satırları), §2.2.4 ve §8.1 satır 2e-4.

## Dosyalar

| Dosya | İçerik |
|---|---|
| `src/net/harmflow.js` | Saf mantık: ayarlar, spektrum çözümleme, deri etkisi, ağ kurulumu (`buildHarmNetwork`), hazırlık, eleman empedansları, harmonik akışı (`solveHarmonicFlow`), frekans taraması (`frequencyScan`, `findResonances`), değerlendirme (`evaluateHarm`), tam çalışma (`runHarmonicStudy`), filtre ızgara araması (`filterSearch`), profil çıktısı (`flowProfiles`) |
| `src/net/filters.js` | Filtre tasarımı (`designFilter`), kol empedansı, paralel rezonans, IEEE 18 görev denetimi (`capacitorDuty`), anma gerilimi seçimi, genel ızgara araması |
| `src/net/harmlimits.js` | Sınır profilleri (JSON), IEEE 519 gerilim / akım sınırları, IEC TR 61000-3-6 planlama seviyeleri ve α, aşama 2 tahsis (`globalContribution`, `emissionVoltage`, `emissionCurrent`, `emissionAllocation`) |
| `data/regs/harmonic-limits/*.json` | `ieee519-2022.json`, `iec61000-3-6-planlama.json`, `tr-epdk-sablon.json` (BOŞ şablon), `ieee18-2012-kondansator.json` — her biri kaynak, URL, tarih ve `verify: true` bayrağıyla |
| `src/net/harmreport.js` | Rapor bölümü (`harmflowReport`), CSV, frekans taraması SVG'si, kabuller |
| `src/net/harmops.js` | Çözücü işlemleri `harm`, `harmscan`, `harmfilter` (işçi: `src/net/solver.worker.js` içe aktarır) |
| `src/rules/harmflow.js` | Kural paketi `harmflow` (HFLOW.* bulguları) |
| `src/ext/harmflow.js` | HARMONIKAG sekmesi, CSV, rapor bölümü, kural paketi kaydı, `getHarmonics` profilleri, sağlayıcı |
| `src/ext-api.js` | `// ---- d2v/harmflow ----` bloğu: `registerHarmFlowProvider`, `harmFlowResult` |
| `tests/harmflow.test.js` | Tek bara (harmonics.analyze ile özdeşlik, analitik rezonans), iki bara el hesabı, toplama yasaları, deri etkisi, 3k yolu, ağ modeli, işçi |
| `tests/harmflow-filters.test.js` | Filtreli kademe / tek ayarlı filtre sayıları, Qc / Qeff / Qr ayrımı, görev denetimi |
| `tests/harmflow-limits.test.js` | Profiller, IEEE 519 eşdeğerliği, planlama seviyeleri, G_h / E_U / E_I |
| `tests/harmflow-ext.test.js` | Komutlar, sekme, kalıcılık, CSV, rapor, kural paketi, profiller |

## Komutlar

| Komut | Diğer adlar | İşlev |
|---|---|---|
| `HARMONIKAG` | `HARMONİKAĞ`, `HARMONIKAĞ`, `HARMONİKAG`, `HARMFLOW`, `HARMONICFLOW` | Sağ paneldeki "Harmonik ağ" sekmesini açar ve hesaplar |
| `HARMONIKAGCSV` | `HARMONİKAĞCSV`, `HARMFLOWCSV` | Sonuçları CSV (noktalı virgül, ondalık virgül) olarak kaydeder |

Hesap menüsünde "Ağ harmonik akışı, frekans taraması, filtre" (şeritte Hesap → Ağ hesapları), Hesap → Sonuç listeleri (CSV / XLSX)
menüsünde ve üst çubuktaki "Dışa aktar ▾" düğmesinde "Ağ harmonik akışı sonuçları (CSV)…" öğesi vardır.

### Sekme

- **Ayarlar**: işletme modu, toplama yasası, kablo ve kaynak R(h) modeli, 3'ün katı harmonik modeli, kondansatör bağlantısı
  (üçgen / yıldız), en büyük mertebe, f1, motor x″ (spektrumsuz motorlar şönt), PCC kaynağı, IL, sınır profilleri, doğrusal
  yük sönümü, YUKAKISI bağlantıları, rapora ekleme.
- **Harmonik kaynakları**: yük türüne göre spektrum (Aydınlatma / Priz / Motor / Diğer), spektrum CSV içe aktarma (HARMONIK ile
  aynı biçim: ilk sütun h, sonraki sütunlar Ih/I1 %), devre bazında atama (türden atamayı geçersiz kılar; "harmonik yok"
  seçilebilir; `HARMONIK` profillerinden anahtarı `C:<pano>/<devre>` olan varsa "HARMONIK profili" seçeneği), bara enjeksiyonları
  (I1 ya da P, spektrum).
- **Kondansatör / filtre**: bara, tür (reaktörsüz / filtreli kademe / tek ayarlı), Qeff, p ya da hn, q, Ur; satırda tasarım
  sonucu (Qc, Qr @Ur, Uc1, hn, L, C). "Filtre ara (ızgara)" ilk barada hn ∈ {4,3; 4,7; 6,7} × Qeff ∈ {25 … 400 kvar}
  adaylarını arka planda dener; IEEE 18 görevini sağlayan en küçük THDv'li adayı yazar.
- **Emisyon tahsisi**: Si, St, T_hUS, seviye ve üst şebeke seviyesi.
- **Sonuç**: bulgular, bara tablosu, dal tablosu, PCC tablosu, kondansatör görevi, otomatik rezonans (kondansatörlü baralar),
  emisyon tablosu; "Frekans taraması (tüm baralar)" düğmesi arka planda tarar, |Zkk(h)| grafiği ve paralel rezonans listesi verir.

### Nerede saklanır

Ayarlar projededir (`.vcad`). Sekme açılana kadar veri
oluşturulmaz; kural paketi ve `getHarmonics` profilleri yalnız bu veri varsa hesaplanır. Çizim nesnesi üretilmez (DXF'e bir şey
yazılmaz). Ağ verisi (kaynaklar, kuplajlar, modlar) AGMODELI'ndedir.

## Model

Dengeli tek faz eşdeğeri (pozitif bileşen; 3k mertebeleri seçenekle sıfır bileşen yolu). Ağ, yük akışının kurulumundan
(`buildLfNetwork`) alınır: aynı dal empedansları (R(θ), X), aynı kaynak empedansları (c = 1, K düzeltmesiz).

| Eleman | Z(h) ya da enjeksiyon |
|---|---|
| Doğrusal olmayan yük | Norton akım kaynağı: \|Ih\| = I1·(Ih/I1)/100, I1 = \|S\|/(√3·Un); fazör toplamada θh = h·θ1 + θh,spektrum |
| Şebeke / trafo | R·kR + j·h·X (yük akışındaki R, X); 3k: Dyn trafoda yalnız ZT (üçgen sargı OG'yi ayırır) |
| Jeneratör | RG + j·h·X″d, X″d = x″d·Ur²/Sr, RG = (RGf/X″d)·X″d (negatif bileşen ≈ X″d kabulü) |
| Evirici (KGK / FV / depolama) | açık devre (yüksek empedans kabulü) |
| Kablo | R·kR(h) + j·h·X; 3k: Zf + 3·Zn (nötr dönüşü) |
| Kondansatör | −j·Xc/h, Xc = U²/Qc |
| Filtre kolu | R + j(h·XL − Xc/h) |
| Doğrusal yük (isteğe bağlı) | R = U²/P ∥ j·h·X, X = U²/Q |
| Motor (isteğe bağlı) | X″/10 + j·h·X″, X″ = x″·U²/S |

<!-- geliştirici -->
Sıfır empedanslı dallar (kuplaj, kablosuz giriş) ve ideal kaynaklar 1e-7 Ω sayısal tabanla temsil edilir (birleştirilmez):
dal akımları da hesaplanır. Dönüş yolu (şönt eleman) olmayan adalar hesap dışı bırakılır ve bilgi bulgusu verilir.
<!-- /geliştirici -->

Çözüm her h için `Y(h)·V(h) = I(h)`: Y-bus `SparseBuilder` ile kurulur, `luFactor` / `luSolve` (seyrek karmaşık LU, AMD
sıralama) ile çözülür. Toplama yasası:

- `arith` — her kaynak ayrı çözülür, katkıların genlikleri toplanır (faz açıları aynı: en kötü durum; varsayılan). Aynı
  düğümdeki kaynaklar eş fazlı olduğundan tek çözümde birleşik genlikle (`arith`: Σ, `iec`: (Σ mag^α)^(1/α)) çözülür — sonuç
  özdeştir, çözüm sayısı düşer,
- `iec` — (Σ|katkı|^α)^(1/α), α: h < 5 → 1; 5 ≤ h ≤ 10 → 1,4; h > 10 → 2 (IEC TR 61000-3-6 toplama yasası),
- `phasor` — tek çözüm, karmaşık süperpozisyon (spektrum açısı verisi gerekir; yoksa açı h·θ1).

Temel bileşen dal akımları aynı ağda, yalnız kaynak şöntleriyle, yük ve kondansatör temel akımları fazör enjeksiyonla
çözülerek bulunur (radyal ağda dal akımı = aşağı akış yük akımlarının fazör toplamı; kompanzasyon dahil, eşzamanlılık katsayısı
uygulanmaz). Böylece THDi'nin pay ve paydası aynı kabullere dayanır. Yük akışı (YUKAKISI) yalnız kompanzasyon kademelerini
(`useLfComp`) ve IEEE 519 IL varsayılanını (kaynak akımı, ks dahil) verir.

### Bağıntılar

| Büyüklük | Bağıntı | Başvuru |
|---|---|---|
| THDv | √ΣVh² / U1, U1 = Un/√3 (anma) | IEEE 519-2022 tanım |
| THDi | √ΣIh² / I1 | — |
| TDD | kd·√ΣIh² / IL (PCC); kd = min(1, IL / I1bağlı) yalnız IL yük akışından geliyorsa, aksi 1 | IEEE 519-2022 5.2 |
| Irms | √(I1² + ΣIh²) | — |
| K-faktörü | Σ(Ih/I1)²h² / Σ(Ih/I1)² (h ≥ 1) — UL 1561 K = IEEE C57.110 FHL | UL 1561, IEEE C57.110-2018 |
| Nötr akımı | IN = 3·√Σ I3k² (dengeli 3F4T); 1F devre dalında IN = Ifaz | — |
| Deri etkisi | xs² = 8π·f·10⁻⁷·ks/R′; ys = xs⁴/(192 + 0,8·xs⁴) (xs ≤ 2,8), −0,136 − 0,0177·xs + 0,0563·xs² (≤ 3,8), 0,354·xs − 0,733; R(h) = R·(1 + ys(h·f1)) | IEC 60287-1-1 2.1.2 (ks = 1; yakınlık etkisi ihmal) |
| Isc (PCC) | Un/(√3·\|Zkaynak(1)\|) | — |
| Paralel rezonans (tek bara) | h_r = √(Xc/(Xs + XL)); reaktörsüz: √(Sk/Qc) | — |

### Frekans taraması

Birim akım enjeksiyonuyla sürüş noktası empedansı: Y(h) her frekansta yeniden kurulur, yeniden çözülür. Yerel tepe = paralel,
yerel çukur = seri rezonans; tepe konumu log|Z| üzerinde parabolik ara değerle iyileştirilir (belirginlik oranı ≥ 1,2).
Otomatik tarama kondansatör / filtre bulunan baralarda (yoksa PCC'de) h = 1…hmax, adım 0,05 ile yapılır; akım bulunan
harmoniğe ±%10 yakın paralel rezonans `HFLOW.RES` bulgusudur (yakınlık eşiği proje kabulüdür).

## Filtre tasarımı (`src/net/filters.js`)

İki (üç) güç **bilinçli olarak ayrı** tutulur:

| Sembol | Anlamı | Bağıntı |
|---|---|---|
| Qc | Kondansatörün **şebeke gerilimi U'daki** gücü | Qc = U²/Xc |
| Qeff | Filtrenin şebekeye verdiği **etkin** temel bileşen gücü | Qeff = U²/(Xc − XL) = Qc/(1 − p) = Qc·hn²/(hn² − 1) |
| Qr | Kondansatörün **anma (etiket)** gücü, anma gerilimi Ur'de | Qr = Ur²/Xc = Qc·(Ur/U)² |

Diğer bağıntılar: p = XL/Xc = 1/hn², fn = hn·f1, XL = p·Xc, L = XL/(2π·f1), C(yıldız) = 1/(2π·f1·Xc), C(üçgen) = C(yıldız)/3,
kondansatör uç gerilimi **Uc1 = U/(1 − p)** → Ur ≥ Uc1 (+ isteğe bağlı pay; listeden ilk uygun değer), R = XL·hn/q
(q: ayar frekansında kalite katsayısı), reaktör gücü QL = Qeff·p/(1 − p), temel akım I1 = Qeff/(√3·U).

Örnek (testte): U = 400 V, p = %7, Qeff = 50 kvar → Qc = 46,5 kvar, Xc = 3,4409 Ω, XL = 0,24086 Ω, L = 0,7667 mH,
hn = 3,780, fn = 188,98 Hz, Uc1 = 430,1 V → Ur = 440 V, Qr = 56,27 kvar.

**Görev denetimi** (IEEE 18-2012 sürekli sınırlar; uygulama IEEE 1531-2020): faz (yıldız eşdeğeri) Vc,h = Ic,h·Xc/h;
Vrms = √ΣVc,h² ≤ %110, Vtepe (aritmetik toplam) ≤ %120, Irms ≤ %135, kvar = 3·Vrms·Irms ≤ %135 (anma Ur/√3, Ir = Qr/(√3·Ur),
Qr'ye göre). Sınırlar `ieee18-2012-kondansator.json`'dadır.

## Sınırlar ve emisyon tahsisi (`src/net/harmlimits.js`)

- **IEEE 519-2022**: gerilim (Tablo 1: ≤ 1 kV %5 / %8, 1–69 kV %3 / %5) ve 120 V – 69 kV akım sınırları (Tablo 2, Isc/IL
  sınıfları, h ≤ 6 çift harmonikler %50). <!-- geliştirici -->Değerler `src/harmonics.js` ile aynıdır (testle sabitlenir).<!-- /geliştirici -->
- **IEC TR 61000-3-6 planlama seviyeleri**: OG (1–35 kV) ve YG-ÇYG gösterge değerleri; tek tek değerler ve kural satırları
  (v = k·ref/h + c), 2008 baskısı (ör. h = 2: OG %1,8, YG-ÇYG %1,4). AG barada planlama denetimi yapılmaz.
- **Aşama 2 tahsis** (IEC TR 61000-3-6:2008, anlaşma gücüne orantılı tahsis: OG madde 8.2, YG-ÇYG madde 9.2 — eşitlik
  numaraları lisanslı kopyadan doğrulanmalıdır). **Yalnız OG / YG PCC'de (Un > 1 kV)** yapılır: AG PCC'de (ör. proje trafosu
  kaynağı, 400 V) OG planlama seviyeleri ve PCC'de görülen (trafo dahil) kaynak empedansı geçerli temel olmadığından tahsis
  reddedilir (`lv: true`, `HFLOW.EMISLV` "kontrol edilemedi"); değerlendirme OG barasında, yalnız şebeke empedansıyla yapılmalıdır:
  - küresel katkı **G_h = (L_hMV^α − (T_hUS·L_hUS)^α)^(1/α)** (üst şebekeden aktarılan pay çıkarılır; L_hMV'yi doğrudan kullanmak
    tahsisi aşırı cömert yapar). T_hUS·L_hUS ≥ L_hMV ise G_h = 0 (`HFLOW.EMISX`),
  - tesis gerilim emisyon sınırı **E_Uhi = G_h·(Si/St)^(1/α)** [% Un],
  - akım sınırı **E_Ihi = E_Uhi/Z_h** → [A] = (E_Uhi/100)·(Un/√3)/|Z_h|; Z_h: PCC'deki kaynak (besleme şebekesi) harmonik
    empedansı.
  - Karşılaştırma: PCC barasının Vh'si (tesisin kendi katkısı) ↔ E_Uhi, kaynağa akan Ih ↔ E_Ihi.
- **TR şablonu** (`tr-epdk-sablon.json`) bilerek boştur; yürürlükteki yönetmelik / işletmeci şartnamesi değerleri kullanıcı
  tarafından kaynak ve tarihle girilir. 

## Bulgular (kural paketi `harmflow`)

| Kod | Şiddet | Koşul |
|---|---|---|
| `HFLOW.THDV` | hata | Bara THDv > IEEE 519 THD sınırı |
| `HFLOW.VH` | hata | Bireysel gerilim harmoniği > IEEE 519 bireysel sınırı |
| `HFLOW.PLAN` | uyarı | OG / YG barada IEC TR 61000-3-6 planlama seviyesi aşımı |
| `HFLOW.TDD` | hata | PCC TDD > sınır |
| `HFLOW.IH` | hata | PCC bireysel akım harmoniği > sınır |
| `HFLOW.RES` | uyarı | Paralel rezonans akım bulunan harmoniğe ±%10 yakın |
| `HFLOW.CAPDUTY` | hata | Kondansatör görev sınırı aşımı |
| `HFLOW.EMIS` | hata | PCC emisyonu aşama 2 tahsisini aşıyor |
| `HFLOW.EMISLV` | kontrol edilemedi | Emisyon tahsisi istendi ama PCC AG (OG/YG PCC gerekir) |
| `HFLOW.EMISX` | uyarı | Üst şebeke payı planlama seviyesini dolduruyor (G_h = 0) |
| `HFLOW.SINIR` | kontrol edilemedi | Bu gerilimde IEEE 519 sınırı, planlama profilinde seviye ya da IL yok; IEEE 519 ile planlama yargısı ayrı verilir |
| `HFLOW.INPUT` | kontrol edilemedi | Çalışma hesaplanamadı |

Etkin bir harmonik enjeksiyonunun akımı / spektrumu ya da barası, etkin bir kondansatör / filtrenin barası ya da gücü eksikse sınırlar "uygun" değil **kontrol edilemedi** olur ve eksik satır adıyla yazılır. Kanıtlanmış aşım "sağlanmıyor" kalır; kapatılmış satır sayılmaz.

<!-- geliştirici -->Kural paketi, arayüz yüklüyken sekmeyle aynı çalıştırıcıyı (`setHarmflowStudyProvider` → `computeHarmFlow`) kullanır: kablo
kataloğu, HARMONIK 'ext' spektrumları ve YUKAKISI sonucu aynıdır; sonuç önbellekten paylaşılır (bağlamlar arası tek hesap).
Arayüz yoksa (saf testler) yedek yol katalog ve 'ext' spektrumu olmadan hesaplar.<!-- /geliştirici -->

Bulgu kimliği kod + düğüm anahtarıdır (çizim nesnesinden bağımsız; yok sayma kalıcıdır). Bara bulgusu pano başvurusu taşır
(MESAJLAR'da panoya yakınlaşma).

## Sonraki birimlere arayüz

- `harmFlowResult({mode?, settings?})` → `runHarmonicStudy` çıktısı (buses, branches, caps, pcc, emission, scan, issues).
- `getHarmonics()` → `hf:<dal kimliği>` anahtarlı profiller (I1, Irms, THDi, THDi3n, IN, K, lossFactor, spectrum) — N kesiti,
  kayıplar ve VFD yük tipi bunları kullanabilir. Yalnız `project.ext.harmflow` varsa üretilir.
- Çözücü işlemleri: `sharedSolver().run('harm' | 'harmscan' | 'harmfilter', {hnet, …})`.

## Kabuller

1. Dengeli tek faz eşdeğeri; 1F yükler üç faza eşit dağıtılmış (I1 = |S|/(√3·Un)); 1F devre dalında gerçek faz akımı 3·Ieş ve
   nötr akımı = faz akımı. Gerçek dengesizlik (1F yüklerin faz dağılımı) üst dallarda nötr akımını değiştirebilir.
2. Doğrusal olmayan yükler ideal akım kaynağıdır (spektrum gerilim bozulmasından bağımsız). İdeal 6/12 darbeli spektrum teoridir;
   gerçek spektrum üretici / ölçüm verisidir.
3. Şebeke bağlantısında Z0 bilinmediğinden 3k mertebelerinde Z1 kullanılır; jeneratörde negatif bileşen ≈ X″d.
4. Karşılıklı endüktans, kablo kapasitansı, yakınlık etkisi, trafo doyması ve arka plan (önceden var olan) bozulma ihmal edilir.
5. IL girilmezse yük akışı kaynak akımı (eşzamanlılık katsayılı), o da yoksa bağlı yük temel akımı alınır. Harmonik akımları
   bağlı yükün tamamından (eşzamanlılıksız) enjekte edildiğinden, IL yük akışından geldiğinde TDD ve bireysel % IL için PCC
   harmonik akımları kd = min(1, IL / I1bağlı) ile aynı yükleme temeline indirgenir (harmonik akımı temel akımla orantılı kabul).
   Kullanıcı IL'i girildiğinde ölçekleme yapılmaz.
6. Sınır ve planlama değerleri gösterge niteliğindedir; işletmeci değerleri ve lisanslı standart metni esastır.

## Sınırlar

- Faz bazında (dengesiz) harmonik akışı ve zero-sequence trafo modelleri (YNyn, Yz) yoktur; arka plan gerilim bozulması
  modellenmez.
- 69 kV üstü IEEE 519 akım tabloları ve AG uyumluluk seviyeleri (IEC 61000-2-2) profillerde yoktur.
- Ara harmonikler ve h > 50 hesaplanmaz (tarama 100'e kadar yapılabilir).
- Hesap aritmetik / IEC yasasında enjeksiyon düğümü × mertebe kadar LU çözümü gerektirir ve arayüzü bekleterek yapılır; çok büyük projelerde (yüzlerce pano) saniyeler
  sürebilir. Tüm baralar taraması ve filtre araması arka planda çalışır.
- Filtre ızgara araması yalnız tek ayarlı filtre için ve ilk barada çalışır.
- Doğrulama: tek bara `harmonics.analyze()` ile 1e-9 bağıl özdeşlik ve analitik rezonans; IEEE 519 örnek sistemi ve OpenDSS
  harmonik kip çapraz testi henüz yapılmadı.
