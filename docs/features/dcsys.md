# DC sistem hesapları: IEC 61660-1 DC kısa devre, DC ark, akü / KGK boyutlandırma, akü odası havalandırması (Dalga 3A dcsys)

Santral, trafo merkezi ve endüstriyel tesislerin DC yardımcı sistemleri (110 / 220 V akü + şarj doğrultucusu) ile KGK
(UPS) akülerinin tasarımı için dört hesap:

- **DC kısa devre akımları** — IEC 61660-1: kurşun-asit akü ve üç fazlı köprü doğrultucu katkıları (ip, tp, Ik, τ1, τ2),
  standart yaklaşım işlevi ve toplam akım (ortak dal direnciyle), Joule integrali / ısıl eşdeğer akım,
- **DC ark parlaması** — Doan yöntemi (Iarc = 0,5·Ibf, *muhafazakâr yaklaşım* etiketiyle) ve isteğe bağlı
  Stokes–Oppenlander yinelemeli ark gerilimi modeli,
- **akü boyutlandırma** — IEEE Std 485 (kurşun-asit) ve IEEE Std 1115 (Ni-Cd) görev çevrimi (duty cycle) yöntemi;
  sıcaklık, tasarım payı ve yaşlanma çarpanları; hücre sayısı ve bitiş gerilimi,
- **KGK özerkliği** — IEC 62040-3 "depolanmış enerji süresi" için tasarım tahmini (Peukert ya da sabit güç tablosu),
- **akü odası havalandırması** — IEC 62485-2: Q = 0,05·n·Igas·Crt·10⁻³ m³/h, doğal havalandırma açıklığı, güvenlik mesafesi.

<!-- geliştirici -->Kaynak: Dalga 3 planı (2026-12-02) "dcsys" birimi ve §4 madde 4–5; diğer araçlar araştırma belgesi (2026-12-01) §8.2
"IEC 61660-1 DC kısa devre + DC ark + UPS/akü".<!-- /geliştirici -->

> **Sorumluluk.** Sonuçlar tasarım yardımıdır. Standart şekillerinden okunan değerler girilmediğinde kestirim kullanılır ve
> sonuçta "yaklaşık" yazılır. Madde/şekil numaraları belirtilen baskılara göredir ve kullanıcı tarafından doğrulanmalıdır.
> Standart metinleri ve tabloları programa gömülmemiştir; yalnız yeniden türetilmiş bağıntılar ve madde numaraları vardır.
> Üretici verisi (boşalma tabloları, iç direnç, doğrultucu verisi) **kullanıcı tarafından girilir / içe aktarılır**;
> dağıtılan örnek kayıtlar kurgusaldır.

## Dosyalar

| Dosya | İçerik |
|---|---|
| `src/dc/sc61660.js` | Saf mantık: yaklaşım işlevi, akü ve doğrultucu katkıları, AC empedansı (şebeke + trafo), toplam akım, Joule integrali, eğri örnekleri |
| `src/arcflash/dcarc.js` | Saf mantık: Doan (etiketli, `src/arcflash/dguv.js dcDoan` ile tek kaynak), Stokes–Oppenlander, yöntem seçimi |
| `src/dc/battery.js` | Saf mantık: kimya profilleri (tipik), Kt işlevi (boşalma tablosu, log–log), görev çevrimi bölümleri, sıcaklık çarpanı, hücre sayısı, `sizeBattery` |
| `src/dc/ups.js` | Saf mantık: KGK özerkliği (`upsAutonomy`) ve gerekli kapasite (`upsRequired`) |
| `src/dc/ventilation.js` | Saf mantık: IEC 62485-2 havalandırma debisi, açıklık, güvenlik mesafesi |
| `src/dc/schema.js` | Katalog kaydının `dc` alt nesnesi (BATTERY / RECTIFIER): şema, normalleştirme, denetim, özet |
| `src/dc/study.js` | Proje durumu (`project.ext.dcsys`) normalleştirme, katalogdan kaynak çözümleme, `runShortCircuit`, `runBattery` |
| `src/ext/dcsys.js` | DCKISADEVRE / AKUBOYUT pencereleri, CSV, rapor bölümü, LISP işlevleri |
| `src/catalog.js` | (yüzeysel) `BATTERY`, `RECTIFIER` türleri ve `dc` alanı (`// d3a/dcsys` satırları) |
| `data/catalog/catalog-record-1.schema.json` | Kayıt şeması kopyası (yeni türler ve `dc` alanı) |
| `data/catalog/generic/dc-ornek.json` | Kurgusal örnek kayıtlar: VRLA 2 V 200 Ah, Ni-Cd 1,2 V 100 Ah, 110 V 50 A doğrultucu |
| `tests/dcsys-sc61660.test.js` | IEC 61660-1 örneği (elle hesaba ±%3), toplam akım, σ, DC ark |
| `tests/dcsys-battery.test.js` | IEEE 485 örnek görev çevrimi, Ni-Cd, Kt, hücre sayısı, havalandırma (tam eşitlik), KGK, katalog, çalışma durumu |
| `tests/dcsys-ext.test.js` | Komutlar, pencereler, kalıcılık, katalog gömme, rapor bölümü ("Yöntem: Doan"), LISP, CSV |
| `tests/dcsys-fix.test.js` | Katalog kaydının önceden dolu alanlara uygulanması, boşalma tablosu ayrıştırma ("t, I" satırları) |

`src/reports.js`, `src/elreport.js`, `src/ext-api.js` düzenlenmedi: rapor bölümü `registerReportSection` ile eklenir;
yeni kanca açılmadı.

## Komutlar

| Komut | Takma adlar | İş |
|---|---|---|
| `DCKISADEVRE` | `DCKD`, `DCSC`, `DCSHORT` | DC kısa devre ve DC ark penceresi |
| `DCKISADEVRECSV` | `DCSCCSV` | Toplam kısa devre eğrisi i(t) → CSV (`t_ms;i_A`) |
| `AKUBOYUT` | `AKÜBOYUT`, `AKUBOYUTLANDIR`, `BATTSIZE` | Akü boyutlandırma, KGK özerkliği, havalandırma penceresi |

LISP: `(vc:dcsc-ip)`, `(vc:dcsc-ik)` → A · `(vc:dcark-e)` → J/cm² · `(vc:aku-ah)` → Ah · `(vc:aku-hava)` → m³/h. Projede DC verisi girilmemişse işlevler `nil` verir, eğri CSV'si yazılmaz: penceredeki örnek değerlerin sonucu kullanılmaz.

Menü (`Hesap → DC ve akü`): "DC kısa devre (IEC 61660-1) ve DC ark", "Akü boyutlandırma, KGK özerkliği, akü odası
havalandırması". "DC kısa devre eğrisi (CSV)…" `Hesap → Sonuç listeleri (CSV / XLSX)` menüsünde ve üst çubuktaki **Dışa aktar ▾** düğmesindedir.

## Veriler ve saklama

Girdiler proje verisidir ve `.vcad` dosyasında saklanır. Çizim nesnesi
üretilmez; DXF'e yazılacak veri yoktur. Pencere açılmadan proje verisi oluşturulmaz.

```
{ version: 2, report, usedSc, usedBatt,
  sc:   { UnDC_V, Rc_ohm, Tk_s, Icu_kA, sources: [
          { id, kind: 'battery', name, on, catalogId, UnB_V, cells, Ri_mOhm, Rconn_mOhm, RB_ohm, RBL_ohm, LBBr_H, tp_s, tau1_s },
          { id, kind: 'rectifier', name, on, catalogId, UnN_V, c, f_Hz, zMode: 'network'|'direct', SkQ_MVA, RXQ, Sr_kVA, uk_pct, Pk_W,
            Rc_ohm, Xc_ohm, RN_ohm, XN_ohm, RDBr_ohm, LDBr_H, kappa, tp_s, tau1_s, tau2_s, Ilim_A },
          { id, kind: 'custom', name, on, ip_A, Ik_A, tp_s, tau1_s, tau2_s } ] },
  arc:  { on, method: 'doan'|'stokes'|'both', basis: 'Ik'|'ip'|'manual', Ibf_kA, T_s, D_mm, gap_mm, box, boxFactor, a_mm, k, thresholdCal },
  batt: { chem, Umax_V, Umin_V, n, catalogId, Cref_Ah, table: [[dk, A]], sizes: [Ah], T_C, Tt, DM, AF, periods: [{label, A, M}], random: {A, M} },
  ups:  { on, P_W, eta, t_min, chem, n, strings, C_Ah, H_h, k, AF, Tt, catalogId, useTable },
  vent: { on, n, Crt_Ah, Igas, mode: 'float'|'boost', chem } }
```

Pencereler örnek değerlerle açılır ve bunu söyler; açıp kapatmak projeye hiçbir şey yazmaz, ilk değişiklik kaydeder.
"Elektrik hesap raporuna ekle" kutusu kapalı gelir ve her pencerede yalnız o çalışma içindir (`usedSc`, `usedBatt`; `report` en az biri).
Örnek değerler değiştirilmeden rapora eklenirse bölüm bunu yazar ve sonuç "kontrol edilemedi" olur. Sürüm 1 kayıtta veri girilmişse
seçim korunur; bütün alanları örnekte kalan çalışma rapora girmez.

### Katalog (KATALOG)

İki yeni tür: **BATTERY** (Akü) ve **RECTIFIER** (Doğrultucu / şarj cihazı). Kaydın `dc` alt nesnesi
(`src/dc/schema.js`, FV kayıtlarındaki `pv` alanıyla aynı düzen):

| Tür | Alanlar |
|---|---|
| BATTERY | `chem` (PbA-V, PbA-VRLA, NiCd), `Vnom_V` (birim), `cells` (birimdeki hücre), `C_Ah`, `Crt_h`, `Vend_V`, `Vfloat_V` (hücre başına), `Ri_mOhm`, `Isc_A`, `discharge: [[dk, A]]` (Vend'e sabit akım), `power: [[dk, W/hücre]]` (Vend'e sabit güç), `life_y` |
| RECTIFIER | `Udc_V`, `Idc_A`, `Ilim_A`, `Uac_V`, `phases`, `pulses`, `eta`, `RD_mOhm`, `LD_mH`, `Sr_kVA`, `uk_pct` |

Pencerelerde katalog kaydı seçilince kayıt projeye gömülür (`.vcad` kendi başına yeterli olur) ve kaydın değerleri
**alanlara yazılır** (örnek değerlerle dolu alanların üzerine de): akü kaynağında `Ri`
(ya da `Vnom/Isc`), anma gerilimi `UnB = hücre/blok sayısı · Vnom` (doğrudan girilmiş RB silinir, RB = n·Ri + bağlantılar
yeniden hesaplanır); doğrultucuda `UnN = Uac`, `Sr`, `uk`, `RDBr = RD`, `LDBr = LD`, `Ilim`; KGK'da `C`, `H = Crt` ve kimya;
akü boyutlandırmada kimya. Kayıtta olmayan değer önceki cihazdan kalmaz: kayda ait alan boşaltılır ya da varsayılanına döner ve hesabı
eksik bırakıyorsa söylenir. "— elle —" seçilince kayıttan gelen ve değiştirilmemiş akım sınırı silinir. Kullanıcı alanları sonradan değiştirebilir. Hesap sırasında boş
bırakılan alanlar yine kayıttan tamamlanır: boşalma tablosu ve referans kapasite (Kt), sabit güç tablosu (KGK), `Vend`.

## 1. DC kısa devre — IEC 61660-1:1997

### Standart yaklaşım işlevi (§2.2, Denk. 1–2)

```
yükselme   i1(t) = ip · (1 − e^(−t/τ1)) / (1 − e^(−tp/τ1))           0 ≤ t ≤ tp
azalma     i2(t) = ip · [(1 − α) · e^(−(t − tp)/τ2) + α],  α = Ik/ip     t ≥ tp
```

### Kurşun-asit sabit akü (§2.5)

```
EB   = 1,05 · UnB                               dolu akünün açık devre gerilimi
RBBr = 0,9 · RB + RBL                           tepe değerde akü direnci %10 küçük
ipB  = EB / RBBr
IkB  = 0,95 · EB / (RBBr + 0,1 · RB)            Denk. 22 (= 0,95·EB/(RB + RBL)), arızadan 1 s sonra
1/δB = 2 / (RBBr/LBBr + 1/TB),   TB = 30 ms
tpB, τ1B : Şekil 10 (1/δB'ye göre)
τ2B  = 100 ms
```

RB: akünün toplam iç direnci = seri hücre/blok sayısı × Ri + hücre bağlantıları (ya da doğrudan girilir). RBL: akü dalı
iletkenleri, LBBr: akü dalı endüktansı.

**Şekil 10 sayısallaştırılmamıştır.** tpB / τ1B girilmezse aynı iki zaman sabitli sistemin (L/R ve TB) fiziksel modeli
kullanılır: EMK yarı kalıcı değere TB ile iner, akım L/R gecikmesiyle izler; tp bu eğrinin en büyük olduğu an (kapalı
biçim), τ1 [0, tp] aralığında yükselme işlevinin en küçük kareler uydurmasıdır. Sonuç "yaklaşık" etiketini taşır;
şekilden okunan değerler girilince doğrudan kullanılır. Model, 1/δ = 0,5…10 ms aralığında Şekil 10 ile okuma
doğruluğunda çakışır (1/δ = 1 ms: tp ≈ 3 ms, τ1 ≈ 0,5 ms; 10 ms: ≈ 25 ms, ≈ 5,3 ms).

### Üç fazlı köprü doğrultucu (§2.4)

AC tarafı empedansı ZN = RN + jXN AG tarafına indirgenir (şebeke S"kQ ile ZQ = c·Ur²/S"kQ; trafo ZT = uk·Ur²/Sr,
RT = Pk·Ur²/Sr²; isteğe bağlı komütasyon bobini) ya da doğrudan girilir.

```
ρ    = (RN + 2·RDBr/3) / XN                       (= RN/XN · (1 + 2RDBr/(3RN)))
λD   = √[(1 + (RN/XN)²) / (1 + ρ²)]               Şekil 7
IkD  = λD · (3√2/π) · c · UnN / (√3 · ZN)
φD   = arctan(1/ρ)
κD   = 1 + (2/π) · e^(−(π/3 + φD)·cot φD) · sin φD · (π/2 − arctan(LDBr/LN))   Ek A Denk. 55 (Şekil 8)
ipD  = κD · IkD
tpD  = (3κD + 6) ms                (κD ≥ 1,05, LDBr/LN ≤ 1)
     = (3κD + 6 + 4(LDBr/LN − 1)) ms (κD ≥ 1,05, LDBr/LN > 1)
τ1D  = [2 + (κD − 0,9)(2,5 + 9·LDBr/LN)] ms        (κD ≥ 1,05)
     = [0,7 + (7 − ρ)(0,1 + 0,2·LDBr/LN)] ms       (κD < 1,05; en az 0,7 ms)
τ2D  = 2·XN / (0,6·RN + 0,9·RDBr) ms               Denk. 19
```

Süreler 50 Hz içindir; başka frekansta 50/f ile ölçeklenir. LN = XN/(2πf).

- **κD:** Denk. 55 LDBr/LN'yi doğrudan içerir; şekilden okuma gerekmez. İstenirse κD elle girilir (1'den küçükse
  yok sayılır, 2'den büyükse uyarı verilir).
- **Trafo verisi:** RT ≥ ZT veren Pk (çoğunlukla W/kW karışıklığı) ve uk ≥ %100 gerekçeyle reddedilir.
- **κD < 1,05:** tepe yarı kalıcı değere göre ihmal edilir (standart tpD = Tk alır); eğri için tpD ≈ 3·τ1D ("yaklaşık").
- **Akım sınırlaması** (şarj doğrultucularında yaygın): `Ilim` yalnız yarı kalıcı akımı sınırlar; tepe değer sınırlanmaz
  (elektronik sınırlamanın gecikmesi kabulü).

### Toplam akım (§3)

Kısmi akımlar zaman işlevleri olarak toplanır; toplam eğrinin tepe değeri ve zamanı ip, tp; yarı kalıcı değer
Ik = Σ Ik,cor. Toplam için τ1, [0, tp]'de en küçük kareler uydurmasıyla; τ2, eğrinin Ik + (ip − Ik)/e değerine indiği
andan bulunur. Tek kaynakta kaynağın kendi değerleri aynen alınır.

Kaynaklar ortak bir daldan (direnç Rc) arıza yerini besliyorsa toplam akım **devre denklemiyle** bulunur. Bara gerilimi V = Rc·Σi'dir ve
her kaynak bu gerilimi kendi dalına eklenmiş Rx = V/i direnci olarak görür:

- **Tek kaynak:** Rx = Rc; Rc kaynağın dalına (RBL / RDBr) seri eklenmiş gibi hesaplanır.
- **Birden çok kaynak:** Ik için bütün kaynaklarda aynı V (ΣIk,j(V) = V/Rc); ip için her kaynağın kendi tp anındaki toplam akımla bulunan V.
  V'yi besleyemeyen kaynağın katkısı 0'dır.
- **Elle girilen kaynak:** dal direnci bilinmez; UnDC gerilimli Norton eşdeğeri i·(1 − V/UnDC) kullanılır. Akımı reaktansla sınırlı bir
  kaynakta sonuç düşük çıkabilir; pencerede ve raporda uyarı verilir (`DC.SC.RC`).

σp = Σip,cor/Σip ve σk = Ik,cor/ΣIk yalnız azalma oranı olarak gösterilir. Eski sürümdeki σ = 1/(1 + Rc·ΣI/UnDC) doğrultucuyu omik
kaynak sayıyor, akımı güvensiz tarafta düşük veriyordu (400 V köprü, ZN = 0,402 Ω, Rc = 0,1 Ω: 614,9 A yerine 828,7 A).
Yöntem, bağımsız zaman alanı devre çözümüyle (diyotlu köprü + akü) karşılaştırıldı: ρ ≤ 1 iken ip ve Ik en çok %3 düşük; ortak dal direnci
AC reaktansını aşınca (ρ > 1) standart bağıntı dirençli sınırda gerçeğin √3/2'sine iner: Ik %14'e, ip %18'e kadar düşük kalabilir ve uyarı
verilir. Kesme kapasitesi Ik ile bu payın üst ucu (elle girilen ya da birden çok kaynakta Rc = 0 toplamı) arasındaysa sonuç "kontrol edilemedi"dir (`DC.SC.ICU`, uyarı). IEC 61660-1'in ortak dal çarpanlarıyla
doğrulanmadı; birden çok kaynakta bu da uyarı olarak yazılır.

Ortak dalın endüktansı ihmal edilir; tek kaynaklı durumda kablo kaynağın kendi dalına (RBL/LBBr, RDBr/LDBr) yazılmalıdır.

Ek çıktılar: Joule integrali ∫i²dt (0…Tk, Simpson) ve ısıl eşdeğer akım Ith = √(∫i²dt / Tk) — iletken ısıl dayanımı
için; isteğe bağlı koruma cihazı DC kesme kapasitesi denetimi (Ik > Icu → hata; yalnız ip > Icu → uyarı).

Verisi eksik bir kaynak hesaba katılamıyorsa toplam yalnız bilinen katkıdır ve "≥" ile yazılır. Kesme kapasitesi "kontrol edilemedi"dir
(bilinen katkı Icu'yu tek başına aşıyorsa hata), ark enerjisi ve sınırı en az değerdir (yalnız girilen ark süresi için: gerçek akımda açma süresi başka olabilir), toplam eğri dışa aktarılmaz.

Elle kaynak (`custom`): kondansatör, DC motor ya da başka bir hesaptan gelen katkı ip, Ik, tp, τ1, τ2 olarak girilir
(IEC 61660-1'in kondansatör ve motor maddeleri bu birimde ayrıca hesaplanmaz).

## 2. DC ark parlaması

IEEE 1584-2018'de DC yöntemi yoktur.

**Doan (varsayılan, etikette yazılır):** "en büyük güç" varsayımı — ark direnci sistem direncine eşit:

```
Iarc = 0,5 · Ibf,  Parc = 0,25 · Vsys · Ibf
E [cal/cm²] = 0,01 · Vsys [V] · Iarc [A] · T [s] / D² [cm]     (açık hava; 1/(8π·4,184) ≈ 0,0095 ≈ 0,01; 1 cal = 4,184 J)
AFB : E = 1,2 cal/cm² (5,0 J/cm²) uzaklığı
```

Muhafaza içi ark için isteğe bağlı ~3 kat çarpan. Hesap ARKPARLAMA'nın DC
bara satırıyla aynıdır. Rapor ve pencere etiketi: **"Yöntem: Doan (muhafazakâr yaklaşım, Iarc = 0,5·Ibf)"**.

**Stokes–Oppenlander (isteğe bağlı):**

```
Varc = (20 + 0,534·z) · Iarc^0,12            z: elektrot aralığı [mm]
Iarc = (Vsys − Varc) / Rsys,   Rsys = Vsys / Ibf     (ikiye bölme; g(I) kesin azalan → tek kök)
açık hava:  E [J/cm²] = Parc · T / (4π D²)
muhafaza:   E [J/cm²] = k · Parc · T / (a² + D²)       a = 10 cm, k = 0,127 — DOĞRULANACAK VARSAYILAN
```

Muhafaza içi hesabında a ve k pozitif olmalıdır; boş bırakılırsa örnek değerler kullanılır ve uyarılır. "Muhafaza içi" kutusu iki yöntemde de görünür.

Bağıntı yalnız Iarc ≥ It = 10 + 0,2·z [A] için geçerlidir; altında sonuç verilmez, gerekçe yazılır.

"İkisi" seçilirse etikette Doan, karşılaştırmada Stokes–Oppenlander gösterilir. Aynı Rsys için Doan gücü her zaman
≥ Stokes gücüdür (testte denetlenir).

Ibf esası: toplam yarı kalıcı Ik (varsayılan), tepe ip (en kötü durum) ya da elle. Ark süresi T koruma cihazının açma
süresidir (kullanıcı girdisi). Kullanıcı eşiği (varsayılan 40 cal/cm²) yalnız "yaygın uygulama" uyarısıdır, standart
hükmü değildir.

## 3. Akü boyutlandırma — IEEE Std 485 / IEEE Std 1115

Görev çevrimi periyotlardan oluşur (akım Ap [A], süre Mp [dk]). Bölüm s (ilk s periyot):

```
Fs = Σ_{p=1..s} (Ap − Ap−1) · Kt(Tp,s),   A0 = 0,   Tp,s = Σ_{q=p..s} Mq
Kt(t) = Cref / I(t)                       [h] — referans hücrenin boşalma tablosundan (log–log ara değer)
FR = AR · Kt(MR)                          rastgele (çevrimin herhangi bir anındaki kısa süreli) yük
F  = max(Fs) + FR
C  = F · Tt · DM · AF                     gereken anma kapasitesi [Ah]
```

- Bölümün son periyodundan sonra akım artıyorsa o bölüm belirleyici olamaz; yine de hesaplanır ve işaretlenir.
- **Kt tablosu üretici verisidir** (katalogdaki `discharge` ya da pencereye "dk;A" satırları; ayırıcı `;`, sekme, boşluk ya da "virgül + boşluk" —
`1, 620` — olabilir, ondalık virgül desteklenir). Girilmezse kurgusal
  Peukert eğrisi I(t) = C/H · (H/t)^(1/k) kullanılır ve sonuç "kurgusal tipik eğri — ön boyutlandırma" uyarısı taşır.
  Tablo yalnız verildiği bitiş geriliminde ve süre aralığında geçerlidir; uzatılmaz. Tablodan kısa sürede ilk satırın değeri kullanılır (sonuç
  en çok, "≤"); tablodan uzun sürede sonuç en az değerdir ("≥") ve boyut önerilmez. Sistem tablonun bitiş geriliminden yüksek
  gerilim istiyorsa kapasite "≥", düşük gerilime izin veriyorsa "≤" ile yazılır; tablonun bitiş gerilimi bilinmiyorsa sonuç kontrol edilemedi. Yüksek gerilim istendiğinde pencere, tablonun geçerli olacağı en yüksek Umin değerini (n · tablo gerilimi) de yazar.
- **Tt** (sıcaklık): girilen değer tercih edilir; girilmezse tipik doğrusal katsayıyla Tt = 1/(1 − kT·(25 − T)),
  T ≥ 25 °C'de 1 (kazanç alınmaz). kT kurşun-asitte %1,1/K (10 °C'de Tt ≈ 1,20; önceki %0,8/K aküyü %5–10 küçük seçiyordu),
  Ni-Cd'de %0,6/K. Katsayılar kabuldür.
- **DM** (tasarım payı, varsayılan 1,10) ve **AF** (yaşlanma, varsayılan 1,25 — ömür sonu %80 kapasite ölçütü) proje
  kabulüdür.
- Seçilebilir boyutlar listesi verilirse gereken değerin üstündeki en küçük boyut önerilir.
- **Hücre sayısı:** n = ⌊Umax / Ucell,max⌋; bitiş gerilimi Uend = Umin/n kimyanın tipik alt sınırıyla karşılaştırılır.

IEEE 1115 (Ni-Cd) aynı bölüm yöntemini kullanır; profil (anma/bitiş gerilimleri, Peukert üssü, anma süresi C5) ve
rapor başlığı farklıdır.

Kimya profilleri (`CHEMS`) yalnız tipik değerlerdir (üretici verisi değildir).

## 4. KGK özerkliği — IEC 62040-3

IEC 62040-3 özerkliği (depolanmış enerji süresi) tanımlar ve belirtilen yükte deneyle doğrulanmasını ister; burada
tasarım tahmini yapılır:

```
Pdc = P / ηinv
Idc = Pdc / (n · Uort),   Uort = (Unom + Uend)/2 hücre başına
Peukert:   t = H · (Cet / (Idc·H))^k,   Cet = C · dizi / (AF · Tt)
Gerekli:   C = Idc · H · (t/H)^(1/k) · AF · Tt / dizi
Tablo:     W/hücre = Pdc · AF · Tt / (n · dizi)  →  süre (log–log ara değer, sabit güç tablosu)
```

Katalog kaydında sabit güç tablosu (`power`) varsa tablo yolu kullanılır (tercih edilen); Peukert kısa sürelerde
(< 5 dk) güvenilir değildir ve uyarılır. İstenen özerklik sağlanmıyorsa hata bulgusu verilir.
Sabit güç tablosu uzatılmaz: hücre gücü tablonun son değerinden küçükse süre "≥ son süre"dir ve daha uzun istek "kontrol edilemedi" olur;
ilk değerinden büyükse süre ilk süreden kısadır.

## 5. Akü odası havalandırması — IEC 62485-2

```
Q = v · q · s · n · Igas · Crt · 10⁻³  [m³/h]
  v = (100 − 4)/4 = 24    (hidrojeni %4 alt patlama sınırının altına seyreltme)
  q = 0,42·10⁻³ m³/Ah     (1 Ah'de açığa çıkan hidrojen)
  s = 5                   (güvenlik çarpanı)
  → v·q·s = 0,0504 ≈ 0,05:   Q = 0,05 · n · Igas · Crt · 10⁻³
Igas = I(tampon|hızlı şarj) · fg · fs   [mA/Ah]
A = 28 · Q  [cm²]                       doğal havalandırma giriş/çıkış açıklığı
d = 28,8 · ∛Igas · ∛Crt  [mm]           akü yakınında güvenlik mesafesi
```

Varsayılan 0,05 standarttaki yuvarlanmış katsayıdır ; `exact` seçeneğiyle
0,0504 kullanılabilir. Igas doğrudan ya da I·fg·fs olarak girilir; girilmezse kimya profilinin **tipik** değeri
kullanılır ve "standart tablosundan doğrulayın" uyarısı verilir. n ve Crt boş bırakılırsa akü boyutlandırmasından
(hücre sayısı, seçilen / gereken kapasite) alınır.

## Doğrulama (testler)

- **IEC 61660-1 örneği** (`tests/dcsys-sc61660.test.js`): 220 V akü (RB = 40 mΩ, RBL = 10 mΩ, LBBr = 100 µH,
  Şekil 10 değerleri girdi) + 400 V AC beslemeli doğrultucu (RN = 4 mΩ, XN = 16 mΩ, RDBr = 3 mΩ). Elle hesaplanan
  ipB = 5021,7 A, IkB = 4389,0 A, λD = 0,96515, IkD = 20 076 A, κD = 1,4013, ipD = 28 133 A, tpD = 10,204 ms,
  τ1D = 3,253 ms, τ2D = 6,275 ms değerlerine ±%0,05. Toplam tepe, bağımsız kaba süperpozisyon taramasına
  ±%0,5. Bu örnek IEC 61660-3 tarzında **kendi örneğimizdir**; resmî örnek dosyaları depoya konmamıştır (Dalga 3 planı
  §4 madde 5).
- **IEEE 485 örneği** (`tests/dcsys-battery.test.js`): kurgusal Kt tablosuyla üç periyotlu görev çevrimi + rastgele yük;
  bölümler elle hesapla aynı (S3 = 214,658 Ah), C = 339,83 Ah → listeden 400 Ah (aynı kategori).
- **Havalandırma:** Q, elle hesaplanan 0,05·104·1·200·10⁻³ = 1,04 m³/h'e tam eşit.
- **DC ark:** rapor ve pencere etiketinde "Yöntem: Doan" yazılı.

## Sınırlar ve kabuller

- Akü: girilen Tt, pay ve yaşlanma çarpanları pozitif olmalı; negatif rastgele yük reddedilir.
- Girdi denetimi: akımı girilip süresi girilmeyen periyot ya da rastgele yük, sıfır / negatif DM, AF, Tt ve anma gerilimine ulaşan hücre bitiş gerilimi hesabı durdurur (periyot sessizce atlanmaz).
- λD ve κD Ek A denklemleriyle hesaplanır; Şekil 10 sayısallaştırılmamıştır: akü tpB/τ1B fiziksel modelle,
  κD < 1,05 için tpD ≈ 3·τ1D ile kestirilir; şekilden okunan değerler girilince doğrudan kullanılır.
- Kondansatör ve DC motor katkıları hesaplanmaz (elle kaynak olarak girilir). Ağ topolojisi (DC dağıtım ağacı) yoktur:
  tek arıza yeri, isteğe bağlı tek ortak dal.
- Ortak dal direnci bara gerilimi denklemiyle hesaba katılır (elle girilen kaynakta Norton eşdeğeri); ortak dal endüktansı ihmal edilir.
- DC ark: Doan açık hava içindir (muhafaza çarpanı isteğe bağlı); Stokes–Oppenlander muhafaza katsayıları doğrulanacak
  varsayılandır. Ark süresi kullanıcı girdisidir (TCC bağlantısı yoktur).
- Akü: sıcaklık çarpanı tipik katsayıyla kestirilir (−5 °C altında uyarı verilir, üretici Tt değeri girilmelidir); IEEE 485/1115 tabloları ve üretici Kt verisi kullanıcı tarafından
  girilmelidir. Kurgusal Peukert eğrisi yalnız ön boyutlandırma içindir.
- KGK: ortalama boşalma gerilimi kabulü; evirici verimi sabit; şarj/boşalma çevrimi ve sıcaklık profili yoktur.
- Havalandırma: zorlamalı havalandırma kanal / fan seçimi ve hidrojen dedektörü yerleşimi yapılmaz.
- Kural paketi (MESAJLAR) eklenmedi; bulgular pencerede ve raporda listelenir.
