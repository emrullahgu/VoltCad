# Pano ısıl hesabı — IEC TR 60890 + bara sıcaklık artışı (DIN 43671)

**Ne yapar:** Pano cetvelindeki cihazların, pano içi iletkenlerin ve ana baranın güç kayıplarından toplam etkin güç kaybını (P) çıkarır; IEC TR 60890 hesap yöntemiyle pano içindeki havanın yarı yükseklikte (Δt0,5), 0,75 yükseklikte (Δt0,75) ve üst seviyedeki (Δt1,0) sıcaklık artışını hesaplar; iç hava sıcaklığını cihazların izin verilen çevre sıcaklığıyla karşılaştırır ve uygun değilse yük azaltma, pano büyütme, havalandırma ve cebri soğutma önerileri verir. Ana bara için DIN 43671 tablo akımına dayalı basitleştirilmiş sıcaklık artışı kontrolü yapar.

> Bu bir **analitik yöntemdir** (FEA/CFD değildir). IEC 61439-1:2011 md. 10.10.4.2 (tek bölmeli, ≤ 630 A) ve md. 10.10.4.3 (≤ 1600 A) hesapla sıcaklık artışı doğrulamasının dayandığı yöntemdir; 1600 A üzerindeki panolarda doğrulama deneyle yapılır (md. 10.10.2). Standart metni gömülmemiştir; yalnız bağıntılar ve madde numaraları verilir.

## Komutlar

| Komut | İş |
|---|---|
| `PANOISI`, `PANOISIL`, `ISILHESAP`, `PANELHEAT` | Pano ısıl hesabı penceresini açar |

## Kullanım
- **Hesap sekmesi → "Pano ısıl hesabı (IEC TR 60890) + bara"** veya **PANOISI** komutu (diğer adlar: PANOISIL, ISILHESAP, PANELHEAT; `Elektrik → Pano imalatı` menüsü → "Pano ısıl hesabı (IEC TR 60890)…") aynı formu açar.
- **Pano:** Proje panolarından biri seçilir (pano cetveli ile aynı liste). Kayıp kaynağı "Pano cihazlarından" (varsayılan) ya da "Toplam P elle" seçilebilir. Projede pano yoksa yalnız elle P ile çalışır.
- **Pano gövdesi:** genişlik G, yükseklik Y, derinlik D (mm), kurulum düzeni (tek / sıra panonun baş-son / orta hücresi; serbest ya da duvar önü), üst yüzeyin örtülü olması, kurulum türü (c eğrisi için; boşsa düzenden), yatay bölme sayısı (0…3), havalandırma açıklıkları (giriş/çıkış net kesiti cm²).
- **Sıcaklıklar:** ortam Ta (varsayılan 35 °C — IEC 61439-1 md. 7.1.1, 24 saatlik ortalama), cihaz çevre sıcaklığı sınırı (varsayılan 55 °C, **kabul** — üretici verisiyle değiştirin), kontrol seviyesi (1,0h üst — varsayılan, 0,75h, 0,5h).
- **Eğri katsayıları elle:** k, c ve Ae elle girilebilir. Boş bırakılırsa k ve c modüldeki yaklaşık sayısallaştırılmış eğrilerden, Ae boyutlardan hesaplanır.
- **Kayıp tablosu:** Her satır için "dahil" işareti, kutup başına anma kaybı Ppol (boş: varsayılan) ve toplam kaybı elle girme alanı vardır. "+ Ek kayıp satırı" ile kontaktör, güç kaynağı, sayaç, klemens vb. akımdan bağımsız (sabit) kayıplar eklenir. Pano yerleşimindeki ek cihazlar ile şemadaki kontaktör, röle, sürücü ve PLC kendiliğinden satır olur; kaybı katalogda yoksa "—" yazar ve değer girilene, satır kapatılana ya da etiketi (`-Q1`) bir ek kayıp satırının adına yazılana kadar sonuç "uygun" çıkmaz.
- **Kayıp parametreleri:** devre yükleme katsayısı RDF (I = RDF·Ib, varsayılan 1 — güvenli taraf), ana şalter/bara/besleme akımlarına pano eşzamanlılık katsayısı ks uygulanması, ana şalter kutup sayısı (4 kutupta nötr kutbu da yüklü), pano içi iletken boyu (devre başına ve besleme için), iletken sıcaklığı (varsayılan 70 °C).
- **Ana bara:** boyut (DIN 43671 listesi), faz başına bara sayısı (1…4), boyalı/çıplak, dik/yatık, boy (boş: pano genişliği), AC direnç katsayısı kac, izin verilen bara sıcaklığı (varsayılan 85 °C, proje kabulü), baranın konumu (0,5h / 0,75h / 1,0h — çevresindeki hava sıcaklığı buradan alınır), kontrol akımı (ana şalter In — güvenli taraf — ya da hesaplanan yük akımı), tablo akımını elle girme.
- **Rapor:** "Elektrik hesap raporuna ekle" işaretli her pano için "3A. Ek hesaplar" altına girdiler, kayıp tablosu, bağıntı tablosu, kontrol/öneriler ve bara kontrolü yazılır; uygunsuzluklar "4. Sonuç" listesine eklenir.
- Durum pano adına göre projeyle (.vcad) saklanır. Pano PANO penceresinde yeniden adlandırılırsa ısıl veriler yeni ada taşınır.

## Bağıntılar

### IEC TR 60890 (pano içi hava sıcaklık artışı)
- Etkin soğutma yüzeyi: **Ae = Σ A0·b**. Yüzey katsayıları b: açık üst yüzey 1,4; örtülü üst yüzey 0,7; açık ön/arka/yan yüzey 0,9; kapalı (duvara/komşu hücreye bitişik) yüzey 0,5. Taban yüzeyi hesaba katılmaz.
- Yarı yükseklik: **Δt0,5 = d·k·P^x** [K], P [W].
  - x = 0,804 (havalandırmasız), 0,715 (havalandırmalı, Ae > 1,25 m²).
  - k: pano sabiti. Ae > 1,25 m² havalandırmasız: Ae'ye bağlı eğri (log-log ara değer); havalandırmalı: Ae ve giriş açıklığı kesitine (50…700 cm²) bağlı eğri (çift doğrusal ara değer); Ae ≤ 1,25 m²: k = 3,973·(Ae/0,08)^−0,737 (eğriye uyan kuvvet yasası; iki eğri 1,25 m²'de birleşir).
  - d: yatay bölme katsayısı (Ae > 1,25 m²): havalandırmasız 1 / 1,05 / 1,15 / 1,30; havalandırmalı 1 / 1,05 / 1,10 / 1,15 (0…3 bölme). Ae ≤ 1,25 m²'de d = 1.
- Üst seviye: **Δt1,0 = c·Δt0,5**. c: Ae > 1,25 m² havalandırmasız → f = h^1,35/Ab ve kurulum türü 1…5; havalandırmalı → f ve giriş kesiti; Ae ≤ 1,25 m² → g = h/w.
- 0,75 yükseklik: Ae > 1,25 m²'de **Δt0,75 = (Δt0,5 + Δt1,0)/2** (0,5h–1,0h arası doğrusal profil); Ae ≤ 1,25 m²'de **Δt0,75 = Δt1,0**.
- İç hava sıcaklığı T = Ta + Δt; kontrol: T(kontrol seviyesi) ≤ cihaz sınırı.
- **Öneriler (ters çözüm):** seviye katsayısı m (0,5h: 1; 0,75h: (1 + c)/2 büyük panoda, c küçük panoda; 1,0h: c) ile
  - izin verilen kayıp Pizin = ((Tsınır − Ta)/(m·d·k))^(1/x);
  - yük azaltma oranı λ = √((Pizin − Psabit)/Pdeğişken) (kayıplar ∝ I²; ek satırlar ve elle girilen kayıplar sabit kabul edilir);
  - gereken Ae: k(Ae) = (Tsınır − Ta)/(m·d·P^x) eşitliğinin k eğrisi üzerinde ters çözümü (c ve d sabit tutularak, yaklaşık);
  - cebri havalandırma debisi V̇ = (P − Pizin)·3600/(ρ·cp·ΔT) [m³/h], ρ·cp = 101325/(287,05·(Ta + 273,15))·1007 J/(m³·K) (deniz seviyesi, kuru hava); ya da ≥ (P − Pizin) W soğutma cihazı.

### Kayıp güçler
- Anahtarlama cihazı: **P = Σ Ppol·(Ik/In)²** (her yüklü kutup). Yüklü kutup: 3F devre 3; tek faz KAK'lı (1P+N) 2; tek faz KAK'sız 1; ana şalter 3 (4 kutupta nötr akımı da).
  - Ppol varsayılanı: In ≤ 125 A için IEC 60898-1:2015 kutup başına en büyük güç kaybı tablosundaki **üst sınırlar** (güvenli taraf); daha büyük anma akımlarında tipik kompakt/açık tip şalter değerleri (**kabul**). Üretici verisi tabloya girilmelidir.
- Pano içi iletken / bara: **P = Σ I²·ρ20·(1 + α·(θ − 20))·L/S·kac** (Cu: ρ20 = 0,017241 Ω·mm²/m, α = 0,00393 1/K; Al: 0,028264, 0,00403). IEC 61439-1 Ek H ve Ek N'deki tablolar bu bağıntının sonuçlarıdır; burada doğrudan hesaplanır.
- Faz akımları: IL = ks·Σ(RDF·Ib) (aritmetik toplam — güvenli taraf); nötr akımı IN = √(I1² + I2² + I3² − I1·I2 − I2·I3 − I3·I1) (fazlar aynı güç katsayısında kabulü). Tali pano çıkışında da nötr akımı kaybı sayılır; nötr kendi kesitiyle (SN), paralel kabloda n·SN ile hesaplanır.
- HARMONIK satırı bilinen devrede kablo kaybı etkin akımla (Ib·√(1 + THDi²)), nötr kaybı 3'ün katı harmoniklerle ve öbür harmoniklerin faz dengesizliğiyle (IN = √(IN,dengesizlik² + IN,öbür² + (Σ I3n)²)) bulunur; giriş, bara ve tali pano çıkışında devrelerin harmonikleri toplanır (güvenli taraf). Cihaz kutup kayıpları da etkin akımla hesaplanır; harmonik nötr akımı cihazın nötr kutbuna eklenmez.
- Bara kaybı bara sıcaklığına, bara sıcaklığı iç hava sıcaklığına, o da toplam kayba bağlı olduğundan hesap yakınsayana kadar (≤ 30 adım, 0,01 K) yinelenir.

### DIN 43671 bara kontrolü
- Tablo akımı Itab: tek bara, AC ≤ 60 Hz, 35 °C ortam, 65 °C bara sıcaklığı (Δθ = 30 K), dik (kenar üstü) yerleşim; çıplak ve boyalı sütunları.
- Paralel bara katsayısı kn: 2 bara 1,7; 3 bara 2,35; 4 bara 2,9 (aralık = bara kalınlığı; **yaklaşık** oran, fiziksel üst sınırı aşamaz). Bu katsayı yalnız gösterilen Iizin ve sıcaklık tahmininde kullanılır; **yargı vermez**. Yatık yerleşim kd = 0,85 (**kabul**).
- **Birden çok bara, üretici akımı girilmemiş — üç sonuçlu yargı** (pencere, rapor, pano denetimi `PANO.ISI` aynı sonucu gösterir):
  - **Uygun:** I ≤ tek baranın akımı (Itab·kd·k2). Paketin dış yüzeyi tek baranınkinden küçük olamaz; deri/yakınlık etkisi ve akım paylaşımı kaybı eşit paylaşımın n katını aşmadıkça paket en az tek bara kadar akım taşır.
  - **Uygun değil:** I > ideal ısı dengesi üst sınırı = Itab·k2·min(n; √(n·Qn/Q1)). Qn/Q1: dış zarftan taşınım + ışınım ve aralıklardan (kısa düşey kanal) taşınımın tek baranınkine oranı; akım paylaşımı kusursuz, ek AC kaybı yok sayılır. 3 × 100×5 boyalı, 35/65 °C: 2863 A.
  - **Kontrol edilemedi:** arası. Üreticinin n baralı **toplam** akımı (35 °C ortam, 65 °C bara) "Tablo akımı elle" alanına girilince yargı o değerle verilir.
  - DIN 43671'in çok baralı sütunları programda yoktur (lisanslı metinle doğrulanmadı).
- Ortam / izin verilen sıcaklık düzeltmesi: **k2 = ((θmax − θa)/30)^(1/1,7)**; **Iizin = Itab·kn·kd·k2**.
- Sıcaklık tahmini: **Δθ = 30·(I/(Itab·kn·kd))^1,7**, θbara = θa + Δθ. Üs 1,7, doğal taşınım (h ∝ Δθ^0,25), ışınım ve direncin sıcaklıkla artışının birleşik etkisinin basitleştirilmiş eşdeğeridir (standardın düzeltme eğrisine yakın sonuç verir, birebir değildir).
- θa: baranın bulunduğu seviyedeki pano içi hava sıcaklığı (IEC TR 60890 sonucundan).

## Kabuller ve sınırlamalar
- **Eğri katsayıları (k, c) standarttaki grafiklerin yaklaşık sayısallaştırmasıdır** (okuma belirsizliği birkaç %); doğrulanmış proje hesabında standarttaki eğriden okunan değer "k elle" / "c elle" alanlarına girilmelidir. Eğri aralığı dışında sınır değeri alınır (Ae > 14 m² havalandırmasız: log-log dış değer) ve uyarı verilir. Kapalı panoda sonuç ancak eğrinin doğrusal uzantısıyla da sınırın altında kalıyorsa "uygun" olur; kalmıyorsa "kontrol edilemedi" yazılır ve girilecek alan ("c elle") belirtilir. Ae > 14 m² için de aynı kural geçerlidir: eğrinin son k değeriyle sınır aşılıyorsa sonuç "kontrol edilemedi" olur ("k elle"), aşılmıyorsa yalnız uyarı verilir.
- Yöntemin uygulama koşulları (uyarı verilir; açıklık oranı, bölme sayısı, toplam akım, bölme açıklığı ya da havalandırmalı eğri aralığı sağlanmıyorsa sonuç "uygun" olmaz, "kontrol edilemedi" yazılır; bölmeli havalandırmalı panoda açıklık koşulu "Her yatay bölmede açıklık ≥ %50" kutusuyla onaylanır; kaybı bilinmeyen kalemde de sonuç "uygun" olmaz): kayıplar pano içinde yaklaşık düzgün dağılmış; hava dolaşımı cihazlarca az engelleniyor; AC ≤ 60 Hz ya da DC; toplam besleme akımı ≤ 3150 A; büyük akımlı iletkenlerde girdap akımı kayıpları ihmal edilebilir; en çok 3 yatay bölme; havalandırmalı panoda çıkış açıklığı ≥ 1,1 × giriş; havalandırmalı ve bölmeli panoda her bölmedeki açıklık ≥ bölme yatay kesitinin %50'si.
- Havalandırmalı yöntem yalnız Ae > 1,25 m² için tanımlıdır; daha küçük panoda havalandırmasız hesaplanır (güvenli taraf, uyarılı).
- Çok hücreli sıra panolarda her hücre kendi kayıplarıyla ayrı hesaplanmalıdır (kurulum düzeni ile baş/son/orta hücre seçilir); bu sürüm bir pano kaydını tek gövde olarak ele alır.
- Kurulum türü düzenden otomatik atanır (serbest tek pano 1; duvara monte tek pano / serbest sıranın baş-son hücresi 2; duvar önü baş-son / serbest orta hücre 3; duvar önü orta hücre 4; üstü örtülü olunca bir üst tür, en çok 5). Farklıysa elle seçilir.
- IEC 61439-1 md. 10.10.4.3.1'deki "devre akımı ≤ %80 In" koşulu cihaz satırlarında denetlenir. Koşul iç hava sıcaklığını değiştirmez; bu yüzden sonuç "UYGUN" kalır, ama cümle "yalnız iç hava sıcaklığı; standarda göre hesapla doğrulama sayılmaz" diye biter, pencerede sarı görünür ve hesap raporunda uygunsuzluk sayılmayan uyarılar arasında yazılır. Anma akımı 1600 A'i aşan pano hesapla doğrulamanın kapsamı dışındadır: raporun sonucunda "kontrol edilemedi" sayılır.
- Cihaz çevre sıcaklığı sınırı (55 °C) ve izin verilen bara sıcaklığı (85 °C) **proje kabulüdür**; cihaz üreticisinin sıcaklık azaltma (derating) tabloları ve IEC 61439-1 md. 9.2 / Tablo 6 sıcaklık artışı sınırları (terminaller, mesnet malzemeleri) esas alınmalıdır.
- Güneş ışınımı, rakım (> 2000 m), cebri havalandırmalı/klimalı panoların ayrıntılı hesabı, harmonik akımların ek kayıpları ve yalnız bakır dışı bara malzemeleri kapsam dışıdır. AC direnç katsayısı kac varsayılanı 1'dir (geniş baralarda deri/yakınlık etkisi için büyütün).

## Kaynaklar (yalnız madde/numara)
- IEC TR 60890:2014 — Sıcaklık artışının hesapla doğrulama yöntemi (etkin soğutma yüzeyi, k, c, d, x).
- IEC 61439-1:2011 — md. 7.1.1 (normal çevre koşulları), md. 9.2 ve Tablo 6 (sıcaklık artışı sınırları), md. 10.10.2 (deneyle doğrulama), md. 10.10.4.2 ve 10.10.4.3 (hesapla doğrulama), Ek H ve Ek N (iletken kayıpları).
- IEC 60898-1:2015 — kutup başına en büyük güç kaybı tablosu.
- IEC 60028 / IEC 60889 — bakır/alüminyum özdirenç ve sıcaklık katsayısı.
- DIN 43671:1975 — bakır baraların sürekli akım değerleri.

## Kod / test
`src/thermal.js` (saf hesap: Ae, k, c, d, IEC TR 60890, ters çözüm, cihaz/iletken kayıpları, DIN 43671 bara, pano kayıp tablosu, yineleme), `src/ext/thermal.js` (Hesap sekmesi, PANOISI komutu, rapor bölümü), `tests/thermal.test.js` (elle hesaplanmış örnekler: küçük ve büyük pano, havalandırmalı pano, ters çözüm, kayıp tablosu, bara kontrolü, rapor bölümü).
