# Dinamik motor hızlanması ve gerilim dalgalanması / flicker (Dalga 3B motordyn)

Statik motor kalkışının ([motorstart](motorstart.md), Dalga 2e-5) devamıdır. Kalkan motorun **hızlanması zaman içinde**
benzetilir: hareket denklemi dördüncü mertebe Runge–Kutta ile çözülür, motorun o anki hat empedansıyla ağ her adımda yük
akışıyla yeniden çözülür ve **hız, akım, moment, motor ucu ve bara gerilimi zaman serileri** ile **hızlanma süresi** elde
edilir. Ardından bu seriler (ve el ile girilen dalgalı yükler) **IEC 61000-3-3 analitik yöntemiyle Pst / Plt**,
IEC TR 61000-3-7 toplama yasası ve emisyon payıyla değerlendirilir.

<!-- geliştirici -->Kaynak: Dalga 3 planı (`docs/arastirma/2026-12-02-dalga-3-plani.md`) motordyn birimi; "Diğer araçlar" araştırma belgesi
§8.2 "Dinamik motor hızlanması", §8.3 "Gerilim dalgalanması / flicker".<!-- /geliştirici --> Standart metni ve tablo / eğri değerleri
kopyalanmamıştır; formüller yeniden yazılmış, yalnız madde ve standart numaraları verilmiştir. Örnek veriler kurgusaldır.

## Dosyalar

| Dosya | İçerik |
|---|---|
| `src/net/motordyn.js` | Saf mantık: ayarlar, eşdeğer devre (tek / çift kafes), çift kafes uydurma, üretici eğrisi modeli, yük momenti, yol vericiler (`lineState`), RK4 benzetimi (`simulateStart`), ağ modelinde etüt (`runDynamicStart`), doğrulama yardımcıları (`accelIntegral`, `klossAccelTime`), seyreltme, CSV |
| `src/net/flicker.js` | Saf mantık: tf, Pst, Plt, izin verilen dmax, d parametreleri (dmax, dc, Tmax), toplama yasası, emisyon payı, etüt (`runFlicker`), CSV |
| `src/net/motorstart.js` | Genişletme: `msPrepare` (statik ve dinamik etüdün ortak hazırlığı), `transientSources` (jeneratör x′d arkasında E′), `nodeVolt`, `busVolt`, `dipOf` dışa açıldı — davranış değişmedi |
| `src/ext/motordyn.js` | DINAMIKKALKIS ve FLICKER sekmeleri, CSV, elektrik raporu bölümleri, kural paketi `motordyn`, sağlayıcı, LISP |
| `src/ext/motorstart.js` | MOTORKALKIS sekmesine "Dinamik kalkış" ve "Flicker" düğmeleri |
| `src/ext-api.js` | `// ---- d3b/motordyn ----` bloğu: `registerMotorDynProvider`, `motorDynResult` |
| `tests/motordyn.test.js` | Kapalı biçim (Kloss) ve sayısal integral doğrulamaları, uydurma, eğri modeli, yol vericiler, durma, ağ modeli (çökme statikle aynı, Y-bus çözücü, jeneratör) |
| `tests/motordyn-fix.test.js` | İnceleme düzeltmeleri: SS rampasında yanlış durma kararı, tMax'ta tAcc varken zaman aşımı |
| `tests/flicker.test.js` | Pst örneği (elle hesap), ters hesap, Plt, toplama yasası, emisyon payı, d parametreleri, etüt |
| `tests/motordyn-ext.test.js` | Komutlar, sekmeler, kalıcılık, CSV, rapor, kural bulguları, sağlayıcı, LISP |

## Komutlar

| Komut | Diğer adlar | İşlev |
|---|---|---|
| `DINAMIKKALKIS` | `DİNAMİKKALKIŞ`, `DINAMIKKALKIŞ`, `DİNAMİKKALKIS`, `MOTORHIZLANMA`, `MOTORDYN` | "Dinamik kalkış" sekmesini açar ve hesaplar (etüt ayarlarını projede oluşturur) |
| `DINAMIKKALKISCSV` | `DİNAMİKKALKIŞCSV`, `MOTORDYNCSV` | Özet ve motor başına zaman serisini (seyreltilmiş, ≤ 500 nokta) CSV olarak kaydeder |
| `FLICKER` | `FLIKER`, `KIRPISMA`, `KIRPIŞMA` | "Flicker" sekmesini açar ve hesaplar |
| `FLICKERCSV` | `KIRPISMACSV`, `KIRPIŞMACSV` | Flicker sonucunu CSV olarak kaydeder |

**Hesap → Motor ve sürücü** menüsünde "Dinamik motor kalkışı (hızlanma, zaman serisi)" ve "Gerilim dalgalanması / flicker
(Pst, Plt)", **Hesap → Sonuç listeleri (CSV / XLSX)** menüsünde iki CSV öğesi vardır. LISP: `(vc:motordyn-time "ADP/1")` hızlanma süresi [s],
`(vc:flicker-pst)` ve `(vc:flicker-plt)` toplam Pst / Plt.

### Dinamik kalkış sekmesi

- **Ayarlar**: işletme modu, RK4 adımı `dt` ve en uzun benzetim süresi, son hız oranı n/ns (hızlanma süresi bu hıza ulaşma
  anıdır; varsayılan 0,95) ve sonrasında benzetilecek süre (kararlı gerilim değişimi dc için), ağ yeniden çözüm eşiği,
  şebeke frekansı, girilmemiş veriler için varsayılan H, T_LR/Tn, Tmax/Tn, sN, varsayılan yük momenti, YD / AT geçiş hızları,
  yumuşak yol verici u0 ve rampa süresi, frekans çevirici rampa süresi ve moment sınırı.
- **Motorlar**: etüde dahil etme, model (otomatik / çift kafes / eğri / devre), J, anma hızı nN, T_LR/Tn, Tmax/Tn, yük momenti
  türü ve t0 / tn, izin verilen kilitli rotor süresi, saatteki kalkış sayısı ve şekil faktörü F (flicker için),
  YD / AT geçiş süresi (zaman rölesi; boşsa yalnız geçiş hızı).
  Kalkış yöntemi, kst, cos φst, oto-trafo kademesi, yumuşak yol verici akım sınırı MOTORKALKIS sekmesindeki (pano satırı) değerlerdir.
- **Sonuç**: motor başına hızlanma süresi, durum (tamamlandı / durdu / dönmüyor / zaman aşımı / yakınsamadı), kalkış anında
  motor ucu çökmesi, en düşük uç gerilimi, tepe akım ve olaylar (YD geçişi, köprüleme, son hız); seçilen motorun grafiği
  (n/ns, I/I_tepe, U/Un, Tm/3Tn, TL/3Tn) ve bara tablosu (Sk, önce, kalkış anı çökme, en büyük çökme, son gerilim).

### Flicker sekmesi

- **Ayarlar**: gözlem süresi Tp (600 s), toplama üssü α, varsayılan F ve saatteki değişim sayısı, ODN (PCC) barası
  (boş: en büyük Sk'lı bara — kaynağa en yakın), sınırlar, "dinamik kalkış sonuçlarını ekle", "Pst: en kötü 10 dk aralığı",
  IEC TR 61000-3-7 emisyon payı (OG / YG, aktarım katsayısı T, tesis gücü Si, toplam güç St).
- **El ile girilen dalgalı yükler**: ad, d [%], F, saatteki sayı, dc [%], Tmax [s].
- **Sonuç**: kaynak başına tf, Pst (ortalama ve en kötü 10 dk), Plt, izin verilen d, sınır denetimi; toplam Pst / Plt ve
  emisyon payı.

## Veriler ve saklama

- `project.ext.motordyn` (`normalizeMdSettings`): `{version, mode, dt, tMax, tAfter, endFrac, netTol, f, H, tlr, tk, sN, poles,
  load: {type, t0, tn, k?, points?}, ydSwitch, atSwitch, ssU0, ssRamp, vfdRamp, vfdT, keys: [], motors: {anahtar: {...}}, report}`.
  Motor verisi (`normalizeMotorDyn`, yalnız girilen alanlar): `J, H, tk, tlr, nN, sN, poles, model, load (kısmi), curve:
  [{n, T, I?, cos?}], ckt: {R1, X1, Xm, Ro, Xo, Ri, Xi} (Ω, faz başına Y eşdeğeri), tlrMax, perHour, F, endFrac, ydSwitch,
  atSwitch, ydTime, atTime, ssU0, ssRamp, vfdRamp, vfdT, on`.
- `project.ext.flicker` (`normalizeFlkSettings`): `{version, Tp, alpha, worst, useDyn, pcc, F, perHour, limits: {pst, plt,
  dc, dmax, tmax}, sources: [{name, d, F, perHour, dc, tmax}], plan: {on, level, T, Si, St}, report}`.
- İkisi de .vcad "panels" ve tarayıcı proje kaydında saklanır; okuma (`mdRead`, `flkRead`) veriyi oluşturmaz, yalnız sekme
  açılınca oluşur. Çizim nesnesi üretilmez; DXF'e yazılmaz.

## Model ve formüller

### Hareket denklemi

    J·dω/dt = Tm(s, U) − TL(ω),   s = 1 − ω/ωs,   ωs = 2π·f/p   (p: kutup çifti; nN'den p = ⌊1,005·60f/nN⌋)

Sabit adımlı RK4; adım boyunca ağın Thevenin eşdeğeri sabit tutulur. ω = 0'da net ivme negatifse ω = 0 kalır (koparma).
Etiket hızı kutup sayısıyla bağdaşmıyorsa (senkron hız yazılmış ya da kayma > % 20) nN kullanılmaz, varsayılan sN alınır ve
kabul listesinde bildirilir. Son hız min(endFrac, 1 − 1,5·sN)·ns'dir (VFD: min(endFrac, 1 − sN)): anma kayması % 3,3'ten
büyük küçük motorlar anma yükünde 0,95·ns'ye çıkamadığı için "durdu" sayılmaz. Bu hız iki adım arasında doğrusal ara değerle bulunur. Hız 2 s boyunca 0,2 % ns'den fazla artmazsa
"durdu" (ω ≈ 0 ise "dönmüyor"); yumuşak yol vericide rampa sürerken (t < tr) bu 2 s'lik pencere işlemez, rampa
bitiminden itibaren sayılır (motor rampanın sonlarında kopabilir). Yıldız-üçgen ve oto-trafoda geçiş süresi girilmişse
pencere o andan başlar; girilmemişse azaltılmış gerilimde duran motor kendiliğinden tam gerilime geçmez, sonuç "dönmüyor" / "durdu" olur. En uzun süre (`tMax`) son hıza ulaşılmadan aşılırsa "zaman aşımı";
son hıza ulaşılmış ama ek izleme süresi bu sınırı aşıyorsa sonuç yine "tamamlandı" sayılır.

### Motor momenti

- **Eşdeğer devre** (faz başına Y eşdeğeri, IEC 60034-28'deki parametre tanımlarıyla uyumlu klasik T devresi):
  Z(s) = R1 + jX1 + [jXm ∥ ((Ro/s + jXo) ∥ (Ri/s + jXi))]; hava aralığı gücü Pag = m·Σ|Ik|²·Rk/s, Tm = Pag/ωs.
  İç kafes verilmezse tek kafes, Xm verilmezse mıknatıslanma kolu yoktur. R1 = 0 ve Xm yokken
  Tm = 2·Tk/(s/sk + sk/s), Tk = 3U²/(2ωsXo), sk = Ro/Xo (Kloss biçimi).
- **Çift kafes uydurma** (birim değer, taban Zb = Un²/S_giriş): R1 + jX1 = Z_LR − Zp(1) koşuluyla s = 1'de
  Z(1) = Z_LR **tam** (Z_LR statik kalkıştaki Un²/S_LR, açısı arccos cos φst). Kalan beş parametre (Xm, Ro, Xo, Ri, Xi)
  logaritmik Levenberg–Marquardt ile T(sN) = Tn, T(1) = tLR·Tn, Tmax = tk·Tn, Q(sN) = sin φn hedeflerine uydurulur
  (T/Tn = Pag·(1 − sN)/(η·cos φn)). Klasik çift kafes yüksek tk / tLR / kst birleşimlerinde etiket noktalarının hepsini aynı anda
  sağlayamayabilir; bu nedenle moment, ln s'de doğrusal bir düzeltme çarpanı k(s) ile etiket noktalarına (sN, sk, 1) tam
  oturtulur; empedans ve akım devreden gelir. Uyum hatası (anma momenti, kilitli rotor momenti, anma reaktif gücü) %12'yi
  aşarsa uyarı verilir — veri tutarsız olabilir (ör. tLR ≤ kst·cos φst·(1 − sN)/(η·cos φn) olmalıdır).
- **Üretici eğrisi**: noktalar {n/ns, T/Tn, I/In, cos φ}; T ∝ (U/Un)², I ∝ U/Un. I veya cos φ verilmezse kst → 1 (nN) → 0,3 (ns)
  ve cos φst → cos φn → 0,15 doğrusal kabul edilir (bulguda belirtilir).

Tüm modellerde moment U²'yle orantılıdır (doğrusal devre). s = 1'deki empedans statik kalkışla aynı olduğundan **kalkış
anındaki gerilim çökmesi statik kalkışla birebir aynıdır** (motor ucu ve tüm baralar, DOL ve YD, şebeke ve jeneratör).

### Yük momenti ve atalet

    TL(ω) = Tn·[t0 + (tn − t0)·(ω/ωn)^k]    k: sabit 0, doğrusal 1, karesel (fan, santrifüj pompa) 2;  ya da {n/ns, T/Tn} eğrisi

J [kg·m²] motor + mile indirgenmiş yük ataletidir (yük tarafı J_yük·(n_yük/n_motor)²). Girilmemişse J = 2·H·S_giriş/ωs²
(H varsayılan 0,5 s — kabul bulgusu).

### Ağ gerilimi U(t)

Her adımda motorun hat eşdeğeri yük akışına konur (sabit empedans; çevirici için sabit güç), ağ `LF_SOLVERS` içinden seçili
çözücüyle (geri/ileri süpürme ya da <!-- geliştirici -->Dalga 2e-3 <!-- /geliştirici -->Y-bus + seyrek LU) çözülür. Hat empedansı son çözümden bağıl toleranstan (`netTol`)
(varsayılan 0,5 %) az değiştiyse yeniden çözülmez. Adım içinde (RK4 ara noktaları) uç gerilimi son çözümden türetilen
Thevenin eşdeğeriyle hesaplanır: |E| = |U_uç|·|1 + Z_th/Z_hat| (Z_th: kaynak iç empedansı + kaynaktan uca ağaç yolu), U = |E|·|Z_hat|/|Z_hat + Z_th|; çözüm anlarında yük akışıyla aynıdır. Diğer yükler yük akışı modelindedir;
kalkış öncesi durumda kalkan motor devre dışıdır (statikle aynı). Jeneratör, kalkış öncesi durumdan türetilen x′d
arkasındaki sabit E′ ile modellenir (AVR / hız regülatörü yok).

### Yol verme

| Yöntem | Hat eşdeğeri | Motor gerilimi / moment | Geçiş |
|---|---|---|---|
| DOL | Z(s) | U | — |
| YD (3F) | 3·Z(s) | sargı U/√3 → moment 1/3, hat akımı 1/3 | n ≥ 0,80·ns (geçiş hızı ayarı; yıldızda motor genellikle anma hızının %75–85’inde dengelenir; bazı üreticiler geçiş için en az %85 ister, öyleyse değeri 0,85 girin), girilmişse geçiş süresi (zaman rölesi; hangisi önce olursa). Süre girilmemişse ve motor yıldızda geçiş hızına ulaşamazsa üçgene geçilmez: motor kalkmaz; açık geçiş ölü zamanı ve geçiş darbesi modellenmez |
| AT | Z(s)/a² | a·U | n ≥ geçiş hızı ayarı·ns ya da girilmiş geçiş süresi (YD ile aynı kural); oto-trafo kaçak empedansı ihmal |
| SS | Z(s)/u | u·U; u = min(rampa u0 → 1 (tr s), akım sınırı k·In'yi sağlayan u) | u = 1 olunca köprüleme |
| VFD | sabit güç P = Tm·ω/(η·0,97), cos φ = satırdaki giriş cos φ (yoksa vfdCos) | Tm = min(vfdT·Tn, TL + J·ωn/tr); ağ gerilimi momenti etkilemez | son hızda Tm = TL |

### Gerilim dalgalanması / flicker (IEC 61000-3-3, IEC TR 61000-3-7)

    tf = 2,3·(F·dmax)^3,2  [s]        Pst = (Σ tf / Tp)^(1/3,2)        Plt = (Σ_{i=1..12} Pst_i³ / 12)^(1/3)

- dmax [% Un], F şekil faktörü (basamak 1; rampa ve motor kalkışı biçimleri için standardın şekil faktörü eğrilerinden
  kullanıcı okur — eğri değerleri kopyalanmadı, varsayılan 1 güvenli taraftadır).
- Saatte N değişim: Tp = 600 s'de ortalama N/6 değişim (en kötü aralık seçeneğinde ⌈N/6⌉). Plt için 2 saatteki 2N değişim 12
  aralığa olabildiğince eşit dağıtılır.
- Seyrek olay (10 dk'da ortalama < 1): Pst olayın bulunduğu aralık için n = 1 ile hesaplanır (ortalama sayı Pst'yi düşük
  gösterirdi: saatte 1 kalkışta ~%43). Plt'de de 2 saatte en az bir olay sayılır.
- Girilmeyen dc / Tmax bilinmez: sonuç **kontrol edilemedi** olur (0 yazılırsa değerdir). Yalnız dmax sınırlıyorsa sağlanmış sayılır:
  dmax ≤ dc sınırı ya da dmax ≤ %3,3.
- Tamamlanmayan kalkışta (zaman aşımı, durma) son gerilim kalıcı değildir: dc bilinmez, sonuç "uygun" olamaz; kesin aşım aşım olarak kalır.
- İzin verilen dmax (ters hesap): dmax = [Pst_sınır^3,2·Tp/(n·2,3)]^(1/3,2)/F.
- Dinamik kalkış satırlarında d parametreleri ODN barasının zaman serisinden okunur (IEC 61000-3-3 tanımları): d(t) =
  U_önce − U(t) [% Un]; dmax = en büyük |d(t)|; dc = |U_önce − U_son|; Tmax = d(t) > %3,3 olan toplam süre.
- Sınır başlangıç değerleri (IEC 61000-3-3, ≤ 16 A cihazlar; ≤ 75 A koşullu bağlantı IEC 61000-3-11): Pst ≤ 1,0;
  Plt ≤ 0,65; dc ≤ %3,3; dmax ≤ %4; Tmax ≤ 500 ms. Tesis etüdünde kullanıcı eşiğidir.
- Toplama (IEC TR 61000-3-7 genel toplama yasası): P = (Σ P_i^α)^(1/α), α = 3 varsayılan (1: kesin eşzamanlı, 2: eşzamanlı
  rastgele, 4: kesin eşzamansız).
- Emisyon payı (aşama 2): G = (L_OG^α − T^α·L_YG^α)^(1/α), E_i = G·(S_i/S_t)^(1/α); gösterge planlama seviyeleri OG Pst 0,9 /
  Plt 0,7, YG Pst 0,8 / Plt 0,6.
- Doğrusal yaklaşık gerilim değişimi: d ≈ 100·(R·ΔP + X·ΔQ)/U² (`dFromPower`).

Örnek (testte elle hesap): dmax = %3, F = 1, saatte 10 kalkış → tf = 2,3·3^3,2 = 77,35 s; 10 dk'da 10/6 kalkış →
Σtf = 128,9 s; Pst = (128,9/600)^(1/3,2) ≈ 0,618 (en kötü 10 dk, 2 kalkış: ≈ 0,655).

## Kural paketi `motordyn`

| Kod | Önem | Bulgular |
|---|---|---|
| `MD.KALKIS` | hata | Kalkamama, hızın durması, zaman aşımı, yakınsamama, kaynak yok |
| `MD.SURE` | uyarı | Hızlanma ≥ izin verilen kilitli rotor süresi; süre statik tst'nin 1,2 katından uzun |
| `MD.VERI` | bilgi | Varsayılan değerler, model uyumu, bilinmeyen veri, sınırlar, jeneratör / evirici kabulleri |
| `FLK.PST` | uyarı | Pst tek kaynak, toplam ya da planlama sınırını aşıyor |
| `FLK.PLT` | uyarı | Plt tek kaynak, toplam ya da planlama sınırını aşıyor |
| `FLK.D` | uyarı | dmax, dc ya da Tmax sınırı aşılıyor |

Paket yalnız kullanıcı ilgili sekmeyi açmışsa bulgu üretir; bulgular
pano / devre başvurusu taşır.

## Doğrulama (testler)

- Sert şebeke, tek kafes (R1 = 0, Xm yok), TL = 0: hızlanma süresi Kloss kapalı biçimi
  t = J·ωs/(2Tk)·[(1 − s_e²)/(2sk) + sk·ln(1/s_e)] ile ±%1 (fiilen ‰ altında).
- Sert şebeke, uydurulmuş çift kafes ve üretici eğrisi, karesel yük: süre ∫₀^ωe J/(Tm − TL) dω (Simpson) ile ±%1.
- Ağ modelinde kalkış anı çökmesi statik kalkışla (motor ucu ve baralar, DOL / YD, şebeke ve jeneratör) 1e-9 içinde aynı.
- Her adımda çözüm ile eşikli çözüm ve süpürme ile Y-bus çözücüsü aynı süreyi verir.
- Pst örneği (dmax %3, saatte 10 kalkış) elle hesaplanan değere eşit; toplama yasası ve emisyon payı elle hesapla aynı.

## Varsayımlar ve sınırlar

- Yarı kararlı (fazör) benzetimdir: stator / rotor akı geçici olayları, DC bileşen, ilk tepe akımı, YD açık geçiş darbesi ve
  oto-trafo geçişindeki geçici olaylar modellenmez. Yalnız kalkan motor dinamiktir; çalışan diğer motorların hız düşmesi
  ve yeniden hızlanması (grup yeniden kalkışı) yoktur — diğer yükler yük akışı modelinde kalır.
- Dengeli üç faz kabulü (motor ucu fazlar arası ortalaması); tek fazlı motorlar aynı denklemle tek faz olarak alınır.
- Jeneratörde AVR ve hız regülatörü yoktur (E′ sabit); frekans 50 / 60 Hz sabit. Evirici beslemeli kaynakta akım sınırı yok.
- Çift kafes uydurma klasik devre yapısıyla sınırlıdır; moment düzeltmesi etiket noktalarını korur ama ara bölgedeki eğri
  biçimi gerçek motordan farklı olabilir — kritik etütte üretici moment / akım eğrisini ya da devre parametrelerini girin.
- Frekans çevirici modeli basittir (moment sınırı içinde sabit ivme, sabit güç faktörü); harmonikler HARMONIK etüdündedir.
- Flicker analitik yöntemi değişimler arası süre ≥ 1 s ve Pst ≈ 1 civarı için geçerlidir; sık / düzensiz dalgalanmada
  flickermetre (IEC 61000-4-15) benzetimi gerekir. Şekil faktörü kullanıcı verisidir.
- Atalet, yük momenti, T_LR/Tn, Tmax/Tn, nN, izin verilen kilitli rotor süresi üretici / proses verisidir; girilmeyenler
  proje kabulü olarak işaretlenir. Eşikler kullanıcı parametresidir.
