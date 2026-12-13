# Diğer Mühendislik Araçlarının Mantığını VoltCAD'e Taşıma: Kapsam, Köprüler ve Dalga 2e

**Tarih:** 2026-12-01 · **Dal:** `dalga-1` (salt okunur tarama) · **Lisans bağlamı:** VoltCAD GPL-3.0-or-later (`LICENSE`, `package.json`)

**Önceki belgeler (tekrarlanmaz, yalnız fark yazılır):**
- `docs/arastirma/2026-11-28-ozellik-bosluk-analizi-ve-acik-kaynak-arastirmasi.md`: genel CAD yol haritası (IFC, SWEEP, Dalga 3).
- `docs/arastirma/2026-11-30-simaris-eplan-entegrasyonu.md`: **Dalga 2c** (2c-1…2c-14: ağ modeli, işletme modları, yük akışı, IEC 60909 genişletmesi, TCC, boyutlandırma, kayıplar, IEC 81346, çapraz referans, klemens/kablo, raporlar, pano yerleşimi) ve EPLAN maddeleri E1…E22, P1…P8, S1…S27.
- `docs/arastirma/2026-11-30-dialux-relux-entegrasyonu.md`: **Dalga 2d** (aydınlatma, `src/light/sky.js` güneş konumu, radyozite worker).

**Bu belgenin yöntemi.** Sahibi, mühendislerin kullandığı diğer araçları listeledi ve bunların *mantığının* VoltCAD'e girmesini istedi. Tescilli araçların işlevleri yalnız kamuya açık yardım ve ürün belgelerinden öğrenildi. Uygulama standartlara dayanır. Arayüzde ürün adı, marka veya tescilli veri kullanılmaz. Beş alan raporu yazıldı, sonra bir eleştirmen formülleri, lisansları ve çakışmaları denetledi. Eleştirmenin düzeltmeleri bu belgeye işlendi; düzeltilen yerler **[Düzeltme]** ile işaretli.

**Depo gerçekliği (dalga-1).** `src/net/` içinde yalnız `model.js`, `opmodes.js`, `sources.js` var. `harmonics.js` 820 satır (tek PCC), `mvprot.js` 704 satır (IEC 60255-151), `sc60909.js` 96 satır (yalnız Ik3/Ik1min), `earthgrid.js` 374 satır (IEEE 80), `lightning.js` ve `src/ext/lightning.js` (IEC 62305-3, 62305-2 izi) mevcut. Ark parlaması, DC kısa devre, FV, PLC, hak ediş, talep katsayısı ve çakışma denetimi kodu **yok**.

---

## 1. Özet: araç başına karar

| Araç | Karar | Neden (tek satır) |
|---|---|---|
| ETAP | **Kısmen girer + köprü** | Ark parlaması, ağ harmoniği, motor kalkışı, GES bağlantısı tasarım işidir → girer. Geçici kararlılık, EMT, OPF, güvenilirlik ayrı ürün → OpenDSS/pandapower/DGS dışa aktarımı. |
| DIgSILENT PowerFactory | **Köprü (çoğunlukla)** | İletim/dağıtım planlama ve dinamik simülasyon ürünüdür. Yalnız dengesiz yük akışı ve OLTC (aşamalı) girer; gerisi DGS ve açık biçimle devredilir. |
| Ecodial (EcoStruxure Power Design) | **Girer (çoğu 2c'de)** | "Hesaptan tek hat" ve 4 ölçütlü kablo boyutlandırma VoltCAD'in tam alanıdır; büyük kısmı 2c-8 ve S21'de planlı. |
| Caneco BT | **Girer (çoğu 2c'de)** | Ecodial ile aynı; NF C 15-100 yalnız parametre profili olarak (Türkiye için düşük öncelik). |
| AutoCAD Electrical | **Girer (%80'i 2c/3/4'te)** | Kumanda şeması CAD'i; yalnız satır referanslı numaralama, merdiven düzeni, tablodan PLC paftası ve ayak izi eşlemesi fark. JIC/NFPA kütüphanesi yapılmaz. |
| SEE Electrical | **Girer (çoğu planlı)** | İşlevleri EPLAN planıyla örtüşüyor; tek yeni iş proje veritabanını tablo görünümünde toplu düzenleme (VERITABLO). |
| Revit MEP | **Köprü + seçili mantık** | BIM yazım platformu ayrı kategori. Talep katsayısı kuralları, 3B tava ağı, IFC altlık/dışa aktarma, elektrik odaklı çakışma ve BCF girer; RVT okunmaz. |
| Navisworks (çakışma) | **Kısmi** | Yalnız elektrik odaklı çakışma testi + BCF; federasyon, 4D/5D kapsam dışı. |
| PVsyst | **Köprü + ön fizibilite** | Elektrik paketi (string, DC koruma, yerleşim, tek hat) girer; bankaya sunulabilir verim, P90 Monte Carlo, bifacial ayrı kategori → 3B sahne/CSV dışa aktarımı. |
| PV*SOL | **Köprü + ön fizibilite** | PVsyst ile aynı; öz tüketim/BESS saatlik bilançosu (yalnız kWh) girer, finans girmez. |
| TIA Portal | **Köprü** | PLC IDE'si ayrı kategori. Atama listesi, adresleme, kart sayfaları ve tag tablosu XML/CSV dışa aktarımı girer; Openness API çağrılmaz. |
| CODESYS / Machine Expert | **Köprü** | PLCopen XML (tc6_0201 ve IEC 61131-10) global değişken listesiyle. |
| WinCC / Ignition | **Köprü** | SCADA runtime ayrı kategori. Tag/alarm listeleri, isteğe bağlı OPC UA NodeSet, UID'li SVG mimik dışa aktarımı. |
| ST yorumlayıcı / PLC simülatörü | **Kapsam dışı** | Gerçek PLC davranışını temsil etmez, bakım yükü sonsuzdur. Yerine şema düzeyinde röle mantık simülasyonu (schemnet üzerinde). |
| Excel (metraj, cetvel, kablo hesabı) | **Girer (çoğu var)** | boqcost/panel/ampacity mevcut; XLSX gidiş-dönüş 2c-12/E17'de. Yeni: formüllü XLSX çıktısı, PDF/XLSX fiyat listesi içe aktarma. |
| Excel (hak ediş) | **Kısmen girer** | Miktar ve dönem motoru çizime bağlıdır → girer. Yasal kesinti, fiyat farkı, kesin hesap → kullanıcı şablonu, mevzuat yorumu yapılmaz. |
| MATLAB/Simulink | **Kapsam dışı + köprü** | Zaman domeni sistem simülasyonu; MATPOWER case / pandapower JSON dışa aktarımı yeterli. |
| PSIM / LTspice | **Kapsam dışı + köprü** | SPICE netlist dışa aktarımı, kendi lineer MNA frekans taraması; isteğe bağlı ngspice-WASM eklentisi (düşük öncelik). |
| Altium / KiCad / Proteus | **Kapsam dışı** | PCB ve MCU eş-simülasyonu farklı ürün kategorisi; yalnız KiCad sembol/BOM içe aktarımı (düşük öncelik). |

**Bir cümleyle:** VoltCAD bir *elektrik tasarım CAD'i ve sürekli durum hesap aracı* olarak kalmalı. Tasarım aşamasındaki her hesap (ark, harmonik, motor kalkışı, GES elektrik paketi, PLC atama, metraj/hak ediş) içeri alınmalı. Dinamik simülasyon, SCADA runtime, PLC IDE'si, PCB ve bankaya sunulabilir verim simülasyonu açık biçimlerle dış araçlara devredilmeli.

---

## 2. Güç sistemleri analizi (ETAP / PowerFactory / Ecodial / Caneco)

### 2.1 Fark tablosu

"2c'de" = Dalga 2c planında zaten var; ayrıntısı burada tekrarlanmaz. "Var" = dalga-1'de kodu var.

| Yetenek | Araç(lar) | VoltCAD durumu | Karar | Efor (g) |
|---|---|---|---|---|
| Yük akışı, dengeli/radyal, faz bazında | Hepsi | **2c'de** (2c-5 `loadflow.js`) | — | — |
| Kısa devre IEC 60909 genişletmesi | Hepsi | **2c'de** (2c-6) | TR 50480 seçeneği eklenir | +1 |
| TCC, seçicilik | Hepsi | **2c'de** (2c-7) | — | — |
| Kablo boyutlandırma 4 ölçüt | Ecodial, Caneco | **2c'de** (2c-8) | `normProfile` parametresi eklenir | +1 |
| Kayıplar, trafo/jeneratör seçimi | ETAP, Ecodial | **2c'de** (2c-9) | — | — |
| OG röle koordinasyonu IEC 60255-151 | ETAP Star, PF | **Var** (`mvprot.js`) + 2c-14 | Arıza akımını 2c-6'dan almak, 67/67N | +3 |
| Hesaptan otomatik tek hat | Ecodial, Caneco | **Plan** (S21, Dalga 3) | Ark/harmonik görünüm katmanları + iki yönlü eşleme | +5 |
| **Ark parlaması IEEE 1584-2018** | ETAP, PF | **Yok** | **Girer (2e-1)** | 12 |
| **Ark etiketi (NFPA 70E 130.5(H)) + DGUV-I 203-077 + IEC TR 61641 kuralı** | ETAP, PF | **Yok** | **Girer (2e-2)** | 6 |
| **Ağ çapında harmonik yük akışı, frekans taraması** | ETAP, PF | Kısmi (tek PCC) | **Girer (2e-4)** | 7 |
| **Harmonik filtre tasarımı + IEEE 18 görev kontrolü** | ETAP, PF | Kısmi (`compensation.js detuned`) | **Girer (2e-4)** | 3 |
| **IEC TR 61000-3-6 emisyon tahsisi** | PF | Kısmi (`iecAlpha`) | **Girer (2e-4)** | 2 |
| **Statik motor kalkışı (ağ çapında)** | ETAP, PF, Ecodial | Kısmi (yalnız jeneratör `voltageDip`) | **Girer (2e-5)** | 5 |
| **GES/BESS bağlantı ön değerlendirmesi** | PF, ETAP | Yok (yalnız `pv`/`storage` kaynak türü) | **Girer (2e-10)** | 6 |
| **Seyrek çözücü + Worker + doğrulama koşumu** | İç motorlar | Kısmi (Worker altyapısı) | **Girer (2e-3)** | 8 |
| Dengesiz 3 faz BFS/NR, Carson/Kron, IEEE 4/13/34 | PF, ETAP | 2c-5'in alt kümesi planlı | **Dalga 3, aşamalı** | 20–25 |
| π hat, bağlantı grubu, OLTC/regülatör | PF, ETAP | Kısmi (`transformerZ` pozitif bileşen) | Dalga 3 (dengesiz akışla) | 6 |
| EN 50522 dokunma gerilimi, EPR | ETAP Ground Grid | Kısmi (IEEE 80 var) | Dalga 3 | 4 |
| IEC 61660-1 DC kısa devre + DC ark | ETAP, PF | Yok | Dalga 3 (UPS/akü ile birlikte) | 6 |
| Dinamik motor hızlanması (tek makine ODE) | ETAP, PF | Yok | Dalga 3 | 6 |
| Harici motor köprüsü (child_process OpenDSS/pandapower) | — | Yok | Dalga 3 (dışa aktarım 2e-3'te) | 4 |
| Geçici kararlılık, EMT, OPF, SAIDI | PF, ETAP | Yok | **Kapsam dışı** | 0 |

### 2.2 Yalnız yeni olanların ayrıntısı

#### 2.2.1 Ark parlaması (IEEE 1584-2018) — 2e-1

**Yöntem.** IEEE 1584-2018 ampirik modeli 208 V–15 kV, 3 faz AC için geçerlidir (https://standards.ieee.org/ieee/1584/5802/).
1. Iarc, 600 V, 2700 V ve 14 300 V ara değerlerinde hesaplanır ve Voc'a göre ara değerlenir.
2. İkinci senaryo: Iarc_min = Iarc·(1 − 0,5·VarCf).
3. Her senaryoda ark süresi T, üst koruma cihazının TCC'sinden t(Iarc) olarak okunur (2c-7 `src/tcc/` ve `mvprot.relayTime`).
4. Elektrot düzeni (VCB, VCBB, HCB, VOA, HOA), aralık G, çalışma mesafesi D ve muhafaza düzeltmesi CF ile E [J/cm²] bulunur.
5. Ark parlaması sınırı (AFB) E = 5,0 J/cm² (1,2 cal/cm²) eşiğinden bulunur. İki senaryonun büyüğü alınır.

Geçerlilik: AG Ibf 0,5–106 kA, OG 0,2–65 kA, D ≥ 305 mm. Muhafaza boyutu sınırları (en çok 1244,6 mm) dışında **etiket üretilmez**, kural bulgusu verilir.

**Dosyalar.** `src/arcflash/ieee1584.js` (saf fonksiyonlar `iarc`, `incidentEnergy`, `afb`, `enclosureCF`), katsayılar `data/arcflash/ieee1584-2018.json`, `src/arcflash/study.js` (her bara × her işletme modu, zarf), komut ARKPARLAMA, `tests/arcflash.test.js`. Kaynak olarak MIT lisanslı `LiaungYip/arcflash` atıfla JS'e taşınır.

**Kurallar.**
- T > 2 s ise uyarı ve kullanıcı onaylı kesme seçeneği. Bu, IEEE 1584 rehberindeki bir **mühendislik kararıdır**, zorunlu hüküm değildir.
- **[Düzeltme]** "E > 40 cal/cm² ise enerjili çalışma yasak" kuralı NFPA 70E'nin güncel baskılarında bağlayıcı değildir. Kural motorunda "yaygın uygulama / kullanıcı eşiği" olarak etiketlenir, standart atfı verilmez.

**Doğrulama.** IEEE 1584 Annex D1/D2 ara ve son değerleri, IEEE Dataport hesaplayıcı vakaları (https://ieee-dataport.org/open-access/arc-flash-ie-and-iarc-calculators), tolerans %0,1. arcflash projesinin bulduğu gibi resmî hesaplayıcıda da hata olabilir (sürüm 2.6.6); tek oracle sayılmaz.

**[Düzeltme] Efor.** Alan raporu "easy, 8 g" diyordu. 2c-6 ve 2c-7 henüz yok; işletme modu zarfı, CF ve sorumluluk akışı eklenince gerçekçi tahmin 12–15 g. "easy" etiketi kaldırıldı. Etiket ayrı birimde (2e-2).

#### 2.2.2 Etiket, DGUV ve iç ark kuralı — 2e-2

- **NFPA 70E etiketi.** 130.5(G) olay enerjisi analizi uygulanır. **[Düzeltme]** 130.5(H)'ye göre etiket ya "çalışma mesafesindeki olay enerjisi" ya "KKD kategorisi" taşır, ikisini birden taşımaz. NFPA 70E, olay enerjisi yöntemi ile kategori (tablo, 130.7(C)(15)) yönteminin aynı ekipmanda birlikte kullanılmasına izin vermez. Bu yüzden **E'den kategori türetilmez**; VoltCAD etikette yalnız E ve AFB yazar. Tablo yöntemi telifli olduğu ve hesap yapılmayan durumlar için olduğu için uygulanmaz.
- Etiket bloğu `VC_ARK_ETIKET` (ANSI Z535.4 düzeni, TR/EN), `fields.js` alanlarına bağlı, PUBLISH ile toplu A6/A7 PDF. Zorunlu alanlar: hesap tarihi, VoltCAD sürümü, işletme modu, açma süresi kaynağı, sorumlu mühendis.
- **DGUV-I 203-077 (2020).** AG'de beklenen ark enerjisi W_LB, kutu testi sınıfı APC 1/APC 2 (IEC 61482-1-2; 400 V, 30 mm, ~4 kA/500 ms ve ~7 kA/500 ms) ile karşılaştırılır. Formüller DGUV PDF'inden yeniden yazılır, Excel aracı kopyalanmaz (https://publikationen.dguv.de/widgets/pdf/download/article/786). Türkiye'deki KKD sertifikasyonu EN 61482 çizgisinde olduğu için pratikte IEEE 1584'ten daha doğrudan uygulanabilir. Sınıf değerleri `data/arcflash/dguv-203-077.json` içinde "doğrulanacak varsayılan" olarak tutulur.
- **IEC TR 61641.** Hesap değil, ürün beyanı denetimi: katalog kaydına `internalArc: {Ip_kA, t_s, criteria}` alanı (2c-2), kural `rules/arc.js`: Ik3max > Ip veya t_trip(Iarc) > t_arc ise bulgu.
- **DC ark (Dalga 3, 2e-2 değil).** **[Düzeltme]** Doan yöntemi (NFPA 70E Ek D.5.1): E = 0,01·Vsys·**Iarc**·Tarc/D², Iarc = 0,5·Ibf (maksimum güç varsayımı). Alan raporundaki Ibf'li yazım sonucu 2 kat büyütüyordu. Ek D, muhafaza içi ark için ~3 kat çarpan önerir; bu da uygulanır. IEEE 1584'te DC yöntemi yoktur ve DC etiketinde bu açıkça yazılır.

#### 2.2.3 Hesap çekirdeği ve doğrulama koşumu — 2e-3

- `src/net/cplx.js` (Float64Array çiftleri), `src/net/sparse.js` (CSR, RCM sıralama, sol-bakışlı LU, faktör yeniden kullanımı), `src/net/solver.worker.js` (mesaj API `{op:'lf'|'sc'|'harm'|'mstart', model}`).
- **[Düzeltme / karar]** 2c-5 için SIMARIS belgesi `cmatrix.js` (Z-bus), alan raporu `ybus.js` + LU öneriyor. **2c-5 başlamadan tek karar verilmeli.** Öneri: Y-bus + seyrek LU kanonik olsun; Z-bus sütunları (kısa devre için) aynı faktörden çözülerek üretilsin. `cmatrix.js` ayrı bir çözücü olmasın, Z-bus görünümü olsun.
- **[Düzeltme]** "10⁴ baraya kadar 100 ms" iddiası kaynaksızdır; bir ölçüm planına dönüştürülür (`tools/bench/sparse.mjs`: 100/1 000/10 000 bara sentetik radyal + göz ağ).
- **Tek dışa aktarıcı.** **[Düzeltme / birleştirme]** Alan raporları `export/dss.js`, `pandapower.js`, `dgs.js`, `matpower.js` ve S22 vcnet'i ayrı ayrı öneriyordu. Hepsi tek `src/export/net/` altında, tek vcnet ara modelinden üretilir: `dss.js` (OpenDSS), `pandapower.js`, `matpower.js` (case .m), `dgs.js` (PowerFactory DGS ASCII; yalnız açık belgelenmiş alanlar, Dalga 3).
- **Doğrulama koşumu.** `tools/validate/`: aynı vcnet JSON'dan pandapower (BSD-3) ve OpenDSSDirect.py ile sonuç üretip CI'da karşılaştırma. Yalnız geliştirme bağımlılığı; ürüne girmez.

#### 2.2.4 Ağ çapında harmonik, filtre ve emisyon — 2e-4

- **Harmonik yük akışı.** Her h için Y(h) kurulur: hat ve trafo R(h) deri etkisiyle, X·h; kondansatör B·h; motor X″·h; kaynak Xs·h. Doğrusal olmayan yükler Ih∠θh akım kaynağıdır. V(h) = Y(h)⁻¹·I(h); her barada THDv, Vh, IEEE 519-2022 ve IEC 61000-3-6 durumu. Frekans taramasında birim akım enjeksiyonuyla |Zii(f)|. `src/net/harmflow.js`, komut HARMONIKAG. Doğrulama: tek baralı durumda `harmonics.analyze()` ile özdeşlik, IEEE 519 örnek sistemi, OpenDSS harmonik kip çapraz testi.
- **Filtre tasarımı.** `src/net/filters.js`. **[Düzeltme]** İki güç açıkça ayrılır: kondansatörün anma gücü Qc,r (anma gerilimi Uc = U/(1−p) üzerinden) ve filtrenin şebekeye verdiği etkin güç Q_eff = Qc·hn²/(hn² − 1) (Qc burada şebeke geriliminde kondansatör gücü). Xc = U²/Qc, XL = Xc/hn², R = XL·hn/q. Görev sınırları IEEE 18-2012: Vrms ≤ %110, Vpeak ≤ %120, Irms ≤ %135, kvar ≤ %135; kılavuz IEEE 1531-2020. Izgara araması (hn ∈ {4,3; 4,7; 6,7} × kademeler) Worker'da.
- **Emisyon tahsisi (IEC TR 61000-3-6 aşama 2).** **[Düzeltme]** Doğru formül: E_Uhi = G_h·(Si/St)^(1/α), burada küresel katkı G_h = (L_hMV^α − (T_hUS·L_hUS)^α)^(1/α), yani planlama seviyesinden üst şebekeden aktarılan pay çıkarılır. Lh'yi doğrudan kullanmak tahsisi aşırı cömert yapar. Ardından akım sınırı E_Ihi = E_Uhi/Z_h. `src/net/harmlimits.js`; sınır profilleri `data/regs/harmonic-limits/*.json` (IEEE 519-2022, IEC planlama, TR-EPDK; her biri kaynak URL'si ve "doğrulanmalı" bayrağıyla).

#### 2.2.5 Statik motor kalkışı — 2e-5

- Kalkan motor kilitli rotor empedansıyla: Z_LR = U²/(kst·S_giriş), cosφ_st ≈ 0,2–0,4. **[Düzeltme]** S_giriş, çıkış gücü değil giriş görünür gücüdür: S = Pn/(η·cosφ). Aksi halde kalkış kVA'sı %15–25 eksik, çökme iyimser çıkar. IEC 60034-12 kod harfi ile kVA/kW bağlantısı kurulur.
- Diğer yükler sabit güç; yük akışı yeniden çözülür. Kalkış yöntemi çarpanları (DOL, Y/Δ, yumuşak yol verici, VFD). Eşikler kullanıcı parametresidir (motor ucunda ≥ %80 Un, diğer baralarda ≥ %85–90 Un). Kılavuz IEEE 3002.7-2018.
- `src/net/motorstart.js`, sıralı kalkış senaryosu. **[Düzeltme / bağımlılık]** SIMARIS S19 (Dalga 3) yük alanları `{start, kst, tst, cosφst, η}` bu iş için **2e-5'e öne çekilir**; S19'un geri kalanı Dalga 3'te kalır.
- Flicker (IEC 61000-3-3/-3-5/-3-7, Pst/Plt) motor kalkışının doğal devamıdır ama Dalga 3'tedir (§8.3).

#### 2.2.6 GES/BESS bağlantı ön değerlendirmesi — 2e-10

- (1) Gerilim yükselmesi: yaklaşık ΔU ≈ (R·P − X·Q)/U², doğrusu yük akışında "en düşük yük + en yüksek üretim". (2) Evirici kısa devre katkısı: akım sınırlı kaynak (≈ 1,0–1,5·Ir, üretici verisi), IEC 60909-0:2016'daki tam dönüştürücülü santral birimi modeli (madde numarası doğrulanmalı). (3) BESS şarj ve deşarj modları. (4) Ters güç akışında koruma kör bölgesi.
- **[Düzeltme]** Lisanssız Elektrik Üretim Yönetmeliği'nin "bağlanabilirlik oranı" için alan raporundaki Ik3/In tanımı yönetmelik metninden doğrulanamadı. Formül adıyla kodlanmaz: kullanıcı tanımlı kural olarak kalır; eşik değerler koda gömülmez, `data/regs/tr-lisanssiz.json` içinde tarih, kaynak ve "doğrulanmalı" bayrağıyla durur. RES için TEİAŞ uygulamasında bildirilen "kurulu güç ≤ %5·Skmin" de aynı şekilde parametredir (EMO kaynağı: https://www.emo.org.tr/ekler/f63799de75e8f3b_ek.pdf).
- **[Birleştirme]** Sorumluluk paylaşımı: FV DC tarafı kontrolleri (Voc(Tmin) ≤ Umax vb.) yalnız `src/pv/strings.js`'te (2e-6); netmodel `pv` kaynağını yalnız `src/pv/sld.js` (2e-9) üretir; `src/net/dergen.js` (2e-10) yalnız AC bağlantı çalışmasını yapar ve evirici katkısını `invSC(src)` olarak 2c-6'ya verir.
- **[Düzeltme]** IEC 61660-1 FV dizisini kapsamaz. FV DC arıza akımı Isc_max ile sınırlıdır ve IEC 62548-1'den gelir. 61660 yalnız akü, doğrultucu, kondansatör ve DC motor içindir (Dalga 3).
- Rapor adı "Bağlantı Görüşü Ön Değerlendirmesi"dir, resmî form değildir.

#### 2.2.7 Küçük ekler (2c birimlerine yazılır, yeni birim değil)

- `mvprot.js`: **[Düzeltme]** trafo hasar eğrisi IEEE C57.109'dur; IEC 60076-5 kısa devre dayanım tip gereksinimini verir (2 s ısıl dayanım noktası buradan türetilebilir). Atıf düzeltilir. 67/67N ve 2c-6'dan otomatik arıza akımı 2c-14'e eklenir (+3 g).
- 2c-6: TR 50480 uyumlu Ikmin seçeneği (+1 g). 2c-8: `normProfile: 'IEC'|'TR-ETTY'|'NFC15100'` (+1 g; Fransız tabloları kopyalanmaz).
- S21 (Dalga 3): E-NET-ARK, E-NET-HRM görünüm katmanları, iki yönlü şema ↔ model eşlemesi, `src/net/layout.js` (+5 g).

---

## 3. CAD/BIM elektrik (AutoCAD Electrical / SEE Electrical / Revit MEP)

| Yetenek | Araç | VoltCAD durumu | Karar ve dosya | Efor (g) |
|---|---|---|---|---|
| Tel numaralama (sıralı, satır referanslı, PLC adresli, sabit) | ACE | **2c'de** (2c-11 `wirenum.js`) | Biçim belirteçleri `{SHEET}{LINE}`, `{PLCADDR}`, `fixed:true` | +1 |
| Cihaz etiketleme (sıralı/satır referanslı, proje çapında retag) | ACE | **2c'de** (2c-3 `devtag.js`) | `mode:'sequential'|'lineRef'`, tek ops adımı | +1 |
| Merdiven (ladder) diyagramı | ACE | Yok | Dalga 3, `src/ladder.js` (MERDIVEN), `gridAddress(pt)` ortak arayüzü | 3 |
| Tablodan PLC G/Ç paftası | ACE | Yok | **2e-13'e katılır** (ayrı `plcgen.js` açılmaz) | — |
| Ayak izi eşlemesi, yerleştirilmemiş cihaz listesi | ACE | **2c'de** (2c-13) | Katalogda `mech.footprint` (2c-2) | +1 |
| Sembol kütüphanesi IEC 60617 | ACE | **2c'de** (2c-10) | JIC/NFPA **yapılmaz**; `std` alanı + inç ölçekleme | +0,5 |
| Rapor seti, elektrik denetimi | ACE | **2c'de** (2c-12, E13) | "Eksik katalog" `.vform` şablonu | 0 |
| Proje çapında güncelleme | ACE | Kısmi | PROJEGUNCELLE (`src/ext/projupdate.js`), Dalga 3 | 2 |
| **Tablo görünümünde toplu düzenleme (VERITABLO)** | SEE | Yok | **2e-12** | 5 |
| Otomatik klemens planı, gravür | SEE | **2c'de** (2c-11, E17) | — | 0 |
| 2B pano yerleşimi, kanal doluluğu, delik planı | SEE | **2c'de / Dalga 3** (2c-13, P4–P8) | SEE'nin "2B yeterli" yaklaşımı 2,5B kararını doğruluyor | 0 |
| Kablo demeti (harness) | SEE | Dalga 4 (H1) | Düşük öncelik | 0 |
| **Talep katsayısı kuralları** | Revit | Kısmi (pano başına tek `ks`) | **2e-11** `src/demand.js` | 3 |
| Pano cetveli | Revit | **Var** (`panel.js`, `panel-ui.js`) | — | 0 |
| 3B kablo tavası/boru ağı, kablo-tava ataması | Revit | Yok | Dalga 3, SWEEP ile birlikte `src/containment.js` | 10 |
| Tava doluluğu → Iz düzeltmesi | Revit (eklenti), SEE | Dalga 3 (P5 `ductFill`) | containment segmentlerine bağlanır | +1 |
| 3B güzergâh boyuyla ΔU | Revit | Kısmi (2B güzergâh) | containment sonrası `L_source` | 1 |
| Çakışma denetimi + BCF | Navisworks | Yok | Dalga 3, IFC sonrası `src/clash.js`, `src/bcf.js` | 10 |
| IFC içe aktarma (altlık, kat kesiti, federasyon) | Revit link | Dalga 3 planlı (8 g) | Kat kesiti + federasyon eki | 12 (toplam) |
| IFC4 dışa aktarma (elektrik) + IDS | Revit IFC | Dalga 3 planlı (9–15 g) | `data/ifc/elec-map.json` eşlemesi | 12 |
| COBie 2.4 | Revit | Yok | **Ertelenir** (talep gelene kadar) | 0 |
| Tam BIM yazımı, RVT, 4D/5D | Revit, Navisworks | — | **Kapsam dışı** | 0 |

**Ayrıntılar ve düzeltmeler:**

- **Talep katsayısı (2e-11).** `src/demand.js`: `classify(row)` devreye `loadClass` atar (aydınlatma, priz, motor, ısıtma, mutfak, asansör, yedek). Kural verisi `data/demand/*.json`: `{class, method:'constant'|'byCount'|'byLoad'|'largestMotor', steps:[{upTo, factor}]}`. Hazır kümeler: "TR iç tesisler konut (ilk 8 kW %60, kalan %40)" (Elektrik İç Tesisleri Yönetmeliği; yürürlükteki metin doğrulanmalı etiketiyle), "IEC genel (sabit)", "Kullanıcı". NEC Article 220 değerleri telifli olduğu için yalnız kullanıcı kümesi olarak girilebilir, dağıtılmaz. `ks` geriye uyumluluk için genel çarpan kalır. Testler: 12 kW konut → 6,4 kW; byLoad 15 kVA → 8 kVA; 11 + 5,5 + 4 kW motor, en büyük %125 → 23,25 kW. Revit kaynakları: https://help.autodesk.com/cloudhelp/2023/ENU/Revit-DocumentPresent/files/GUID-B667474A-F89F-439E-AB84-12A964E385CD.htm
- **VERITABLO (2e-12).** **[Birleştirme]** Alan raporlarında iki ızgara vardı (DATAGRID 4 g ve hesap tablosu `src/sheet` 8 g). Tek bir sanal kaydırmalı ızgara bileşeni yazılır (`src/ui/grid.js`); formül motoru (§6) isteğe bağlı bir katman olarak sonradan eklenir. Hücre düzenlemesi `ops.applyOps` ile (geri al, journal); toplu değer, regex bul-değiştir, satırdan zum.
- **Merdiven testi.** **[Düzeltme]** "20 basamak, aralık 10, y = −55 → satır 106" vakası iki basamağın tam ortasına düşer; test y = −54 (satır 105) ve y = −56 (satır 106) ile yazılır.
- **IFC eşlemesi.** **[Düzeltme]** Pano için IFC4 ve IFC4.3'te varlık `IfcElectricDistributionBoard`'dur (PredefinedType SWITCHBOARD / DISTRIBUTIONBOARD / MOTORCONTROLCENTRE / CONSUMERUNIT). Alan raporundaki "IfcDistributionBoard IFC4.3 adıdır" iddiası resmi HTML'den teyit edilene kadar eşlemeye konmaz. `Pset_DistributionBoardTypeCommon` yalnız tip Pset'idir. Diğerleri: IfcCableSegment, IfcCableCarrierSegment/Fitting, IfcLightFixture, IfcOutlet, IfcSwitchingDevice, IfcProtectiveDevice, IfcDistributionCircuit (IFC4'te IfcElectricalCircuit'in yerini aldı), IfcDistributionPort + IfcRelConnectsPorts. Kaynak: https://ifc43-docs.standards.buildingsmart.org/IFC/RELEASE/IFC4x3/HTML/ifcelectricaldomain/content.html. GlobalId VoltCAD UID'sinden belirlenimli üretilir (BCF'nin ön koşulu).
- **Çakışma bağımlılığı.** **[Düzeltme]** Çakışma (10 g) yalnız IFC içe/dışa aktarma bittikten sonra gerçekçidir (GUID kararlılığı, BCF viewpoint). Sıra: IFC içe aktarma → IFC dışa aktarma → clash + BCF.
- **[Birleştirme] Tek BVH worker.** Çakışma (`clash.js`), FV yakın gölge (`nearshade.worker.js`) ve 2d radyozite aynı ışın/BVH altyapısını kullanır. Tek `src/geom/bvhworker.js` (sahne → BVH önbelleği, `raycast`, `shapecast`, `closestPoint` API'si; three-mesh-bvh MIT) Dalga 3 başında yazılır, üç iş onu tüketir.
- **Tava geçici kodu.** containment.js'in 3B gösterimi SWEEP'ten önce "kutu segmenti" ile yapılırsa bu kod atılacaktır. Öneri: containment Dalga 3'te SWEEP'ten **sonra** başlasın; veri modeli (`doc.containment`) ve 2B çizim önce gelebilir.

---

## 4. GES (PVsyst / PV*SOL)

### 4.1 Tablo

| Yetenek | Araç | VoltCAD durumu | Karar | Birim | Efor (g) |
|---|---|---|---|---|---|
| Modül/evirici veri modeli, PAN/OND okuma | İkisi | Yok | Girer | 2e-6 | 3 |
| String boyutlandırma, otomatik kombinasyon | İkisi | Yok | Girer | 2e-6 | 4 |
| DC kablo kesiti, ΔU, kayıp (EN 50618) | İkisi | Kısmi (AC) | Girer | 2e-7 | 3 |
| DC koruma (gPV sigorta, ayırıcı, combiner) | — | Yok | Girer | 2e-7 | 3 |
| DC/AC SPD seçimi (IEC 61643-32, TR 63227) | — | AC kısmı 2c-8'de | Girer, `lightning.js` ile bağlanır | 2e-7 | 2 |
| Çatı/arazi yerleşimi | İkisi | Altyapı var | Girer | 2e-8 | 7 |
| Sıra aralığı, GCR, sıradan sıraya gölge | İkisi | Yok | Girer | 2e-8 | 3 |
| String kablolama ve metraj | PV*SOL | Kısmi (boq) | Girer | 2e-8 | 3 |
| Tek hat (DC + AC + OG) otomatik | — | Kısmi | Girer | 2e-9 | 6 |
| TR lisanssız GES proje dosyası şablonu | — | Yok | Girer | 2e-9 | 4 |
| FV topraklama ve eşpotansiyel, LPS ayırma mesafesi | — | Kısmi (earthgrid, lightning) | Girer (Dalga 3) | — | 2 |
| Güneş konumu, güneş yolu | İkisi | **2d'de** (`src/light/sky.js`) | 2d'den alınır; vektör sürümü eklenir | — | +1 |
| Hava verisi (PVGIS TMY, EPW) | İkisi | Yok | Dalga 3 (ortak `src/env/weather.js`) | — | 3 |
| Ufuk profili | İkisi | Yok | Dalga 3 | — | 3 |
| POA transpozisyon, IAM | İkisi | Yok | Dalga 3 (verim motoru) | — | 4 |
| Hücre sıcaklığı | İkisi | Yok | Dalga 3 | — | 1 |
| DC/AC kayıp zinciri, kırpma, kayıp şelalesi | İkisi | Yok | Dalga 3 | — | 6 |
| Yıllık verim raporu, PR, P50/P90 (basit) | İkisi | Yok | Dalga 3, "ön fizibilite" | — | 4 |
| Öz tüketim + BESS saatlik bilançosu | PV*SOL | Yok | Dalga 3 (yalnız kWh) | — | 3 |
| 3B yakın gölge + elektriksel uyumsuzluk | İkisi | Yok | Dalga 4 (aşama A), B opsiyonel | — | 12 |
| Dışa aktarma köprüsü (3B sahne, ufuk, string CSV) | İkisi | Kısmi | Dalga 3 | — | 2 |
| Tracker, bifacial, finans, bankaya sunulabilir P90 | İkisi | — | **Kapsam dışı** (tek eksenli tracker geometrisi 1 g isteğe bağlı) | — | 0 |

### 4.2 Hesap çekirdeği mimarisi

Tüm FV kodu `src/pv/` altında saf, DOM'suz, vektörel fonksiyonlardır (Float64Array, 8760 saat). pvlib-python (BSD-3) algoritma referansıdır; JS'e atıfla taşınır, test vektörleri `tests/pv/fixtures/*.json` olur.

```
Hava verisi (src/env/weather.js)        Güneş konumu (src/light/sky.js, 2d)
  PVGIS TMY / EPW / CSV                   SPA (makaleden) / NOAA hızlı yol
        │                                          │
        └──────────────┬───────────────────────────┘
                       ▼
  Ayrıştırma + transpozisyon (src/pv/irradiance.js)
    Erbs/DIRINT → izotropik / Hay-Davies / Perez 1990 → albedo → IAM
                       ▼
  Gölge (src/pv/horizon.js, rowshade.js, Dalga 4: nearshade via bvhworker)
                       ▼
  Sıcaklık (src/pv/temperature.js): Faiman / PVsyst / SAPM
                       ▼
  DC model (src/pv/dcmodel.js): PVWatts γ, sonra tek diyot
                       ▼
  Kayıp zinciri (src/pv/losschain.js): kirlenme, LID, uyumsuzluk,
    DC kablo (dccable.js ile aynı fonksiyon), evirici η, kırpma, AC, trafo
                       ▼
  Rapor (src/pv/report.js): kWh, kWh/kWp, PR (IEC 61724-1), kayıp şelalesi
```

**Bileşenler:**

1. **Güneş konumu.** 2d'deki `sky.js` kullanılır. NREL SPA (Reda ve Andreas 2004, Solar Energy 76(5):577–589; NREL TP-560-34302), ±0,0003°. NREL C kodu tıkla-kabul lisanslıdır ve kopyalanmaz; algoritma makaleden ya da pvlib `spa.py`'den yazılır. Test: 17.10.2003 12:30:30 (−7 h), Golden CO → zenit 50,11162°, azimut 194,34024°. FV için `sunPositionSeries(lat, lon, tz, year, step)` vektör sürümü eklenir. **2d gecikirse 2e-8 sky.js'in yalnız güneş konumu kısmını öne çeker** (gök parlaklık dağılımı 2d'de kalır).
2. **Transpozisyon.** POA = Ib·cosθ/cosθz + Id,sky(model) + GHI·ρ·(1 − cosβ)/2. Perez 1990 (Solar Energy 44(5)) 8 kutulu F1/F2 tablosu, Hay-Davies (Ai = DNI/DNIextra), IAM ASHRAE b0 = 0,05 ve Martin-Ruiz.
3. **Sıcaklık.** Faiman Tc = Ta + E/(U0 + U1·WS), U0 = 25, U1 = 6,84. PVsyst Uc = 29/20/15 W/m²K (serbest/yarı entegre/yalıtımlı), Uv = 0. Ön ayarlar `data/pv/temp-presets.json`.
4. **Kayıp zinciri.** Pdc = Pdc0·(POA_eff/1000)·[1 + γ·(Tc − 25)]·Π(1 − Li); Pac = min(η(Pdc, Vdc)·Pdc, Pac0). Her adım `{name, kWh_before, kWh_after}` kaydı tutar.
5. **Dizi (string) tasarımı (2e-6).** Voc(T) = Voc,STC·[1 + βVoc·(T − 25)]; N_max = floor(Vdc,max / Voc(Tmin)); N_min = ceil(Vmppt,min / Vmp(Tcell,max)); Vmp(Tmin) ≤ Vmppt,max; Isc tarafı Np·Isc,max ≤ Isc,max,MPPT. **[Düzeltme]** Isc_max = K_I·Isc,STC, K_I ≥ 1,25; tanım **IEC 62548-1:2023**'ten alınır (IEC 62548:2016'nın yerini aldı). Örnek: Voc = 49,5 V, β = −0,27 %/K, Tmin = −15 °C → Voc = 54,85 V → 1100 V için N_max = 20.
6. **DC koruma (2e-7).** **[Düzeltme]** Ters akım ölçütü paralel string sayısıyla yazılır: 1,35·I_MOD_MAX_OCPR < (**Np** − 1)·Isc_max ise string aşırı akım koruması gerekir. Alan raporu iki yerde Ns (seri modül sayısı) yazıyordu; bu yanlış sigorta kararı verir. Koruma yoksa kablo (Np − 1)·Isc_max taşımalıdır. Anma aralığı ikincil kaynaklara göre 1,5·Isc_MOD < In < 2,4·Isc_MOD, In ≤ modül seri sigorta değeri. Çarpanlar ve "712.433.1.101.x" madde numarası IEC 60364-7-712 metninden doğrulanmalıdır; AS/NZS 5033 ile karıştırılmamalı.
7. **SPD.** Ucpv ≥ Voc,max, Up ≤ Uw, Iscpv ≥ dizi Isc; dış LPS var ve ayırma mesafesi sağlanamıyorsa Tip 1, aksi halde Tip 2. **[Düzeltme / tekrar önleme]** LPS ve ayırma mesafesi s = ki·kc·l/km için mevcut `src/lightning.js` (IEC 62305-3) çağrılır, yeni bir formül yazılmaz.
8. **Gölge.** Sıra aralığı: d = L·cosβ + L·sinβ·cos(γs − γ)/tan(αs), referans 21 Aralık 10:00–14:00; PVsyst sınırsız sıra modeli tan(α_lim) = L·sinβ/(pitch − L·cosβ); pvlib `shading.masking_angle_passias`, `sky_diffuse_passias`. 3B yakın gölge Dalga 4'te ortak `bvhworker` ile; **[Düzeltme]** 12 g'lük bu iş verim motorunun 20–25 g'üne dahil değildir, ayrı sayılır.

**Veri ve hukuk notları.**
- **PVGIS.** API tarayıcıdan AJAX/CORS ile çağrılamaz (JRC sayfası açıkça yasaklıyor: https://joint-research-centre.ec.europa.eu/photovoltaic-geographical-information-system-pvgis/getting-started-pvgis/api-non-interactive-service_en). Electron'da ana süreçten Node fetch (30 çağrı/s/IP, yalnız GET, yalnız lat/lon gönderilir); web sürümünde `browser=1` ile indir ve içe aktar. Vekil sunucu kurup kural dolanılmaz. **[Düzeltme]** "PVGIS 5.3 veri seti CC BY 4.0" iddiası teyit edilmedi; dayanak Commission Decision 2011/833/EU (atıf zorunlu): "PVGIS © European Union".
- **Hava modülünün sahibi.** **[Karar]** `src/env/weather.js` GES ihtiyacı önce geldiği için Dalga 3 GES verim işine aittir; 2d gün ışığı simülasyonu (Dalga 3, EPW/TurTMY) aynı modülü kullanır.
- Verim raporunun başlığında sabit uyarı: **"Ön fizibilite; bankaya sunulabilir verim raporu değildir."** "PVsyst ile doğrulandı" denmez; yalnız "pvlib referans uygulaması ve PVGIS ile karşılaştırıldı (sapma %x)".
- **TR proje dosyası (2e-9).** Dayanaklar: Lisanssız Elektrik Üretim Yönetmeliği (RG 12.05.2019/30772 ve değişiklikleri), Elektrik Tesisleri Proje Yönetmeliği, Bakanlık kesin proje kapsamı (kablo hesabında güç kaybı, gerilim düşümü, akım taşıma, kısa devre). `data/pv/tr-checklist.json` her madde için `{metin (kendi sözlerimizle), dayanak, doğrulama_tarihi}` tutar. **[Düzeltme]** Alan raporunun andığı 2025-11 ve 2026-04 yönetmelik değişiklikleri ile EPDK 30.04.2026/14531 saatlik mahsuplaşma kararı bu çalışmada birincil kaynaktan açılamadı; "doğrulanmadı" olarak işaretlenir ve hiçbir değer bunlara dayanarak koda gömülmez.
- **Eksik (Dalga 3):** IEC 62446-1 devreye alma test formları (string Voc/Isc, yalıtım) ve geçici kabul formu; hesap gerektirmeyen, yüksek değerli çıktılar.

---

## 5. PLC/SCADA kesişimi

| Yetenek | Araç | VoltCAD durumu | Karar | Birim | Efor (g) |
|---|---|---|---|---|---|
| PLC atama listesi (cihaz ↔ kanal ↔ adres ↔ sembol ↔ klemens ↔ damar) | EPLAN PLC eşdeğeri | Plan E10 (Dalga 4) | **Öne çekilir** | 2e-13 | 6 |
| Adres şablonları ve otomatik adresleme | S7 / CODESYS / M2xx tarzı | Plan E10 | Girer | 2e-13 | 2 |
| PLC doğrulama kuralları | — | Yok | Girer | 2e-13 | 2 |
| Ön proje I/O sayımı, kart boyutlandırma | Seçim yardımcıları | Yok | Girer | 2e-13 | 2 |
| Kart/kanal şema sayfaları, PLC genel bakışı, tablodan pafta | ACE, EPLAN | Plan E10/E20 | Dalga 3 (E20 yerleştiricisiyle, tek modül) | — | 5 |
| PLCopen XML (tc6_0201 + IEC 61131-10) | CODESYS, Machine Expert, Beremiz | Yok | Dalga 3 | — | 3 |
| Tag tablosu XML (kullanıcı örneğinden şablon) | TIA (Openness içe aktarma) | Yok | Dalga 3 | — | 2 |
| Tablo profilleri (XLSX/CSV sütun eşleme) | Çoğu araç | E17'de planlı | Dalga 3, **E17'nin parçası** | — | 2 |
| Geri okuma ve fark (reconcile) | TIA/CODESYS ↔ CAD | Yok | Dalga 3 | — | 3 |
| Alarm listesi (yardımcı açma kontaklarından) | WinCC, Ignition | Yok | Dalga 3 | — | 3 |
| AutomationML PLC sınıfları | EPLAN ↔ TIA | E18 planlı | E18'e eklenir | — | +2 |
| Tek hattan SCADA mimik SVG (UID'li) | WinCC, Ignition | Altyapı var | Dalga 3 | — | 2 |
| Röle/kontaktör mantık simülasyonu | (ST simülatörüne alternatif) | Yok | Dalga 3, 2c-11 schemnet sonrası | — | 6–8 |
| OPC UA NodeSet2 | SCADA/MES | Yok | **Ertelenir** (talep gelene kadar) | — | 0 |
| GSDML/ESI okuma | TIA, CODESYS | Yok | Dalga 4 | — | 3 |
| ST editörü/yorumlayıcısı | IDE'ler | — | **Kapsam dışı** | — | 0 |
| HMI/SCADA runtime | WinCC, Ignition | — | **Kapsam dışı** | — | 0 |

**2e-13 ayrıntısı.** `src/plc.js` veri modeli:
- `PlcStation{uid, dt:'-A1', loc:'+S1', family:'byte|word|codesys', bus}`
- `PlcCard{uid, stationUid, rack, slot, kind:'DI|DO|AI|AO|DIO|CPU|PS|CP', channels, sigType:'24VDC|230VAC|4-20mA|0-10V|PT100', startAddr, partId}`
- `PlcPoint{uid, cardUid, ch, address, symbol, dataType, comment{tr,en}, functionUid, terminalUid, cableCoreId, spare}`

Adres söz dizimi IEC 61131-3:2013 madde 6.5.5 doğrudan temsil edilen değişkenlere dayanır (%I/%Q/%M + X/B/W/D/L + hiyerarşik adres). Şablonlar `data/plc-addr/*.json` ile nötr adlarla ('byte-bit', 'codesys-x', 'word-ch'). `assignAddresses(station)` kartları rack/slot sırasıyla dizer, aralık çakışmasını denetler; `parseAddress` ters işlevdir. Komutlar PLCKART, PLCATA, PLCLISTE, PLCADRES, IOSAYIM; her değişiklik tek journal adımı. Kurallar `src/rules/plc.js`: çift adres, sinyal türü/gerilim uyuşmazlığı, DO akımı, beslenmemiş L+/M, yedek oranı, 24 V DC bütçesi (E22 ile tek fonksiyon), atanmamış cihaz, IEC 61131-3 tanımlayıcı kuralı. Bağımlılık: 2c-3 (refdes/devtag), 2c-10 (devices); klemens ve damar alanları 2c-11 gelince doldurulur (o zamana kadar boş kalabilir).

**Birleştirme.** **[Düzeltme]** ACE raporundaki `src/plcgen.js` (PLCURET, tablodan pafta) ile PLC raporundaki `.vmac` kart sayfaları ve PLCGENEL aynı işti. Tek modül: kart sayfası üretimi `src/plc.js` + E20 yerleştiricisi; tablodan geri okuma reconcile'a dahil. XLSX sütun eşleme profilleri (`.vmap.json`) E17 `xlsio.js`'in genel profil sisteminin parçasıdır; PLC'ye özel ikinci bir sistem yazılmaz.

**Dışa aktarma notları.**
- PLCopen TC6 XML v2.01 (https://www.plcopen.org/system/files/downloads/tc6_xml_v201_technical_doc.pdf) ile IEC 61131-10:2019 tam uyumlu değildir; araçların çoğu hâlâ tc6_0201 namespace'ini bekler, iki profil sunulur.
- TIA tag XML: Openness şeması kamuya açık değildir. Kullanıcının kendi sürümünden aldığı örnek dosya şablon olur; VoltCAD Openness API'sini çağırmaz ve Siemens DLL'lerine bağlanmaz.
- OPC UA: **[Düzeltme]** alan raporundaki "1.05.03+ için ModelVersion zorunlu" ifadesi doğrulanmadı; NodeSet işi ertelendiği için şimdilik etkisi yok, yapılırsa Part 6 Annex F güncel metninden kontrol edilir (https://reference.opcfoundation.org/specs/OPC-10000-6/annex-f).
- **Güvenlik kumanda devreleri (ISO 13849-1 PL, IEC 62061 SIL).** Hiçbir raporda kapsam kararı yoktu. Karar: hesap motoru yazılmaz (SISTEMA eşdeğeri ayrı kategori). Köprü: katalogdan cihaz B10d, MTTFd, T10d verisini ve güvenlik işlevi zincirini CSV olarak dışa aktarmak (Dalga 4, ~2 g).

---

## 6. Excel benzeri tablolar ve hak ediş

### 6.1 Excel işleri

| Excel işi | VoltCAD durumu | Yapılacak | Efor (g) |
|---|---|---|---|
| Keşif-metraj, poz eşleme, maliyet | **Var** (`boqcost.js`, `prices.js`, MALIYET komutları) | Poz biçim doğrulaması, fiyat listesi sürüm alanı | 1 |
| Fiyat listesini PDF/XLSX'ten alma (kullanıcı dosyası) | Kısmi (yalnız CSV) | `src/prices-import.js`: XLSX sütun eşleme + pdfjs satır gruplama, önizleme onayı | 4 |
| XLSX gidiş-dönüş (UID sütunu) | **2c'de** (2c-12, E17) | Formül (`f` alanı) ve değer önbelleği (`v`) birlikte yazılır | +1 |
| Yükleme cetveli | **Var** (`panel.js`) | Formüllü XLSX çıktısı | +1 |
| Kablo hesap cetveli (Ib, In, Iz, k1, k2, ΔU, Ikmin, I²t) | **2c'de** (2c-8) | Belirleyici ölçüt sütunu, tek satır şeması | +1 |
| Revizyonlar arası metraj farkı | Kısmi (sürüm altyapısı) | `costQuantities` iki sürümde, Δmiktar/Δtutar; hak edişe beslenir | 2 (2e-14 içinde) |
| Uygulama içi formüllü ızgara | Yok | Dalga 3, 2e-12 ızgarasının üstüne katman | 12–15 |

**Formül motoru (Dalga 3).** `params.js parseExpr` (güvenli, eval yok) genişletilir: A1/$A$1/aralık/Sayfa!A1, TR ayırıcı ';' ve ondalık ','. `src/sheet/graph.js` bağımlılık grafiği, Kahn topolojik sırası, döngü tespiti; ~40 işlev (SUM, SUMIF, ROUND Excel gibi sıfırdan uzağa, IF, VLOOKUP/XLOOKUP, INDEX/MATCH…) ve VoltCAD işlevleri `VC.QTY`, `VC.PANEL`, `VC.PARAM`. **[Düzeltme] Efor** 8 g değil 12–15 g (TR yerel ayarı, XLSX formül gidiş-dönüşü, kayan nokta/ROUND uyumu).

**[Düzeltme] HyperFormula gerekçesi.** HyperFormula GPL-3.0-only'dir (çalışma zamanında `licenseKey: 'gpl-v3'` ister). GPL-3.0-or-later bir projeye GPL-3.0-only bağımlılık eklemek **yasaldır**; yalnız birleşik dağıtım fiilen v3'e kilitlenir. Kendi motorunu yazmanın asıl gerekçesi **boyut ve bağımlılık kontrolüdür**: 400+ işlevin çoğu gerekmez, ızgara < 10 k hücredir.

**[Düzeltme] SheetJS.** npm'deki `xlsx@0.18.5` bilinen güvenlik açıkları taşır (CVE-2023-30533 prototip kirliliği, CVE-2024-22363 ReDoS). Yalnız https://cdn.sheetjs.com/ üzerinden **0.20.3 veya üstü**, sabit sürüm, package-lock'ta tarball. Apache-2.0 atıf metni NOTICE'a.

### 6.2 Hak ediş — 2e-14

**Kapsam kararı.** Miktar ve dönem motoru çizime bağlıdır, VoltCAD'e girer. Kesinti oranları (teminat, damga, SGK, KDV tevkifatı), fiyat farkı katsayıları ve kesin hesap **kullanıcı şablonudur**; VoltCAD yasal oran dağıtmaz ve mevzuat yorumu yapmaz.

**Yöntem.** Birim fiyatlı işte hak ediş tutarı = Σ(poz miktarı × sözleşme birim fiyatı). Bu dönem = kümülatif(n) − kümülatif(n−1). Geçici hak ediş Yapım İşleri Genel Şartnamesi'nin ilgili maddesine göre düzenlenir; **[Düzeltme]** madde numarası baskıya göre değişir (m.39 / m.33), UI'da sabitlenmez ve güncel Resmî Gazete metninden doğrulanır (kaynak örneği: https://www.hakedis.org/wp-content/uploads/2017/07/Yapim_isleri_Genel_Sartnamesi_20230117.pdf). Kesin hesapta ara hak ediş rakamlarına itibar edilmez. Fiyat farkı (Pn = a·İn/İo + b1·Çn/Ço + …, F = An·B·(Pn − 1)) yalnız kullanıcı şablonudur; formül ve B katsayısı güncel Esaslar metninden doğrulanır. **[Düzeltme]** Alan raporundaki "Esaslar'daki örnek hesapla karşılaştırma" testi de bir mevzuat yorumu riski taşır; test yalnız şablon motorunun aritmetiğini (kullanıcı katsayılarıyla) doğrular.

**Dosyalar.** `src/progress/contract.js` (keşif bir kez dondurulur; fiyat listesi güncellense de sözleşme fiyatı sabit), `periods.js` (dönemler, aşım uyarısı), `attachment.js` (ataşman ve yeşil defter satırları çizim UID'lerine bağlı; en/boy/adet ifadeleri `params.js` güvenli ayrıştırıcısıyla), `icmal.js`, `deductions.js` (tamamen kullanıcı tanımlı, örnek şablon "kurgusal" etiketli), revizyon metraj farkı. Çıktılar: formüllü XLSX (ataşman, yeşil defter, icmal, özet sayfaları; E17 üzerinden), PDF bölümü (`elreport`), CSV. Komutlar HAKEDIS, HAKEDISDONEM, HAKEDISXLSX.

**Doğrulama.** 3 dönemlik kurgusal sözleşme (kümülatif %40/%70/%100 → bu dönem toplamı = sözleşme tutarı), negatif bu dönem uyarısı, fiyat listesi değişse de sözleşme fiyatının sabit kalması, sürüm farkının keşif artışı yüzdesine doğru yansıması.

**Fiyat verisi politikası.** Bakanlık birim fiyatları aylık yayımlanır (örnek: https://webdosya.csb.gov.tr/v2/yfk/2026/01/elektrik-analiz-cilt-1-2026-20260115163027.pdf). FSEK m.31 kapsamı tartışmalı, üçüncü taraf derlemelerde düzenleme koruması doğabilir ve gömülü fiyat hızla bayatlar. Mevcut `boqcost` politikası korunur: VoltCAD fiyat dağıtmaz, kullanıcı kendi dosyasını içe aktarır, örnekler kurgusaldır (ORN- pozları, XTS).

---

## 7. Simülasyon ve PCB: dürüst değerlendirme ve köprüler

**Dürüst değerlendirme.** MATLAB/Simulink, PSIM, LTspice, Proteus, Altium ve KiCad zaman domeni devre/sistem simülasyonu, mikrodenetleyici eş-simülasyonu ve PCB yerleşimi yapar. Bunlar bina ve pano elektrik tesisatı CAD'inin teslim belgesi değildir. Klonlamak yıllar sürer ve hedef kullanıcıya (elektrik proje mühendisi) değeri düşüktür. Kapalı biçimler (.slx, .psimsch, .pdsprj, .SchDoc/.PcbDoc) okunmaz ve yazılmaz.

| Köprü | Ne yapar | Dosya | Dalga | Efor (g) |
|---|---|---|---|---|
| MATPOWER case / pandapower JSON | Ağ modelini MATLAB/Python kullanıcısına verir; case9 ile doğrulanır | `src/export/net/matpower.js` (2e-3 tek dışa aktarıcı) | 2e | (2e-3 içinde) |
| Kendi lineer MNA frekans taraması | ngspice'sız çok düğümlü Z(f), rezonans; `harmonics.netZ`'nin genellemesi | `src/sim/mna.js` | 3 | 3 |
| SPICE netlist (.cir) | Kompanzasyon kademesi, detuned filtre, doğrultucu yükü; .ac/.tran/.four | `src/export/spice.js` | 3 | 3 |
| ngspice-WASM eklentisi | Yalnız şablon devreler (doğrultucu, inrush, filtre); serbest şema editörü yok | `src/ext/spicesim.js` (tembel yükleme, Worker) | 4 | 6 |
| VFD spektrumu CSV içe aktarma | Ölçüm/üretici verisi | 2c-14/S15'e ek | 2c | 0,5 |
| KiCad sembol (.kicad_sym) + BOM CSV | Kumanda panosu elektroniği için blok ve metraj | `src/import/kicadsym.js` | 4 | 3 |

**Notlar.**
- Doğrulama: detuned p = %7 için f_r = 50/√0,07 ≈ 189 Hz; MNA, tek baralı durumda `harmonics.netZ` ile 1e-9 bağıl uyumlu; seri RLC f0 = 1/(2π√LC).
- **[Düzeltme] ngspice lisansı** tek satırla "BSD" geçilemez: çekirdek çoğunlukla yeni BSD; numparam LGPL-2+; tclspice LGPL-2; CIDER/adms eski BSD (adms bazı dağıtım notlarında sorunlu); XSPICE kamu malı (https://sources.debian.org/src/ngspice/24-1/COPYING). WASM derlemesine giren dosyalar listelenir ve NOTICE'ta ayrı ayrı belirtilir. Hepsi GPL-3 ile uyumludur.
- KiCad resmî kütüphaneleri CC-BY-SA 4.0 + istisna lisanslıdır; paketlenmez, kullanıcı kendi dosyasını alır. S-ifadesi biçimi açıktır: https://dev-docs.kicad.org/en/file-formats/sexpr-intro/index.html
- Motor/VFD dinamiği Simulink'te simüle edilir; tasarım için tipik spektrum ve statik kalkış (2e-5) yeterlidir.

---

## 8. Yol haritası

### 8.1 Dalga 2e (P0, 14 paralel birim)

Her birim ayrı dalda (`d2e/<ad>`). Arayüzler fixture ile sabitlenir, 2c birimleri bitmeden başlanabilir. **Kritik yol:** 2c-4 → 2c-5 (+2e-3) → 2e-4/2e-5/2e-10; ark kolu 2c-6 + 2c-7 → 2e-1 → 2e-2.

| No | İş | Dosyalar | Efor (g) | Bağımlılık |
|---|---|---|---|---|
| 2e-1 | Ark parlaması IEEE 1584-2018 çekirdeği + bara × işletme modu çalışması + kurallar | `src/arcflash/ieee1584.js`, `study.js`, `data/arcflash/ieee1584-2018.json`, `src/ext/arcflash.js` (ARKPARLAMA), `tests/arcflash.test.js` | 12 | 2c-6 (Ibf), 2c-7 (TCC), `mvprot.js`, 2c-1 |
| 2e-2 | Ark etiketi (yalnız E + AFB) + DGUV-I 203-077 / APC + IEC TR 61641 kuralı | `src/arcflash/labels.js`, `dguv.js`, `rules/arc.js`, `data/arcflash/dguv-203-077.json` | 6 | 2e-1, 2c-2 (`internalArc`) |
| 2e-3 | Seyrek karmaşık çözücü + Worker + ölçüm planı + doğrulama koşumu + tek net dışa aktarıcı (dss, pandapower, matpower) | `src/net/cplx.js`, `sparse.js`, `solver.worker.js`, `src/export/net/*.js`, `tools/validate/`, `tools/bench/` | 8 | 2c-4; **2c-5 ile birlikte tasarlanır** (Y-bus kararı) |
| 2e-4 | Ağ çapında harmonik yük akışı + frekans taraması + filtre tasarımı + 61000-3-6 emisyon (G_h) | `src/net/harmflow.js`, `filters.js`, `harmlimits.js`, `data/regs/harmonic-limits/*.json`, HARMONIKAG | 12 | 2e-3, 2c-5, 2c-14 |
| 2e-5 | Statik motor kalkışı (giriş kVA ile), sıralı kalkış; S19 yük alanları öne çekilir | `src/net/motorstart.js`, `src/ext/motorstart.js` (MOTORKALKIS) | 5 | 2e-3, 2c-5 |
| 2e-6 | FV katalog türleri + PAN/OND okuyucu + string boyutlandırma (Np/Ns doğru, IEC 62548-1) | `src/pv/import-panond.js`, `strings.js`, `rules/pv-strings.js`, `data/pv/schema.json`, STRING | 7 | 2c-1, 2c-2 |
| 2e-7 | FV DC kablo + DC koruma (gPV, ayırıcı, combiner) + DC/AC SPD (`lightning.js` ile) | `src/pv/dccable.js`, `dcprotect.js`, `spd.js`, `data/pv/cable-en50618.json` | 8 | 2e-6; 2c-8 `protection.js` SPD dalı |
| 2e-8 | FV yerleşim + sıra aralığı/GCR + string kablolama ve metraj | `src/pv/layout.js`, `rowshade.js`, `cabling.js`, `src/ext/pvlayout.js` (GESYERLES) | 13 | 2e-6; 2d `sky.js` (yoksa güneş konumu kısmını öne çeker) |
| 2e-9 | FV tek hat (DC + AC + OG) + TR lisanssız GES proje dosyası şablonu | `src/pv/sld.js`, `trreport.js`, `data/pv/tr-checklist.json`, `symbols.js` FV sembolleri | 10 | 2e-6, 2e-7; 2c-4 (`pv` kaynağı) |
| 2e-10 | GES/BESS bağlantı ön değerlendirmesi (gerilim yükselmesi, Ik katkısı, ters güç) | `src/net/dergen.js`, `data/regs/tr-lisanssiz.json` | 6 | 2e-3, 2c-5, 2c-6; 2e-9 (kaynak üretimi) |
| 2e-11 | Talep katsayısı kural motoru + yük özeti | `src/demand.js`, `data/demand/*.json`, `panel.js` uyarlaması | 3 | Yok |
| 2e-12 | Tek sanal kaydırmalı ızgara (VERITABLO) + XLSX profil sistemi uzantısı | `src/ui/grid.js`, `src/ext/datagrid.js`, `src/ext/xlsio.js` profilleri | 5 | 2c-12 (`reports.js` sorgu katmanı, E17) |
| 2e-13 | PLC atama listesi + adres şablonları + PLC kuralları + I/O sayımı | `src/plc.js`, `data/plc-addr/*.json`, `rules/plc.js`, `src/plcsize.js`, `data/io-typicals.json` | 12 | 2c-3, 2c-10 (2c-11 alanları sonradan) |
| 2e-14 | Hak ediş miktar/dönem motoru + revizyon metraj farkı + formüllü XLSX | `src/progress/*.js`, `src/ext/progress.js` (HAKEDIS…) | 13 | `boqcost.js`, E17 (2c-12) |

**Toplam ≈ 120 g.** 4–5 geliştiriciyle yaklaşık 6–7 takvim haftası. 2e-11, 2e-14 ve 2e-6 hiç beklemeden başlayabilir; ark kolu 2c-6/2c-7'yi, ağ hesapları 2c-5'i bekler.

**2c birimlerine eklenenler (yeni birim değil, ≈ 9 g):** wirenum belirteçleri (2c-11, 1 g), devtag lineRef (2c-3, 1 g), `mech.footprint` (2c-2/2c-13, 1 g), TR 50480 seçeneği (2c-6, 1 g), `normProfile` (2c-8, 1 g), mvprot 67/67N + otomatik Ik + C57.109 atfı (2c-14, 3 g), VFD spektrum CSV (2c-14, 0,5 g).

**2d bağımlılıkları:** 2e-8 `src/light/sky.js` güneş konumunu kullanır. 2d'nin radyozite BVH'si Dalga 3'te ortak `src/geom/bvhworker.js`'e taşınır.

### 8.2 Dalga 3 (2e sonrası)

| İş | Efor (g) | Bağımlılık |
|---|---|---|
| Dengesiz 3 faz akış, aşama 1: radyal BFS abc + Carson/Kron + IEEE 4/13 | 10–12 | 2e-3 |
| Dengesiz akış, aşama 2: NR + π hat + bağlantı grubu + OLTC/regülatör + IEEE 34 | 10–13 | aşama 1 |
| EN 50522 UTp(tf), EPR, r çarpanı; **TR Topraklamalar Yönetmeliği ayrı profil** (HD 637 S1 kökenli, EN 50522 eğrisiyle aynı değil); yöntem seçimi tek yerde (`src/earthing/method.js`) | 4 | 2c-6 |
| IEC 61660-1 DC kısa devre + DC ark (Doan Iarc = 0,5·Ibf) + **UPS/akü boyutlandırma** (IEEE 485, IEEE 1115, IEC 62040-3, akü odası havalandırması IEC/EN 62485-2) | 12 | 2e-3 |
| Dinamik motor hızlanması (tek makine) | 6 | 2e-5 |
| Ortak BVH worker | 4 | — |
| IFC içe aktarma (kat kesiti + federasyon) → IFC4 dışa aktarma + IDS → çakışma + BCF | 12 + 12 + 10 | sırayla |
| 3B tava ağı (SWEEP sonrası) + doluluk + 3B boy ΔU | 12 | SWEEP, P5 |
| GES verim motoru (hava, transpozisyon, sıcaklık, kayıp zinciri, rapor) + ufuk + öz tüketim + dışa aktarma köprüsü + FV topraklama + IEC 62446-1 formları | 25–30 | 2e-6…2e-9 |
| PLC kart sayfaları + PLCopen XML + tag XML + reconcile + alarm listesi + SCADA mimik SVG | 18 | 2e-13, E20, E17 |
| Röle mantık simülasyonu | 6–8 | 2c-11 |
| Formül motoru (ızgara katmanı) | 12–15 | 2e-12 |
| Fiyat listesi PDF/XLSX içe aktarma | 4 | E17 |
| MNA frekans taraması + SPICE netlist | 6 | 2e-4 |
| Merdiven düzeni, PROJEGUNCELLE, S21 ekleri | 10 | 2c-3, 2c-11 |

### 8.3 Boşluk listesine eklenecek yetenekler (hiçbir raporda veya planda yoktu)

- **Trafo yüklenmesi ve ısıl yaşlanma** (IEC 60076-7) + kayıp/verim sınıfı (AB Ecodesign 548/2014 Tier 2, IEC 60076-20): 2c-9 kayıplarının devamı, Dalga 3, ~4 g.
- **OG kablo ampasitesi** (IEC 60287 / Neher-McGrath): OG kablo için IEC 60364 tabloları geçerli değil; Dalga 3, ~8 g.
- **Tehlikeli bölge sınıflandırması** (ATEX, IEC 60079-10-1/-14): sanayide zorunlu çizim ve doküman; bölge çizim aracı + ekipman EPL/grup kuralları, Dalga 3, ~6 g.
- **Gerilim dalgalanması / flicker** (IEC 61000-3-3/-3-5/-3-7): motor kalkışı ve RES bağlantısında; Dalga 3, ~4 g.
- **Kısa devre kuvvetleri** (IEC 60865-1): bara mekanik dayanımı, 2c-13 Icw/Ipk alanlarıyla; Dalga 3, ~4 g.
- **Yıldırım risk analizi** (IEC 62305-2) mevcut `src/ext/lightning.js` izinin tamamlanması ve FV SPD'ye bağlanması; Dalga 3, ~3 g.
- **ISO 13849 / IEC 62061** yalnız veri köprüsü (§5); Dalga 4, ~2 g.

### 8.4 Ertelenen veya yapılmayan

COBie (4 g, talep gelene kadar), OPC UA NodeSet (4 g, talep gelene kadar), GSDML/ESI okuma (Dalga 4), ngspice-WASM (Dalga 4), KiCad içe aktarma (Dalga 4), 3B yakın gölge + uyumsuzluk (Dalga 4). Hiç yapılmayacaklar: geçici kararlılık/EMT/OPF/güvenilirlik, ST yorumlayıcısı, SCADA runtime, HMI editörü, PCB, tam BIM yazımı ve RVT, bifacial/finans/Monte Carlo P90, JIC/NFPA sembol kütüphanesi.

---

## 9. Açık kaynak projeler ve dersler

Lisans sütunu: **Doğrulandı** = LICENSE dosyası veya package.json okundu; **Beyan** = README/sayfa beyanı; **Doğrulanmalı** = ikincil kaynak veya çelişki var.

| Proje | Lisans | Durum | Kullanım | Ders |
|---|---|---|---|---|
| arcflash (Li-aung Yip) https://github.com/LiaungYip/arcflash | MIT | Doğrulandı | Atıfla JS portu (2e-1) | Annex D ara değerleri birim testi; resmî hesaplayıcıda da hata bulunmuş; kapsam yalnız 3 faz AC 208 V–15 kV, DC yok (DC kodu buradan gelmez) |
| pandapower https://github.com/e2nIEE/pandapower | BSD-3 | Doğrulandı | Oracle (CI), dışa aktarma hedefi | 3 fazda test edilmemiş seçenekleri açıkça işaretliyor; VoltCAD de doğrulanmamış seçeneği işaretlemeli |
| OpenDSS / AltDSS (dss_capi) https://github.com/dss-extensions/dss_capi | BSD-3; KLU/SuiteSparse LGPL-2.1 | Doğrulandı | Oracle, isteğe bağlı harici süreç | IEEE test fiderlerinin .dss modelleri burada; LGPL bileşen yüzünden gömülmez |
| IEEE PES Test Feeders https://cmte.ieee.org/pes-testfeeders/resources | IEEE kaynağı | Yeniden dağıtım doğrulanmalı | Doğrulama vakası | Güncel sonuç dosyası kullanılmalı (WindMil/CYME sonrası güncellendi) |
| power-grid-model https://pypi.org/project/power-grid-model/ | MPL-2.0 | Beyan | Fikir, oracle | **[Düzeltme]** "eski sürümlerde MIT" iddiası kaynaksız olduğu için silindi |
| VeraGrid (eski GridCal) | MPL-2.0 / LGPL-3 çelişkili | Doğrulanmalı | Yalnız fikir | Marka anlaşmazlığıyla ad değişti; dış adları UI'a koymamanın gerekçesi |
| pvlib-python https://github.com/pvlib/pvlib-python | BSD-3 | Doğrulandı | Algoritma portu, test vektörleri | Saf, vektörel, her fonksiyonda kaynak makale |
| NREL SSC https://github.com/NREL/ssc | BSD-3 (güncel develop) | Doğrulandı | Fikir (gölge kayıp tablosu, batarya dispatch) | Eski etiketler karma lisanslı; kullanılan commit sabitlenmeli |
| PVMismatch, solarfactors | BSD-3 | Beyan | Fikir (Dalga 4) | Hücre düzeyi modelleme pahalı; seçili saatlerde çalıştırıp tabloya kalibre etmek |
| suncalc https://github.com/mourner/suncalc | BSD-2 | Beyan | Yalnız önizleme animasyonu | Hesapta kullanılmaz |
| three-mesh-bvh https://github.com/gkjohnson/three-mesh-bvh | MIT | Doğrulanmalı (LICENSE açılmalı) | Ortak BVH worker | BVH bir kez kurulup worker'da önbelleklenmeli |
| web-ifc https://github.com/ThatOpen/engine_web-ifc | MPL-2.0 | Beyan | IFC okuma (Dalga 3) | 0.0.x API kırılıyor, sürüm sabitlenmeli; yazma için kendi STEP yazıcımız |
| IfcOpenShell https://github.com/IfcOpenShell/IfcOpenShell | LGPL-3.0+ | Beyan | CI doğrulayıcı (validate, ifctester) | ifcclash seçici yapısı ve IfcDiff GUID eşlemesi fikir olarak |
| buildingSMART BCF-XML, IDS | Açık standart | Doğrulanmalı | Biçim | IDS facet yapısı VoltCAD kural JSON'una karşılık gelir |
| xeokit-sdk | AGPL-3.0 | Beyan | **Kullanılmaz** | Web sürümünde ağ yükümlülüğü |
| QElectroTech | GPL-2.0+ | Beyan | Atıfla algoritma (zaten 2c planında) | Satır referanslı numaralama autoNum belirteçleriyle çözülür |
| PLCopen TC6 XML v2.01 | Ücretsiz şartname | Yeniden dağıtım doğrulanmalı | Biçim, CI'da indirilip XSD doğrulaması | tc6_0201 ile 61131-10 uyumsuz, iki profil |
| OpenPLC Runtime v3 https://github.com/thiagoralves/OpenPLC_v3 | GPL-3.0 | Beyan | Köprü hedefi | ST/LD isteyen kullanıcıya önerilecek araç; Editor v4 lisansı ayrıca kontrol edilmeli |
| Beremiz https://github.com/beremiz/beremiz_public_dist | **[Düzeltme]** IDE GPLv2+, Python runtime LGPLv2+, C runtime GPLv3+ (kaynaklar çelişkili) | Doğrulanmalı | Köprü hedefi (PLCopen XML açılış testi) | Kod gömülmez |
| MATIEC | GPLv3 (derleyici); `lib/` ayrıca kontrol | Doğrulanmalı | Kullanılmaz | **[Düzeltme]** Kaynak repo `beremiz/matiec` (GitHub aynası), OpenPLC_Editor değil |
| node-opcua | MIT | Beyan | Ertelenen NodeSet için devDependency | Runtime'a OPC UA yığını eklenmez |
| SheetJS CE https://cdn.sheetjs.com/ | Apache-2.0 | Doğrulandı | Bağımlılık, **0.20.3+**, CDN tarball | npm 0.18.5'te CVE-2023-30533 ve CVE-2024-22363 |
| HyperFormula | GPL-3.0-only | Doğrulandı | Kullanılmaz (boyut gerekçesi) | Bağımlılık grafiği ve hata kodları iyi örnek |
| formula.js | MIT | Doğrulanmalı | Kenar durum testleri için referans | Excel boş hücre ve metin dönüşümü semantiği |
| ExcelJS | MIT | Beyan | Yalnız biçimli resmî tablo gerekirse alternatif | SheetJS ile ikisi birden taşınmaz |
| ngspice https://ngspice.sourceforge.io/ | **[Düzeltme]** dosya bazlı karma (BSD + LGPL-2 + kamu malı) | Doğrulandı (Debian COPYING) | WASM eklentisi (Dalga 4) | NOTICE'ta dosya bazlı lisans listesi |
| EEcircuit-engine https://github.com/eelab-dev/EEcircuit-engine | MIT | Doğrulanmalı | ngspice-WASM sarmalayıcısı | Ana pakete değil eklentiye |
| MATPOWER https://matpower.org | BSD-3 | Beyan | Dışa aktarma biçimi, case9/case14 doğrulaması | MATLAB'a en ucuz köprü |
| tellegen (arXiv 2610.01922) | Belirtilmemiş | **Doğrulanmadı** (birincil kaynak açılamadı) | Yalnız fikir | Tarayıcıda WASM güç akışı ve "sürükle önizle, bırak tam çöz" deseni; atıf teyit edilmeden belgelerde kesin bilgi gibi kullanılmamalı |

**Genel dersler.**
1. Resmî hesaplayıcılar da yanılabilir: her hesap en az iki bağımsız referansla (standart eki + açık kaynak oracle) doğrulanmalı.
2. Doğrulanmamış seçenek ve geçerlilik aralığı dışı sonuç, kural bulgusu olarak kullanıcıya gösterilmeli; sessizce hesaplanmamalı.
3. IFC, PLCopen, BCF, vcnet gibi biçimler *değişim* biçimidir; VoltCAD kendi modelinde kalmalı, adaptörler ince olmalı.
4. Ağ ve gölge hesaplarında ağır kısım (faktörleme, BVH) bir kez yapılıp yeniden kullanılmalı; ölçüm olmadan performans iddiası yazılmamalı.

---

## 10. Hukuki notlar ve dürüst sınırlar

### 10.1 Markalar
ETAP, PowerFactory, Ecodial, EcoStruxure, Caneco, AutoCAD (Electrical), Revit, Navisworks, SEE Electrical, PVsyst, PV*SOL, Meteonorm, TIA Portal, SIMATIC, WinCC, STEP 7, CODESYS, Machine Expert, Ignition, EPLAN, Excel, MATLAB, Simulink, PSIM, LTspice, Proteus, Altium ve ilgili logolar sahiplerine aittir. Bu adlar komut, menü, profil adı veya "uyumlu" iddiası olarak kullanılmaz. Komutlar özgün ve Türkçedir: ARKPARLAMA, HARMONIKAG, MOTORKALKIS, GESBAGLANTI, STRING, GESYERLES, VERITABLO, PLCKART, PLCATA, PLCLISTE, IOSAYIM, HAKEDIS. Profiller nötr adlıdır ("bayt-bit adresleme", "PLCopen XML (tc6_0201)", "simülasyon yazılımına 3B sahne"). Ürün adları yalnız `docs/` altındaki karşılaştırmalı metinde, olgusal olarak anılır.

### 10.2 Kopyalanmayacaklar
Tescilli kod, veritabanı, sembol kütüphanesi (ACE WD_* blokları, footprint_lookup.mdb, default_cat.mdb), Revit aileleri ve ön ayarları, PVsyst/PV*SOL bileşen kütüphaneleri ve rapor düzenleri, Excel araçları (DGUV), ETAP/PowerFactory V&V sonuçları. RVT/RFA, ACE .wdp/.wdd, SEE proje veritabanı, .slx, .psimsch, .SchDoc/.PcbDoc okunmaz ve yazılmaz. Kullanıcının kendi PAN/OND, GSDML/ESI ve tag örnek dosyalarını okumak birlikte çalışabilirlik amaçlıdır; bunlardan oluşan bir veritabanı dağıtılmaz. Scribd/Academia'daki yardım kopyaları kaynak olarak kullanılmaz.

### 10.3 Standart telifi
IEEE 1584, IEEE 18/519/1531/3002.7, NFPA 70E, NEC, IEC 60364, 60909, 61660, 61000-3-6, 61131-3/-10, 61537, 61386, 61643-32, 62548-1, 62714, 60255-151, EN 50522, IEC TR 61641 ve TR 63227 ücretli yayınlardır. Denklemler uygulanır, katsayılar `data/` altında sayısal veri olarak durur; tablo ve metin UI'da veya belgede çoğaltılmaz. Sayısal tablolar (ör. solar kablo Iz) ekip tarafından lisanslı kopyadan, kaynak ve tarih alanıyla girilir. NFPA 70E tablo yöntemi ve NEC talep/doluluk tabloları yalnız kullanıcı kümesi olarak girilebilir. DGUV ve buildingSMART belgeleri ücretsizdir ama metinleri kopyalanmaz.

### 10.4 Açık kaynak uyumu
GPL-3.0-or-later ile uyumlu: MIT, BSD-2/3, Apache-2.0, MPL-2.0 (dosya bazlı; değiştirilen MPL dosyaları açık kalır), LGPL (yalnız harici süreç veya CI aracı olarak). AGPL (xeokit) kullanılmaz. GPL-3.0-only bağımlılık yasaldır ama dağıtımı v3'e kilitler. Port edilen her dosyada özgün telif ve lisans başlığı korunur; `THIRD_PARTY_NOTICES` tutulur. Lisansı "doğrulanmalı" olan hiçbir projeden kod alınmaz.

### 10.5 Türk mevzuatı
Lisanssız Elektrik Üretim Yönetmeliği ve değişiklikleri, EPDK kararları, EDAŞ/TEİAŞ eşikleri, EPDK arz kalitesi (THDv), Topraklamalar Yönetmeliği, Elektrik İç Tesisleri Yönetmeliği, Yapım İşleri Genel Şartnamesi ve Fiyat Farkı Esasları sık değişir. Kamu belgesi oldukları için kaynak gösterilerek kullanılabilirler, ama hiçbir eşik koda gömülmez: `data/regs/*.json` içinde kaynak URL'si, tarih ve "doğrulanmalı" bayrağıyla düzenlenebilir parametre olarak durur. Bu çalışmada 2025-11 ve 2026-04 yönetmelik değişiklikleri ile EPDK 30.04.2026/14531 kararı birincil kaynaktan teyit edilemedi.

### 10.6 Sorumluluk ve dürüst sınırlar
- **Ark parlaması** doğrudan iş güvenliği sonucudur. VoltCAD bir mühendislik yardımcısıdır, onaylı hesap aracı değildir; 6331 sayılı İSG Kanunu kapsamındaki risk değerlendirmesinin ve İSG uzmanı onayının yerine geçmez. Geçerlilik dışı durumda etiket üretilmez. Etikette varsayımlar ve sorumlu mühendis zorunludur.
- **GES verim** çıktısı "ön fizibilite"dir; bankaya sunulabilir değildir.
- **Bağlantı ön değerlendirmesi, hak ediş ve TR proje dosyası** resmî form veya mevzuat yorumu değildir.
- **Çakışma denetimi** bir koordinasyon yardımcısıdır, uzman koordinasyon aracının yerini tutmaz. **IFC çıktısı** elektrik disiplin modeli düzeyindedir; işveren MVD/IDS şartı her projede ayrıca doğrulanır.
- **Talep katsayıları** mühendislik varsayımıdır; nihai değerleri yetkili mühendis ve EDAŞ belirler.
- **Doğrulama dürüstlüğü:** referans olarak standart ek örnekleri, IEEE PES test fiderleri ve açık kaynak oracle'lar kullanılır; ticari araçların V&V belgeleri yalnız yöntem fikri verir.
- **Belirsiz kalanlar** (bu belgede "doğrulanmalı/doğrulanmadı" diye işaretli): IEC 60364-7-712 madde numarası ve sigorta çarpanları, IEC 60909-0 evirici modeli madde numarası, DGUV sınıf enerjileri, IFC4.3 pano varlık adı, OPC UA ModelVersion kuralı, PVGIS veri lisansı, Beremiz/MATIEC lisans ayrıntıları, three-mesh-bvh/EEcircuit/formula.js LICENSE dosyaları, tellegen makalesi, 2025–2026 Türk mevzuat değişiklikleri. Bunlar ilgili birim başlamadan birincil kaynaktan kapatılmalıdır.
