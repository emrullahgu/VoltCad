# Yük akışı: faz bazında, karmaşık; fazörsel ΔU, R(θ), kompanzasyon (Dalga 2c-5)

Ağ modeli (`src/net/model.js`) ve seçilen işletme modu (`src/net/opmodes.js`) üzerinde dengesiz, faz bazında
(L1, L2, L3, N) karmaşık yük akışı yapar. Sonuçlar:

- her bara ve yük için faz gerilimleri (genlik ve açı), işletme gerilimi (Uop %), gerilim dengesizliği (VUF),
- her dal için faz akımları ve **nötr akımı**, aktif / reaktif güç akışı, kayıplar,
- **fazörsel ΔU** ile mevcut yaklaşık formülün yan yana gösterimi,
- kompanzasyonun bara ve kaynak cos φ'sine, akımlara ve kayıplara etkisi,
- KAYIPRAPOR için yük akışı akımları (`registerLossLoadSource`).

Kaynak: SIMARIS/EPLAN araştırma belgesi §2 S3, S4, S14 ve §5.2 satır 2c-5.

## Dosyalar

| Dosya | İçerik |
|---|---|
| `src/net/loadflow.js` | Saf mantık: ayarlar, iletken / kaynak empedansı, çözücü (`solveLoadFlow`), sonuç türetme (`summarize`), ağ modelinden kurulum (`buildLfNetwork`), mod + kompanzasyon ile tam çalıştırma (`runLoadFlow`), KAYIPRAPOR bağdaştırıcısı (`lossAdapter`), CSV |
| `src/net/cmatrix.js` | Karmaşık sayı, simetrili bileşenler, küçük karmaşık matris (Gauss eleme, ters) |
| `src/ext/loadflow.js` | YUKAKISI sekmesi, CSV, elektrik raporu bölümü, KAYIPRAPOR akım kaynağı, sağlayıcı, LISP |
| `src/ext-api.js` | `// ---- d2y/loadflow ----` bloğu: `registerLoadFlowProvider`, `loadFlowResult` |
| `tests/loadflow.test.js` | Elle hesap, düğüm (nodal) çözümü, IEEE tarzı fider, model / mod / kompanzasyon / kayıp bağlantısı |
| `tests/loadflow-ext.test.js` | Komutlar, sekme, kalıcılık, CSV, rapor, KAYIPRAPOR, LISP |

## Komutlar

| Komut | Diğer adlar | İşlev |
|---|---|---|
| `YUKAKISI` | `YÜKAKIŞI`, `YUKAKIS`, `YÜKAKIŞ`, `LOADFLOW`, `POWERFLOW` | Sağ paneldeki "Yük akışı" sekmesini açar ve hesaplar |
| `YUKAKISICSV` | `YÜKAKIŞICSV`, `LOADFLOWCSV` | Sonuçları CSV (noktalı virgül, ondalık virgül) olarak kaydeder |

Hesap menüsünde "Yük akışı (faz bazında, fazörsel ΔU)" (şeritte Hesap → Ağ hesapları), Hesap → Sonuç listeleri (CSV / XLSX)
menüsünde ve üst çubuktaki "Dışa aktar ▾" düğmesinde "Yük akışı sonuçları (CSV)…" öğesi vardır. LISP: `(vc:loadflow-du)` en büyük yük ΔU'sunu [%], `(vc:loadflow-bus "ADP-A")` bara faz gerilimlerini
`(U1 U2 U3)` [V] döndürür.

### Sekme

- **Ayarlar**: işletme modu (boş: ağ modelinin etkin modu), ΔU için iletken sıcaklığı θ (varsayılan 55 °C), kesme koşulu
  sıcaklığı (varsayılan 80 °C; bilgi, dal sonuçlarında `Rcut`), R20 kaynağı (IEC 60228 tablosu ya da ρ20/S), ΔU referansı,
  varsayılan ve devre türüne göre yük modeli, kaynak gerilimi Uop %, trafo kademesi %, bara gerilim bandı, eşzamanlılık
  (ks), "KAYIPRAPOR akımlarını yük akışından al", "Elektrik hesap raporuna ekle". Kaynak başına Uop ve kademe ayrı girilebilir.
- **Kompanzasyon (bara)**: bara, kip (otomatik: hedef cos φ2; sabit: Qc kvar), kurulu güç (boş: gereken güç yuvarlanır),
  kademe sayısı ve deseni (1:1, 1:2:2, 1:2:4).
- **Sonuç**: yakınsama, toplamlar, bulgular; kaynaklar; bara gerilimleri (faz-nötr, ∠°, ΔU max, Σ%e PANO, VUF); yükler
  (faz, model, U, ΔU fazör, ΔU yaklaşık, Σ%e PANO, sınır); dallar (I1/I2/I3, IN, P, Q, kayıp, ΔU fazör / yaklaşık);
  kompanzasyon etkisi (cos φ önce/sonra, Imax önce → sonra, h_r).

## Nerede saklanır

Ayarlar proje eklenti verisindedir (`project.ext.loadflow`): `.vcad` ve tarayıcı proje kaydıyla saklanır. DXF'e yazılmaz
(çizim nesnesi üretmez). Kaynak, kuplaj ve işletme modları ISLETMEMODU / AGMODELI verisidir (`.vcad`).
Devre ve pano verisi pano cetvelinden (`panel.js`), kablo R20 / X değerleri katalogdan (`cableCatalogId`) okunur.

## Model

### Ağ

- Düğümler: kaynaklar, baralar (pano) ve yükler (devreler) — netgraph / ağ modeli kimlikleri (`TR`, `P:ADP-A`, `C:ADP-A/1`…).
- Dallar: kaynak girişi, tali pano beslemesi, kuplaj, devre. Bir dal yalnız moddaki tüm şalterleri kapalıysa hesaba girer.
- Empedans:
  - kök pano girişi (proje kaynağından): kök panonun besleme kablosu (`pn.feeder`),
  - tali pano beslemesi: tali panonun besleme kablosu, reaktans tali panonun `x` alanı,
  - devre: devre satırının kablosu (L, S, malzeme, paralel sayısı `n`, nötr kesiti `SN`), reaktans panonun `x` alanı,
  - kuplaj ve ek kaynak girişi: empedanssız (sayısal taban 1e-9 Ω).

### Kaynaklar (c = 1; IEC 60909 düzeltme katsayıları yük akışında uygulanmaz)

| Tür | EMK (faz-nötr) | İç empedans |
|---|---|---|
| Şebeke (AG) | Un/√3 · Uop | ZQ = Un²/S"kQ, XQ = ZQ/√(1 + (R/X)²) (S"kQ yoksa ideal) |
| OG + trafo / trafo | Ur/√3 · Uop · (1 + kademe) | ZT = uk·Ur²/Sr, RT = Pk·Ur²/Sr², XT = √(ZT² − RT²) (+ ZQ, AG'ye indirgenmiş) — IEC 60076-1:2011 3.6, 3.7.1 |
| Jeneratör, KGK, FV, depolama | Ur/√3 · Uop | 0 — kararlı halde AVR / evirici uç gerilimini tutar |

FV ve depolama eviricisi yalnız adada başka kaynak (şebeke, trafo, jeneratör, KGK) yoksa gerilim kaynağıdır. Başka kaynak varsa şebekeyi izler ve üretimi 0
alınır: besleme hatları gece de bütün yükü taşır (sonuçta bilgi olarak yazılır). BOYUTLANDIR bu akımı kullanır. Üretimli ve şarjlı durumlar GESBAGLANTI'dadır.

Trafo faz başına ayrık empedansla modellenir (Dyn bağlantıda sıfır bileşen empedansı ≈ pozitif bileşen kabulü). Pk
girilmemişse RT = 0, Pk tutarsızsa (RT > ZT) RT = ZT alınır ve bilgi bulgusu yazılır. Evirici kaynaklarda faz akımı
`Ilimit·Ir`'yi aşarsa hata bulgusu verilir (Ilimit ürün varsayılanıdır, standart değeri değildir).

### İletkenler

- R(θ) = R20·[1 + α20·(θ − 20)], α20: Cu 0,00393 1/K (IEC 60028), Al 0,00403 1/K (IEC 60889).
- R20 önceliği: katalog kaydı `R20_ohm_km` → IEC 60228:2004 Tablo 1–2 sınıf 1/2 en büyük DC direnç (Cu / Al;
  jenerik katalogla aynı değerler) → ρ20/S.
- Reaktans: katalog `X_ohm_km` → pano `x` alanı (Ω/km) → 0,08 Ω/km.
- Paralel kablolar birleşik (R/n, X/n). Nötr iletken kesiti `SN` (yoksa faz kesiti).
- Karşılıklı endüktans (Carson matrisi) ve PE / toprak dönüş yolu ihmal edilir; faz iletkenleri pozitif bileşen R, X ile,
  nötr kendi R'si ve aynı x′ ile modellenir. Bu, AG kablolarında dengeli durumda kesin, dengesizlikte yaklaşık sonuç verir.

### Yükler

- Güç: devre gücü (çizimde yük sembolü varsa ΣGUC, yoksa cetvel P; ikisi farklıysa büyüğü ve bir uyarı); motorlarda Pel = P/η (`panel.js electricalP`).
  Q = P·tan φ (endüktif).
- Bağlantı: 1F devre faz-nötr (L1/L2/L3; faz atanmamışsa L1 kabulü ve bilgi bulgusu), 3F devre **üçgen eşdeğeri**
  (faz çiftleri başına S/3; nötr akımı çekmez, dengesiz gerilimde ΣI = 0 korunur).
- Modeller (ZIP): sabit güç `I = conj(S/U)`, sabit akım `|I| = |S|/Un, ∠I = ∠U − φ`, sabit empedans `I = U·conj(S)/Un²`.
  Varsayılan sabit güç; devre türüne göre ya da devre satırında (P, I, Z) değiştirilebilir.
- Anma gerilimi: 1F için pano `U1` (230 V), 3F için bara Un (400 V).

### Eşzamanlılık (ks)

PANO ile aynı tasarım kabulü: devreler tam yükte hesaplanır; pano eşzamanlılık katsayısı ks o panonun **giriş dalı**
akımına (yük kaynaklı kısmına) uygulanır ve iç içe panolarda çarpılarak yukarı taşınır. Bu kabul Kirchhoff akım yasasını
bilinçli olarak bozar (giriş akımı devre akımlarının toplamından küçüktür); sonuç her elemanın tasarım tepe akımıdır.
Kapalı kuplajdan karşı baraya geçen akım, besleyen panonun devresi sayılmaz: karşı panonun kendi ks'si uygulanmıştır,
besleyen panonun ks'siyle ikinci kez çarpılmaz (bir trafo devre dışıyken öbürünün yükü az görünmez).
Kondansatör akımları ve göz dalı düzeltme akımları ks ile çarpılmaz. "Eşzamanlılık" ayarı kapatılırsa tüm akımlar gerçek
toplamdır (KCL tam).

## Yöntem

1. Mod topolojisi (`topology`) ile kapalı dallar ve enerjili düğümler belirlenir.
2. Tüm kaynaklardan aynı anda genişlik öncelikli arama ile ağaç kurulur; ağaç dışında kalan kapalı dallar **göz dalı**dır
   (ring, kapalı kuplaj, paralel kaynak).
3. İterasyon (varsayılan en çok 60):
   - yük akımları o anki gerilimle hesaplanır,
   - **geri süpürme**: dal akımları alt ağaçtan toplanır (ks bara girişinde),
   - **ileri süpürme**: kaynakta V = E − Zs·I, Vn = 0 (yıldız noktası topraklı); dalda V = Vüst − Z·I (faz), Vn = Vn,üst − Zn·In,
   - göz dalları: dal akımı J iki uca eşit ve ters enjeksiyon olarak verilir; uyumsuzluk m = Va − Vb − Zdal·J ile
     J ← J + Zbp⁻¹·m. Zbp (kırılma noktası empedans matrisi) iki ucun köke kadar ortak olmayan yol empedanslarının toplamıdır;
     farklı köklerde ideal EMK'lar ortak referanstır. Faz ve nötr için ayrı matris kullanılır.
   - yakınsama: en büyük gerilim değişimi ve göz uyumsuzluğu < tol·E (tol varsayılan 1e-7).
   Yöntem literatürde "compensation-based" süpürme olarak bilinir (Shirmohammadi vd., 1988); kod sıfırdan yazılmıştır.
4. Sonuçlar türetilir: S = Σ V·conj(I) (dört iletken), kayıp = Σ |I|²·Z, kaynak iç kaybı = EMK gücü − uç gücü.

### Gerilim düşümü

Her devre ucundaki gerilim düşümü (ΔU, %) üç yolla yan yana gösterilir: fazörsel hesap, yaklaşık bağıntı ve pano cetvelindeki gerilim düşümü.

- **Fazörsel**: ΔU% = 100·(|U_ref| − |U|)/U0, her faz ayrı (U0: anma faz-nötr gerilimi; 3F yükte faz-faz gerilimleri ve
  √3·U0 kullanılır, en büyük değer gösterilir). Nötr kayması nedeniyle yüksüz fazda ΔU negatif olabilir (gerilim yükselir).
- **Referans**: `lv` kaynak AG uçları (varsayılan; PANO cetvelindeki "kaynaktan Σ%e" ile aynı başlangıç), `mv` kaynak boşta EMK'sı
  (trafo iç düşümü dahil), `nominal` anma gerilimi.
- **Yaklaşık (aynı akımla)**: her dalda <!-- geliştirici -->calc.js biçimi <!-- /geliştirici -->3F √3·I·(R cos φ + X sin φ)/U, 1F 2·I·(R cos φ + X sin φ)/U0;
  aynı R(θ), X ve yük akışı akımıyla. Yüke kadar dallar boyunca toplanır. Fark doğrusallaştırma ve dengesizlikten gelir.
- **Σ%e PANO**: pano cetvelindeki değer (k = 56 m/(Ω·mm²), ks dahil, x′ pano alanı). Fark ayrıca iletken sıcaklığı ve
  modelden gelir.
- Σ%e sınırı (`rowLimits`) fazörsel ΔU ile karşılaştırılır; aşımda uyarı verilir.

### Kompanzasyon

- Kayıt başına bara: otomatik kipte önce kompanzasyonsuz yük akışı yapılır, baraya giren P, Q okunur.
  Qgerek = Q1 − P·tan φ2 (= P·(tan φ1 − tan φ2), `compensation.js requiredQc`).
- Aynı barada (ya da onun beslediği baralarda) birden çok grup varsa önce sabit gruplar, sonra en alttaki baradan başlayarak otomatik gruplar
  hesaplanır: otomatik grubun Qgerek değeri = Q1 − P·tan φ2 − Σ(öbür grupların devredeki gücü). Sabit grup açığı kapatıyorsa otomatik kademe devreye girmez.
- Sonuçta baranın reaktif gücü eksiye düşüyorsa "aşırı kompanzasyon" uyarısı pencerede, raporda ve CSV'de yazılır. Sabit grubun Qc değeri
  girilmemişse grup hesaba katılmaz ve "kontrol edilemedi" bulgusu verilir.
- Kurulu güç verilmemişse Qgerek yuvarlama adımına (varsayılan 2,5 kvar) yukarı yuvarlanır ve desene göre kademelere
  bölünür (`stepPlan`). Devreye alınan güç, Qgerek'i aşmayan en büyük birim kat (aşırı kompanzasyon önlenir).
- Kondansatör üçgen bağlı **sabit empedans** yüktür (Q ∝ U²), eşzamanlılıkla çarpılmaz.
- Kompanzasyonlu ikinci yük akışı yapılır; bara cos φ (önce/sonra), giriş akımı, kaynak cos φ ve dal kayıpları raporlanır.
- Paralel rezonans: h_r ≈ √(Sk/Qc), Sk = U²/|Zth| (kaynak + besleme yolu empedansı). 5, 7, 11, 13. harmoniklerin ±%10
  yakınında rezonans uyarısı verilir.

### Bulgular

Bildirilenler: yakınsamama, çözülemeyen ağ, kaynaksız ada, düşük / yüksek bara gerilimi (varsayılan bant %90…%110), gerilim düşümü sınırı, kaynak aşırı yükü (S > Sr ya da en yüklü fazda I > Ir; yüklenme % en yüklü fazınkidir, dengeli yükte toplamla aynıdır), 0 ya da negatif kaynak gerilimi, evirici sınırı, kompanzasyon barası ve rezonansı, empedansı bilinmeyen kablo, varsayılan faz, eksik kaynak verisi; ayrıca modun paralel / kilit hataları.

Boyu ya da kesiti girilmemiş kablo çözümde sıfır empedans alınır; arkasındaki yüklerde ΔU "≥" ile gösterilir ve aşım yoksa sonuç "kontrol edilemedi" olur. Yazılmış 0 m bilinen değerdir.
Aynı kural kısa devrede (`cableMissing`, `circuitCableMissing`), BOYUTLANDIR ölçüt 3'te, motor kalkışında ve GESBAGLANTI'da geçerlidir
(`src/net/eksikboy.js`).

## KAYIPRAPOR bağlantısı

<!-- geliştirici -->`registerLossLoadSource` ile kayıtlıdır <!-- /geliştirici -->("KAYIPRAPOR akımlarını yük akışından al" açıkken ve yük akışı yakınsadığında):

- devre: 3F → [I1, I2, I3] (nötr akımı varsa 4. öğe), 1F → [Ifaz, In],
- tali pano besleme satırı ve pano girişi → [I1, I2, I3, In] (4 iletken kaybı),
- trafo yükü: proje kaynağının |S| [kVA].

Modelde olmayan satır için `null` döner ve kayıp raporu devre Ib'sine düşer; enerjisiz devre sıfır akımlıdır. Kayıp raporu
akım kaynağını "yük akışı (mod, θ, ks) — RDF ve trafo eşzamanlılık katsayısı uygulanmaz" olarak yazar.

- **RDF ve trafo ks**: yük akışı akımları zaten eşzamanlılık (pano ks) içerir; bu kaynak etkinken KAYIPRAPOR'un "Devre
  yükleme katsayısı (RDF)" ve (kaynak |S| verildiğinde) "Trafo yükü eşzamanlılık katsayısı" alanları **uygulanmaz**. Bu
  alanların etkili olması için YUKAKISI sekmesinde "KAYIPRAPOR akımlarını yük akışından al" kapatılır.
- **Eski proje uyumu**: YUKAKISI hiç kullanılmamışsa ve KAYIPRAPOR'da RDF ya da trafo ks
  1'den farklı girilmişse, seçenek kapalı başlar (mevcut kayıp toplamları değişmez); sekme ilk açıldığında seçenek kapalı olarak kaydedilir ve kullanıcı isterse açar.
- Sekme açıkken ağ modeli, pano cetveli, yük sembolü ya da ayar değişirse (geri al / yinele dahil) sonucun üstünde "Bu sonuç eski" yazar; "Yeniden hesapla" düğmesi yeniler. Motor kalkışı, dinamik kalkış, flicker, dengesiz akış, ağ harmoniği, GESBAGLANTI ve ARKPARLAMA (düğmesi "Yenile") sekmelerinde de aynıdır. Elektrik sembolü olmayan blok (kapı, pencere, mobilya) sonucu eskitmez.
- Yük akışı verisi yalnız YUKAKISI sekmesi açıldığında oluşturulur. Elektrik hesap raporundaki "Yük akışı" bölümü de yalnız bu durumda (ve "Elektrik hesap
  raporuna ekle" açıkken) eklenir. Kutu yeni çalışmada kapalı gelir; motor kalkışı, dinamik kalkış, flicker, dengesiz akış, ağ harmoniği ve GES bağlantısı da böyledir.

## Diğer birimler için arayüz

`ext-api.js`: `registerLoadFlowProvider((opts) => sonuç | null)` ve `loadFlowResult({mode?, settings?})`. YUKAKISI eklentisi
bir sağlayıcı kaydeder; boyutlandırma (2c-8) ve ağ şeması etiketleri sonuç nesnesini (`S.nodes`, `S.branches`, `S.loads`,
`S.sources`, `issues`) buradan okuyabilir. Dal sonuçlarında `meta.Rcut` kesme koşulu sıcaklığındaki direnci verir.

## Doğrulama

<!-- geliştirici -->`tests/loadflow.test.js`:<!-- /geliştirici -->

1. **Dengeli 3F sabit empedans yük**: V = E·ZY/(ZY + Zk) kapalı biçimiyle 1e-6 göreli uyum; nötr akımı 0; kayıp 3·|I|²·R.
2. **1F sabit güç yük**: E − (Zf + Zn)·conj(S/U) − U kalıntısı < 1e-5 V; tüketilen P, Q = anma; nötr akımı = faz akımı;
   güç dengesi Pkaynak = Pyük + Pkayıp.
3. <!-- geliştirici -->**Nötr akımı**: üç faza 4 / 2 / 1 kW (eşit cos φ) → In = |Ia + Ib + Ic| = `losses.js neutralCurrent`.<!-- /geliştirici -->
4. **Zayıf gözlü ağ** (S–A–B halkası, B'de yük): bağımsız düğüm (nodal) Y matrisi çözümüyle 1e-7 göreli uyum; göz dalı
   akımı (VA − VB)/Z3.
5. **Paralel kaynak dolaşımı**: farklı EMK'lı iki kaynak, yüksüz → I = (E1 − E2)/(Z1 + Z2).
6. <!-- geliştirici -->**IEEE tarzı düzgün yüklü radyal fider** (10 eşit bölüm, her düğümde eşit yük; **kurgusal veri**): doğrusal (sabit
   empedans) yükte zincir Y matrisi çözümüyle 1e-8 uyum; uç noktada yaklaşık formül toplamı fazörsel ΔU ile %3 içinde.
   IEEE PES test fiderlerinin (ör. 4 düğümlü) kendisi, Carson matrisi ve OG trafo verisi gerektirdiği için kopyalanmadı;
   ileride pandapower / OpenDSS ile çapraz test (tools/validate) önerilir.<!-- /geliştirici -->
7. Sabit güç / akım / empedans modellerinin gerilim düşükken sıralaması (Pz < Pi < Pp), sabit akımda açı.
8. <!-- geliştirici -->ks'nin bara girişine uygulanması (panel.js ile aynı), kapatıldığında KCL.<!-- /geliştirici -->
9. Yakınsamama bulgusu (güç aktarım sınırının üstünde yük). Yakınsamayan ya da kaynak gerilimi 0 / negatif çıkan çözümde gerilim ve yüklenme yargısı verilmez; pencere ve CSV "kontrol edilemedi" yazar.
10. Kurgusal bina (tests/netmodel-fixtures.js): normal mod, kuplaj modu (TR2 devre dışı), paralel trafolar (göz),
    kademe / Uop / θ etkisi, kompanzasyon (cos φ yükselir, akım ve kayıp azalır, Q ∝ U²), ΔU sınırı ve kaynak aşırı yükü
    bulguları, KAYIPRAPOR bağlantısı.

## Varsayımlar ve sınırlar

- Kararlı hal, temel frekans (50 Hz); harmonikler ve motor kalkışı hesaba katılmaz (harmonik: HARMONIK, kalkış: MOTORKALKIS).
- Kaynak EMK'ları aynı fazda (senkron) kabul edilir; paralel trafolarda farklı kademe dolaşım akımı üretir.
- Jeneratör / evirici gerilim ayarlı ideal kaynaktır; reaktif güç sınırı ve PV-bara davranışı modellenmez.
- Faz iletkenleri arası karşılıklı empedans, PE / toprak dönüş yolu, CEP dışındaki nötr-PE bağlantıları ve kablo kapasitansı
  ihmal edilir. Çok kaynaklı ağlarda nötrler kaynakta topraklı (Vn = 0) kabul edilir.
- Bara kanalı ([busbar.md](busbar.md)) tek dal olarak hesaba girer; kanal boyunca dağıtık yük ve segment ks yoktur.
- 3F yükler üçgen eşdeğeridir; yıldız bağlı nötrlü 3F yük (ör. faz başına farklı 1F yük grubu) ayrı 1F devreler olarak girilmelidir.
- Eşzamanlılık KCL'yi bilinçli olarak bozar; kayıplar tasarım tepe yükündedir (yıllık enerji için KAYIPRAPOR LLF kullanır).
- Kompanzasyon kademe seçimi Qgerek'i aşmayan en büyük birim kattır; gerçek reaktif güç rölesi davranışı (gecikme, histerezis,
  C/k ayarı) modellenmez. Rezonans uyarısı yaklaşık bağıntıdır; filtre seçimi ölçüme dayanmalıdır.
- Varsayılan değerler (θ = 55 °C, x′ = 0,08 Ω/km, gerilim bandı %90…%110, yuvarlama 2,5 kvar) değiştirilebilir proje
  kabulleridir, standart hükmü değildir. Yönetmelik ΔU sınırları <!-- geliştirici -->panel.js'teki <!-- /geliştirici -->pano alanlarından okunur.
