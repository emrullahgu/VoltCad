# DIALux evo ve Relux mantığının VoltCAD'e taşınması: araştırma ve plan

- Tarih: 2026-11-30
- Dal: `dalga-1` (VoltCAD 0.8.1, three ^0.187.0, GPL-3.0)
- Kapsam: İç mekân hesabı (EN 12464-1), acil aydınlatma (EN 1838 / EN 50172), dış alan ve yol (EN 12464-2, EN 13201), enerji, gün ışığı ve sensör (EN 15193-1, EN 17037, ReluxSensor/SensCalc mantığı), armatür verisi, görselleştirme ve BIM.
- Yöntem: Dört alan araştırma raporu ve eleştirmen denetimi birleştirildi. Kod durumu depo üzerinde doğrulandı (salt okunur). DIALux ve Relux yalnız kamuya açık belgelerden incelendi. Standartlardan yalnız madde numarası, formül ve kendi ifademiz alındı; tablo ve metin kopyalanmadı.
- Uyarı: İkincil kaynaklardan gelen sayısal değerler "doğrulanmalı" olarak işaretlendi. Uygulamadan önce kullanıcının lisanslı TS EN / CIE nüshasıyla karşılaştırılmalıdır (bkz. §9).

---

## 1. Özet

**VoltCAD'de bugün olanlar** (kanıtlar §2–§5 tablolarında):

| Yetenek | Durum | Kanıt |
|---|---|---|
| Lümen yöntemi (AYD): N = E·A/(Φ·UF·MF), oda indeksi, ızgara yerleşimi, aralık oranı ≤ 1,67, W/m² ve W/m²/100 lx | var | `src/lighting.js` (75 satır), `LUX_PRESETS` 9 satır |
| EULUMDAT (.ldt) ve IES LM-63 (tip C, TILT=NONE) ayrıştırma, I(C,γ) enterpolasyonu, akı integrali | var | `src/photometry.js` (532 satır): `parseLdt`, `parseIes`, `intensity`, `luminousFlux` |
| Doğrudan bileşen nokta hesabı E = MF·Σ I·cos³γ/h², ızgara, Emin/Eort/Emax/U0, izolüks | var | `pointIlluminance` (342), `gridField` (385), `computeGrid` (412), `isolines` (450), `photometryEntities` (516) |
| FOTOMETRI komutu, rapor bölümü "3A" | var | `src/ext/photometry.js` (393 satır), `registerReportSection` |
| 3B görünüm, görsel stiller, ViewCube, glTF/STL/OBJ/3MF dışa aktarım | var | `src/view3d.js` (312), `src/export3d.js` (fflate zaten içe aktarılıyor, satır 14) |
| Acil aydınlatma sembolü, dinamik armatür "Acil" durumu, duman/ısı dedektörü | var | `src/symbols.js:32`, `:101`, `:42-43` |
| Radyozite / dolaylı bileşen, UGR, silindirik Ez, düşey yüzey, GLDF, LENI, EN 1838, EN 13201, gün ışığı | **yok** | Depoda arama sonucu 0; `docs/features/photometry.md` "Sınırlamalar" bölümü bunu açıkça yazar |

**Sayılar:** 4 alan raporunda 69 özellik incelendi. VoltCAD'de 2'si tam (doğrudan bileşen ızgara hesabı, izolüks), yaklaşık 17'si kısmi, geri kalanı yok. Ham efor toplamı ≈ 400 iş günüdür. Tekrarlar birleştirilince ≈ 250–280 iş günü kalır. Bu belgede önerilen **Dalga 2d** 12 paralel iş birimi ve ≈ 82 iş günüdür.

**En önemli kararlar:**

1. **Ön koşul: 3B armatür çekirdeği.** Bugün her FOTOMETRI çalışması tek fotometri dosyası ve tek montaj yüksekliği kullanır (`src/ext/photometry.js:210`; photometry.md "ekleme Z'si yok sayılır"). Acil, yol, UGR, sahneler ve radyozite modüllerinin hepsi bu kısıta takılır. Bu yüzden ilk iş `src/light/illum.js` olacak: armatür başına konum (x, y, z), dönüş, eğim, tip çözümü ve her normalde E. Mevcut `pointIlluminance` bunun özel durumu olarak kalır, testler bozulmaz.
2. **Hesap çekirdeği:** Önce doğrudan bileşen (nokta kaynak, ters kare, cos). Ardından ilerlemeli radyozite. Radyozite **Web Worker** içinde çalışır (`src/parser.worker.js` deseni), görünürlük için three-mesh-bvh (MIT) kullanılır. Önce saf JS ile başlanır, WASM yalnız ölçek gerektirirse devreye girer. Not: DIALux evo, ışık hesabında radyoziteden **foton atışına** geçmiştir; radyozite DIALux 4 (RadiCal) yöntemidir. Relux'un ışın izlemesi ise değiştirilmiş bir Radiance'tır. VoltCAD için radyozite doğru ilk adımdır: Lambert yüzeyli iç mekânda deterministik ve hızlıdır, ayrıca UF tablosu, duvar/tavan E ve UGR için Lb'yi yan ürün olarak verir.
3. **Veri:** Armatür veritabanı dağıtılmayacak. Kullanıcı üreticiden LDT, IES veya **GLDF** (MIT XSD) alır. L3D geometrisi (MIT) okunur. ULD/ROLF gibi kapalı biçimler desteklenmeyecek. ZIP için mevcut `three/examples/jsm/libs/fflate.module.js` kullanılacak, yeni bağımlılık eklenmeyecek.
4. **Doğrulama dili:** EN 12464-1 / EN 1838 / EN 13201 uygunluk denetimleri, kullanıcının doğruladığı ve sürüm alanı taşıyan JSON kural paketlerinden (`src/rules/*.json`, Dalga 2 kural motoru) gelir. Hesap motoru CIE 171:2006'nın analitik test durumlarıyla ve Radiance karşılaştırmasıyla **doğrulanır (validated)**. "Sertifikalı" ya da "DIALux/Relux eşdeğeri" denmeyecek.
5. **VoltCAD'e özgü fark:** Aydınlatma hesabı ile elektrik tasarımı aynı dosyada yapılır. Kontrol grubu varsayılan olarak devreye eşlenir. Bunlara ek olarak sürücü ani akımı ve MCB başına sürücü sayısı, yol aydınlatmasında gerilim düşümü, acil merkezi akü (EN 50171) ve DALI adres/grup sınırı denetlenir. DIALux ve Relux'un yapamadığı şey budur.
6. **Hızlı kazanç:** EN 1838 hesabı yalnız doğrudan bileşen ister ve mevcut çekirdekle hemen yapılabilir. Dalga 2d'nin en yüksek değer/efor oranlı işidir.

---

## 2. İç mekân hesabı (DIALux evo / ReluxDesktop mantığı, EN 12464-1)

Efor iş günüdür (g). Değer: Y = yüksek, O = orta, D = düşük.

| İşlev | Nasıl çalışır + formül + standart maddesi | VoltCAD durumu + kanıt | Plan | Efor | Değer |
|---|---|---|---|---|---|
| Doğrudan bileşen, genel normal | Nokta kaynak: E = MF·Σ I(C,γ)·cos ε / d². Yatay düzlemde E = I·cos³γ/h² olur. Alan armatürlerinde d < 5·boyut ise kaynak alt bölümlere ayrılır (LDT satır 7–12'deki ışık yayan alan ölçüleri). CIE 171:2006 nokta kaynak test durumları bunu doğrular. | **Kısmi.** `pointIlluminance` yalnız yatay ve tek h. `src/ext/photometry.js:210` → `{ph, h}` | `src/light/illum.js`: armatür matrisi (x, y, z, dönüş, eğim, roll), `eAt(p, n)`, `eVert`, `eCyl`, `eSemiCyl`, `eHemi`, `eEye`. INSERT özniteliği → tip → ph çözümü. Eski fonksiyon sarmalayıcı olarak kalır. | 6 | Y |
| Çoklu armatür tipi ve çoklu fotometri saklama | Gerçek projelerde farklı tipler aynı hesapta yer alır (DIALux "armatür listesi"). | **Yok.** Tek dosya, ≤ 300 000 karakter sınırı | İçerik hash'li, sıkıştırılmış gömme (`extData('photometry').files[hash]`, fflate). Tip → hash eşlemesi Dalga 2 `catalog.js` ile yapılır, katalog gelene kadar bir adaptör kullanılır. | 3 | Y |
| Dolaylı bileşen: radyozite | M_i = ρ_i·(E_dir,i + Σ_j F_ij·M_j), L_i = M_i/π, karşılıklılık A_i·F_ij = A_j·F_ji. İlerlemeli iyileştirmede (Cohen ve diğ. 1988) en çok yayılmamış enerjiye sahip yama ateşlenir. Hesap noktasında dolaylı pay (final gather) **kosinüs ağırlıklı örneklemede E_ind = π·ortalama(L)**, düzgün yarım küre örneklemesinde 2π·ortalama(L·cosθ) olur. DIALux evo foton atışı kullanır ve kontrol gruplarını ayrı çözüp doğrusal toplar ([DIAL yöntem belgesi](https://www.dialux.com/fileadmin/documents/DIALux_evo-_New_calculation_method.pdf), [evo hesap yöntemi](https://evo.support-en.dial.de/support/solutions/articles/9000066382-calculation-method-in-evo)). | **Yok.** photometry.md: "Yalnız doğrudan bileşen". main.js lümen diyaloğu UGR ve düzgünlük için harici yazılım öneriyor. | Bkz. §6. Aşama A: kutu oda, analitik form faktörleri. Aşama B: çokgen oda, engeller, BVH ile ışın atışı. İşçi: `src/light/radiosity.worker.js`. | 12 + 13 | Y |
| Işın izleme / yol izleme (aynasal, saydam, görsel) | ReluxDesktop ışın izlemesi değiştirilmiş Radiance kullanır. Uzman kipte ambient bounces ve interpolasyon ayarı vardır, 7–9'dan fazla yansıma önerilmez ([Relux uzman kipi](https://relux.com/knowledge-hub/knowledge-db/relux-desktop/raytracing/expert-mode)). | **Yok.** view3d.js:152-154 yalnız Ambient + 2 Directional ışık | Faz D: three-gpu-pathtracer (MIT) ile görsel render, IES ışık (three IESLoader). Sayısal sonuç olarak sunulmaz. Radiance `.rad` dışa aktarımı ayrı satırda. | 5 | D |
| Hesap yüzeyleri ve EN 12464-1 ızgarası | En büyük aralık p = 0,2·5^log10(d), p ≤ 10 m, d = uzun kenar. Kontrol: d = 5 → 0,62; 10 → 1,0; 25 → 1,90; 50 → 3,08; 100 → 5,0 m. Hücre oranı 0,5–2, kenar bandı 0,5 m. Madde: **EN 12464-1:2021 §5.4 "Illuminance grid"** (STN içindekiler tablosuna göre, metinle doğrulanmalı). p bir üst sınırdır. Ölçü türleri: Eh, Ev, Eperp, Ez, Esz, L. ([Fagerhult](https://www.fagerhult.com/knowledge/light-planning/en-12464-1/calculation-areas/number-of-calculation-points/)) | **Kısmi.** `gridField(ring, spacing)` yatay, kullanıcı aralığı (varsayılan 0,5 m) | `src/light/calcsurf.js`: `CalcSurface{tür, poligon3D, normal, ölçü, kenarBandı}`, `gridSpacingEN12464(d)`, armatür aralığıyla çakışmada yarım hücre kaydırma. Katman `E-AYD-HESAP`. Komutlar: HESAPYUZEY, GOREVALANI. | 4 | Y |
| Görev alanı, yakın çevre, arka plan | Yakın çevre en az 0,5 m bant, arka plan en az 3 m bant (oda sınırıyla kırpılır). Yakın çevre Em değeri görev Em'ine bağlı tablodan, Uo ≥ 0,40; arka plan Em ≥ yakın çevrenin 1/3'ü, Uo ≥ 0,10. Değerler ikincil kaynaktan, doğrulanmalı ([Helvar](https://helvar.com/wp-content/uploads/2021/05/Helvar_New_Norm_Whitepaper.pdf), [Fagerhult](https://www.fagerhult.com/knowledge/light-planning/en-12464-1/calculation-areas/lighting-of-immediate-surrounding-area/)). | **Yok** | `deriveSurroundings(task, room)`: mevcut `src/offset2d.js` ile +0,5 / +3 m ofset, kesişim ve fark. Tablo `src/rules/en12464-1.json` içinde. | 2 | Y |
| İstatistikler: Ē, Emin, Emax, Uo (g1), g2, luminans | Uo = Emin/Ē, g2 = Emin/Emax, Lambert yüzeyde L = ρ·E/π. | **Kısmi.** `computeGrid` g2 döndürmüyor | g2 ve L eklenir, hangi motorun kullanıldığı yazılır (doğrudan / radyozite / yansıma sayısı). | 1 | Y |
| Duvar ve tavan aydınlık düzeyi | EN 12464-1:2011 §4.3: duvar Em ≥ 50 lx, tavan ≥ 30 lx, Uo ≥ 0,10 (ofis, eğitim, sağlıkta daha yüksek). 2021'de bu değerler etkinlik tablolarına taşındı. Dolaylı bileşen olmadan sağlanamaz. | **Yok** | Radyozite yamalarının yan ürünü. Radyozite gelmeden önce "alt sınır: yalnız doğrudan" etiketiyle gösterilir. | 2 | Y |
| Silindirik, yarı silindirik Ez/Esz, modelleme | Ez = I·sin ε/(π·d²); tavan armatüründe Ez = I·sinγ·cos²γ/(π·h²). Esz = I·(1+cos α)·sin ε/(π·d²). Modelleme oranı Ez/Eh: 2011 §4.6.3'te 0,30–0,60. 2021'de Ēz tablolarda. Ölçüm yüksekliği oturanda 1,2 m, ayaktakinde 1,6 m (doğrulanmalı). | **Yok** | illum.js'de doğrudan pay. Dolaylı pay radyozite final-gather'da sin θ ağırlığıyla. Test: izotrop 1000 cd, γ = 0 → Ez = 0. | 2 | O |
| UGR (CIE 117), nokta | UGR = 8·log10[(0,25/Lb)·Σ L²·ω/p²], 0,0003 < ω < 0,1 sr. Lb = E_ind,göz/π. p Guth konum indeksidir. DIALux: gözlemci 1,2 m, bakış açısı adımı seçilebilir ([DIAL UGR](https://evo.support-en.dial.de/support/solutions/articles/9000116115-ugr), [ZVEI](https://www.licht.de/fileadmin/Publications/ZVEI_Publications/2110_E_ZVEI_UGR_method.pdf)). | **Yok.** main.js ve photometry.md UGR'nin hesaplanmadığını yazar | `src/light/glare.js`: `guthIndex` (Luckiesh–Guth tablosu literatürden yeniden yazılır, kaynak verilir), `ugrAt`. Lb radyoziteden alınır; radyozite yoksa "yaklaşık" etiketli tahmin kullanılır. Komut: UGRNOKTA. | 4 | Y |
| UGR tablo yöntemi (CIE 117 / CIE 190:2010) | Standart odalar 2H–12H, SHR 0,25, ρ kombinasyonları, crosswise/endwise. 1000 lm'ye normalize edilir; düzeltme UGR = UGR_tablo + 8·log10(Φ/1000). | **Yok** | `ugrTable(ph)` → 19 × 10 tablo. Doğrulama: üretici veri sayfasına göre ±1. Açık referans olan Rust `eulumdat` kutusu 0.7+ sürümlerde AGPL'dir; yalnız ayrı süreçte test kâhini olarak kullanılabilir. | 3 | Y |
| Armatür luminans tablosu, örtme açısı, ekranlı işyeri | 2011 §4.5.2 örtme açıları (1–20 kcd/m² → 10° … ≥ 500 → 30°). §4.10'da γ ≥ 65° için 3000/1500 cd/m² sınırları (2021 açısıyla doğrulanmalı). | **Yok** | `luminanceTable(ph)`: γ 45–85°, C 0/45/90. Kural motoruyla denetlenir. | 1 | O |
| Bakım faktörü (CIE 97:2005) | MF = LLMF·LSF·LMF·RSMF. LMF armatür sınıfı (A–F) × ortam × temizlik aralığı, RSMF oda indeksi × dağılım × ortam. | **Kısmi.** MF tek sayı (varsayılan 0,80). photometry.md formülü metin olarak verir | `src/light/maintenance.js`: LED Lx/By enterpolasyonu. Tablolar kullanıcı JSON'udur ve "doğrulanmalı" etiketi taşır. Aynı modül FC'yi (§4) verir. | 3 | O |
| DWG'den oda modeli | DIALux/Relux DWG altlıktan oda konturu, yükseklik, kapı/pencere, mobilya ve ρ alır (varsayılan tavan 0,7, duvar 0,5, zemin 0,2). | **Kısmi.** `src/boundary.js` (BOUNDARY), `model3d.js` 2½B. Oda nesnesi yok | `src/light/room.js`: `Room{ring, H, wp, ρ, openings[], obstacles[]}`. Blok adı desenleriyle kapı/pencere tanıma. `toPatches()`, `toThree()`. Komut: ODA. Pencere nesnesi gün ışığı (§4) ile ortak tanımlanır. | 8 | Y |
| Engel ve gölge (doğrudan bileşen) | Raf, kolon ve mobilya doğrudan ışığı keser. EN 1838 hesabı yalnız doğrudan bileşenle yapılır ama engelleri hesaba katar. | **Yok** | illum.js'e isteğe bağlı görünürlük fonksiyonu: önce 2½B duvar-segment kesişimi, sonra BVH. | 2 | Y |
| Otomatik armatür yerleşimi (alan, çizgi, daire, doldur) | Lümen yöntemiyle N_0 bulunur, SHR sınırında ızgara kurulur, nokta hesabıyla Em ve Uo denetlenir, gerekirse N artırılır. | **Kısmi.** `gridLayout`, `src/arrays.js` | `src/light/layout.js`: `fieldLayout`, `lineLayout`, `circleLayout`, `fillRoom(target)`. Komut: ARMYERLES (tek undo). | 4 | Y |
| UF'in fotometriden hesabı | Standart odada Φ_wp/Φ_lamba hesaplanır. Analitik ön sürüm: integrating sphere E_ind = Φ·ρ/(A·(1−ρ)). | **Kısmi.** UF elle girilir (main.js lümen diyaloğu) | Radyozitenin yan ürünü: `ufTable(ph)`. AYD diyaloğunda "UF'i hesapla" düğmesi. | 3 | Y |
| Işık rengi, Ra, R9, titreşim | EN 12464-1 CCT grupları (< 3300 / 3300–5300 / > 5300 K), tablolarda Ra. 2021 baskısı R9, renk tutarlılığı ve titreşim/stroboskopik etkiye (Pst LM, SVM) değinir. | **Kısmi.** `parseLdt` 26d–26e'yi **okuyor** (`sets[].color/cri`, satır 94) ama kullanmıyor | Rapora CCT ve Ra eklenir, kural Ra ≥ tablo değeri. Pst LM ve SVM GLDF'den alınır, yoksa boş bırakılır. `cctToRgb` view3d ışık rengine bağlanır. | 2 | D |
| EN 12464-1 uygunluk denetimi | Etkinlik profili seçilir (referans no). Em gerekli ve değiştirilmiş (bağlam değiştiricileri), Uo, UGRL, Ra, Ēz, Em,duvar, Em,tavan karşılaştırılır. | **Kısmi.** `LUX_PRESETS` 9 satır, "TS EN 12464-1'e göre doğrulanmalı" notu var | `src/rules/en12464-1.json`: `{ref, ad_tr, Em_req, Em_mod, Uo, UGRL, Ra, Ez, Ewall, Eceil, kaynak_madde, kullanici_dogruladi}`. "Em modified" seçimi için bağlam değiştirici diyaloğu. Rapor tablosu ✓/✗. | 5 | Y |
| Sonuç bayatlama | Armatür taşınınca kayıtlı sonuçlar geçersiz olur. | **Yok.** `extData('photometry').runs` statik | Armatür bağı `src/uid.js` ile, `document.on('change')` olunca "bayat" rozeti, toplu yeniden hesap. | 2 | Y |
| Işık sahneleri ve kontrol grupları | Sahnedeki aydınlık düzeyi her kontrol grubunun %100 sonucunun dim katsayısıyla doğrusal toplamıdır: E = Σ k_g·E_g (radyozite kaynak terimine göre doğrusal). UGR doğrusal değildir, sahne başına yeniden hesaplanır. | **Yok** | `src/light/scenes.js`: grup başına Float32Array sonuç. Varsayılan grup = elektrik devresi (`autocircuit.js`). DALI denetimi: 64 adres, 16 grup. | 5 | O |

---

## 3. Acil, dış alan ve yol aydınlatması

| İşlev | Nasıl çalışır + formül + standart maddesi | VoltCAD durumu + kanıt | Plan | Efor | Değer |
|---|---|---|---|---|---|
| Acil armatür veri modeli | Acil akı = anma akısı × BLF. Sürekli/sürekli olmayan, kendinden akülü/merkezi. EN 1838 hesabı yalnız doğrudan bileşenle yapılır, yansıma 0 kabul edilir ([Relux acil](https://www.relux.com/knowledge-hub/knowledge-db/relux-desktop/emergency-lighting/emergency-lighting-calculation-requirements), [DIAL acil](https://www.dial.de/en-GB/dialux-for-emergency-lighting)). | **Kısmi.** `VC_ACIL_AYD` (symbols.js:32), dinamik armatür "Acil" durumu (:101). BLF ve süre yok | `src/light/emergency.js`: `{emFlux, blf, durationMin, mode, supply}` → `extData('emergency')`. | 2 | Y |
| Kaçış yolu (EN 1838 §4.2) | Genişlik ≤ 2 m: merkez hattında ≥ 1 lx, genişliğin ≥ %50'si olan orta bantta ≥ 0,5 lx, merkez hattında Emax/Emin ≤ 40. Zemin seviyesinde, Ra ≥ 40. Tepki süresi: %50 akı 5 s, %100 akı 60 s. EN 1838:2024 yayımlandı; sürüm farkları (alan tabanlı yaklaşım) doğrulanmalı ([TRILUX](https://trilux.com/en/lighting-practice/indoor-lighting/general-requirements/emergency-lighting/safety-lighting-for-escape-routes)). | **Yok.** Ancak `pointIlluminance` tam olarak gereken hesabı yapar | `routeSamples(polyline, w, step)`, `evalRoute`. Komut: KACISYOLU. Katman `E-ACIL-HESAP`. Başarısız noktaya yakınlaştırma. Canlı mod debounce ile. Tablo `src/rules/en1838.json` (sürüm alanlı). | 4 | Y |
| Anti-panik alanı (§4.3) | Zeminde ≥ 0,5 lx, 0,5 m kenar bandı hariç, oran ≤ 40:1. Alan > 60 m² ise ya da risk değerlendirmesi gerektiriyorsa uygulanır. Izgara için EN 12464-1 kuralı **ödünç alınır** (EN 1838 kendisi ızgara tanımlamaz; arayüzde bu belirtilmeli). | **Yok.** `gridField` ve `computeGrid` yeniden kullanılabilir | `antiPanic(ring)`: 0,5 m içe ofset, h = montaj yüksekliği. > 60 m² uyarısı. | 2 | Y |
| Yüksek riskli görev alanı (§4.4) | Em ≥ max(%10·E_görev, 15 lx), Uo ≥ 0,1, tepki 0,5 s. | **Yok** | `highRisk(ring, Etask, wp)`. Komut: YUKSEKRISK. | 1 | O |
| Vurgu noktaları | Çıkış kapıları, merdiven/kot farkı, yön değişimi, yangın ekipmanı, ilk yardım ve alarm butonları; armatür yatayda ~2 m içinde. Ekipman noktalarında 5 lx (2024'te düşey, doğrulanmalı). | **Yok** | Blok rolü `emphasisPoint` → 2 m mesafe denetimi + illum.js ile düşey E. | 3 | Y |
| Güvenlik işaretleri (§4.5, ISO 7010/3864) | Görüş mesafesi d = z·h: dıştan aydınlatmalıda z = 100, içten aydınlatmalıda z = 200 (doğrulanmalı). Renkli yüzey ≥ 2 cd/m², Lmax/Lmin ≤ 10, kontrast 5:1–15:1. | **Yok** | `VC_ACIL_YON` sembolleri. `signCoverage`: sektör + görüş hattı (duvar kesişimi `geometry.js` ile). Kapsama hatch ile gösterilir. | 4 | Y |
| Acil kamaşma sınırı | γ = 60–90° bölgesinde montaj yüksekliği kademelerine göre I_max (en düşük kademede kaçış 500 cd, yüksek risk 1000 cd). | **Yok.** `intensity()` taranabilir | `glareCheck(ph, h, kind)`. Tablo en1838.json içinde. | 1 | O |
| Otomatik acil yerleşim, aralık tablosu | Önce zorunlu noktalar, sonra ikili arama ile en büyük S, ardından tam doğrulama. | **Yok** | `spacingTable`, `placeAlongRoute`. Komut: ACILYERLESTIR. Acil devre `autocircuit.js` ile atanır. | 4 | Y |
| Akü, süre, EN 50172 belgeleri | Süre 1 h veya 3 h (ulusal mevzuat). Merkezi akü (EN 50171): C = Σ P·t/(U·η·DoD) × yaşlanma. Test kayıt çizelgesi. Türkiye: Binaların Yangından Korunması Hakkında Yönetmelik (madde numaraları doğrulanmadı). | **Yok.** Pano ve metraj altyapısı var (`panel.js`, `boq.js`) | `batterySizing`, devre türü "acil", METRAJ satırı, test çizelgesi şablonu. | 3 | O |
| EN 12464-2 dış çalışma alanları | §5 tabloları: Em, Uo, GR_L, Ra. Izgara kuralı aynıdır. Projektörlerde eğim ve yönelme. ([içindekiler](https://cdn.standards.iteh.ai/samples/39863/907281ecc5094c1c842d981f9ae9d6cd/SIST-EN-12464-2-2014.pdf)) | **Kısmi.** Yatay ızgara var, eğim ve yönelme yok | illum.js matrisi + `src/rules/en12464-2.json`. Komut: DISALAN. | 3 | Y |
| Glare Rating GR (CIE 112) | GR = 27 + 24·log10(Lvl / Lve^0,9). Lvl = 10·Σ E_göz/θ², Lve = 0,035·ρ·E_hav/π. Göz 1,5 m, bakış 2° aşağı. Üs 0,9 mu 0,8 mi CIE 112 metninden doğrulanmalı ([AGi32](https://docs.agi32.com/AGi32/Content/adding_calculation_points/Calculations_Glare_Rating_Concepts.htm)). | **Yok** | glare.js içinde `grPoint`. | 3 | O |
| Işık kirliliği (CIE 150, EN 12464-2 §4.5) | Çevre bölgeleri E0–E4: pencerede Ev, armatürde I, ULR = γ > 90° akısı / toplam akı. | **Yok.** `luminousFlux` var | `partialFlux(ph, g1, g2)`, pencere hesap noktası, `src/rules/cie150.json`. | 2 | O |
| Spor (EN 12193) | Sınıf I/II/III: Eh, Uo, GR, Ra; TV için kamera yönünde Ev; projektör hedefleme. | **Yok** | Sonraki dalga: `sports.js`, hedef noktadan eğim hesabı, koni görselleştirme. | 8 | D |
| Yol sınıfı seçimi (CEN/TR 13201-1, EN 13201-2) | Parametrik ağırlıklar: M = 6 − ΣV_W. Sınıf tabloları M1–M6, C0–C5, P1–P7, HS, SC, EV. prEN 13201-2:2026 taslağı sürüyor ([özet](https://cost-lonne.eu/solutions/en-13201-explained/)). | **Yok** | `src/rules/en13201-2.json` (2015 ve taslak sürüm alanlı) + sınıf sihirbazı. TR profili (KGM/TEDAŞ şartnameleri) ayrıca, doğrulanmalı. | 3 | Y |
| EN 13201-3 parlaklık hesabı | L = MF·Σ I·r(β, tanγ)·10⁻⁴/H². Izgara: S ≤ 30 m ise N = 10, aksi halde D ≤ 3 m. Şerit başına 3 nokta. Gözlemci 1,5 m yükseklikte, 60 m geride. Uo = Lmin/L̄, Ul şerit ekseninde. Önce ve sonra ≥ 3 armatür katılır. r-tabloları (R1–R4, C1–C2) CIE yayınlarından gelir. | **Yok** | `src/road/en13201-3.js`. r-tabloları **kullanıcı içe aktarımıdır**, dağıtılmaz (§9). Hesap anlık olduğundan worker gerekmez. Komut: YOLHESAP. | 8 | Y |
| TI ve R_EI | TI = 65·Lv/L̄^0,8 (%), 0,05 < L̄ ≤ 5 cd/m². Lv = 9,86·k·Σ E_göz/θ² (1,5°–60°). R_EI = kenar şeridi Ē / bitişik yol şeridi Ē ([DIAL TI](https://dialux4.support-en.dial.de/support/solutions/articles/9000069657-why-is-the-threshold-increment-ti-value-not-calculated-)). | **Yok** | `ti()`, `rei()`. Göz aydınlık düzeyi glare.js ile ortak. | 3 | Y |
| C/P/SC/HS/EV aydınlık düzeyleri | Yarı silindirik Esc = I·(1+cos α)·**sin ε**/(π·d²) (ε düşeyden). Yarı küresel Ehs = I·(1+cos ε)/(4d²). Düşey Ev = I·cos ε/d². | **Yok** | illum.js'de ortak fonksiyonlar (bkz. §2). | — | Y |
| EN 13201-5 enerji göstergeleri | D_P = P/Σ(Ē_i·A_i) [W/(lx·m²)], D_E = Σ P_j·t_j / A [Wh/(m²·yıl)]. | **Yok** | `src/road/en13201-5.js`, dimleme profili. | 1 | O |
| Yol optimizasyonu | H, eğim, overhang ve düzen taranır, her kombinasyonda ikili arama ile en büyük S bulunur. Hedef: km başına armatür sayısı veya D_P minimum. | **Yok** | `src/road/optimize.js` + worker. Seçilen satır direkleri yerleştirir, besleme kablosunda gerilim düşümü hesaplanır (VoltCAD'e özgü). | 5 | Y |

---

## 4. Enerji, gün ışığı ve sensör

| İşlev | Nasıl çalışır + formül + standart maddesi | VoltCAD durumu + kanıt | Plan | Efor | Değer |
|---|---|---|---|---|---|
| LENI (EN 15193-1:2017) | W = W_L + W_P. W_L = Σ{Pn·FC·FO·[(tD·FD) + tN]}/1000. W_P = Σ{Ppc·[ty − (tD + tN)] + Pem·te}/1000. LENI = W/A [kWh/(m²·a)] ([REHVA](https://rehva.eu/rehva-journal/chapter/estimation-of-energy-requirements-for-lighting-in-buildings), [CENSE P091](https://build-up.ec.europa.eu/sites/default/files/P091_EN_CENSE_EN_15193_p3245.pdf)). 2007 varsayılanları (tD/tN, FO, parazitik değerler) **doğrulanamadı**. | **Yok.** `lumenCalc` yalnız Ptot ve W/m² verir | `src/light/energy.js` `leni(zones)`. Varsayılanlar `src/rules/en15193-defaults.json` içinde, "doğrulanmalı" etiketiyle. Komut: LENI. Rapor bölümü. Test: FD = FO = FC = 1 ise W_L = Pn·(tD+tN)/1000. | 4 | Y |
| FD gün ışığı çarpanı | Gün ışığından yararlanan bölge → DF sınıfı → enlem ve Em'e bağlı FD,S → kontrol tipine göre FD,C. 2017 sürümünde yöntem değişti. Standart yöntemin LENI'yi DAYSIM'e göre ~%10 düşük tahmin ettiği bildirildi ([Polito](https://iris.polito.it/retrieve/handle/11583/2848334/399626)). | **Yok.** Pencere nesnesi yok | room.js pencere nesnesi → bölge poligonu (planda tarama). Tablolar JSON'da. | 6 | Y |
| Parazitik enerji | Ppc: kontrol bekleme gücü, Pem: acil şarj gücü. | **Yok** | Acil armatür sayımı `count.js` ile, sürücü bekleme gücü katalogdan. | 1 | O |
| FC (sabit aydınlık düzeyi kontrolü) | Yeni tesisatta fazla akı dimlenir; FC, MF ve bakım çevrimine bağlı ortalama güç oranıdır (≈ (1+MF)/2, bellekten, doğrulanmalı). | **Yok** | maintenance.js integral olarak hesaplar. | (§2'de) | O |
| LPD ve kıyas | LPD = ΣP/A, normalize LPD = ΣP/(A·Ē/100). BEP-TR ulusal referansları doğrulanmadı. | **Kısmi.** AYD'de var, FOTOMETRI'de yok. EULUMDAT gücü (26f) yalnız diyalogda gösteriliyor (ext/photometry.js:91) | FOTOMETRI sonucuna Ptot, LPD ve LPD/100 lx eklenir. `src/rules/lpd-limits.json` (varsayılan boş + örnek). | 1 | Y |
| Gün ışığı faktörü (DF), CIE kapalı gök | DF = Ei/Eo·100. Kapalı gök: L(θ) = Lz·(1 + 2·sinθ)/3. Bileşen yöntemi: SC + ERC + IRC. BRE: IRC = 0,85·W/(A·(1−R))·(C·Rfw + 5·Rcw). | **Yok** | `src/light/daylight.js`. Aşama 1: pencere integrali + BRE. Aşama 2: BVH ile engeller (worker). Aşama 3: radyozite iç yansıması. | 12 | Y |
| EN 17037 gün ışığı yeterliliği | Yöntem 1: D_T = E_T / Ev,d,med · 100. Türkiye için 81 ilin medyan değerleri TurTMY'den hesaplanmış (Ankara 22 598 lx, standartta 19 000 lx) ([ABMYO 2023](https://dergipark.org.tr/en/download/article-file/3158025)). Görüş, güneşlenme ve DGP ayrı konulardır ([VELUX](https://designingwithdaylight.velux.com/en/15-using-en-17037)). | **Yok** | `src/light/en17037.js`: il tablosu atıfla yeniden girilir. "Alanın %x'inde D ≥ D_T" denetimi. | 5 | O |
| Gök modelleri ve güneş konumu | CIE S 011 / ISO 15469 15 gök tipi, Perez, NOAA/NREL SPA, Tregenza 145 parça. | **Yok** | `src/light/sky.js`. Test: kapalı gökte zenit/ufuk oranı 3:1. Güneş yolu view3d'de. | 5 | O |
| Saatlik gün ışığı + sensör enerji simülasyonu | DIALux evo 11 "Energy": sensör, kullanım ve saatlik hesapla kWh, CO₂ ve para; Fraunhofer IBP ile geliştirildi ([DIAL basın](https://www.dial.de/en-GB/press/new-in-dialux-energy-saving-with-dialux-evo-11)). Açık eşdeğeri: gün ışığı katsayıları E(t) = DC·S(t) + EPW iklim verisi. | **Yok** | `daylight-dc.js` + `epw.js` + kontrol eğrileri. Ağır iş, sonraki dalga. | 25 | O |
| Varlık/hareket sensörü kapsama (ReluxSensor / SensCalc mantığı) | Algılama alanı montaj yüksekliğiyle ölçeklenir, hareket türüne göre (teğetsel, radyal, oturma) ayrılır (IEC 63180). Kapsanan ve kapsanmayan alan, engel etkisi gösterilir; SensCalc tasarrufu SIA 387/4 ile hesaplar ([Relux sensörler](https://relux.com/knowledge-hub/knowledge-db/relux-desktop/sensors/about-sensors), [SensCalc](https://relux.com/senscalc)). | **Yok.** Yalnız VC_DUMAN ve VC_ISI | Semboller VC_PIR_TAVAN, VC_PIR_DUVAR, VC_ISIK_SENSOR. `src/light/sensors.js`: ızgara kapsama + görüş hattı, greedy öneri. Katman `E-AYD-SENSOR`. Veri GLDF sensör bölümünden ya da kullanıcı CSV'sinden. | 10 | Y |
| Maliyet, enerji, CO₂ ve geri ödeme | Yıllık maliyet = W·c_e + bakım. Geri ödeme = ek yatırım / yıllık tasarruf. Senaryolar karşılaştırılır. | **Yok.** `boq.js` yalnız adet/boy | Dalga 2 "canlı metraj + maliyet" (`data/prices/*.csv`) ile **birleştirilir**, ayrı modül yazılmaz. | 2 | Y |

---

## 5. Veri, görselleştirme ve BIM

| İşlev | Nasıl çalışır + formül + standart maddesi | VoltCAD durumu + kanıt | Plan | Efor | Değer |
|---|---|---|---|---|---|
| LDT/IES genişletme | Tip B → C dönüşümü (cosγ = cosV·cosH), TILT=INCLUDE çarpanı, EULUMDAT çoklu lamba seti. EN 13032-1/-2 veri biçimi ve sunumu. LM-63-19 son ASCII sürüm olacak ([ANSI blog](https://blog.ansi.org/ansi/standard-file-photometric-data-ies-lm-63-19/)). | **Kısmi.** photometry.md: TILT=INCLUDE, tip A/B ve 2. lamba seti desteklenmiyor | illum.js biriminde (tip B → C), parse genişletmesi + sentetik testler. | (illum.js'de) | Y |
| TM-33 okuma, LDT/IES yazma | TM-33-23 XML tabanlıdır (ücretli IES standardı). | **Yok** | `photometry-io.js`: `writeLdt`, `writeIes2019`, gidiş-dönüş testi. TM-33 için DOMParser. | 4 | O |
| GLDF içe aktarma | ZIP + product.xml (Header, GeneralDefinitions: Files, Photometries, LightSources, ControlGears, Emitters, Geometries, Sensors; ProductDefinitions: Variants). Acil, sensör, spektrum ve bakım verisi taşır. XSD deposu MIT, sürüm 1.0 öncesi ([GitHub](https://github.com/globallightingdata/gldf), [gldf.io](https://gldf.io/)). | **Yok.** Yalnız ldt/ies dosya seçici (ext/photometry.js:70) | `src/light/gldf.js`: mevcut fflate + DOMParser → varyant modeli → `parsePhotometry`. Katalog adaptörü. Sürüm toleranslı ayrıştırıcı. Test fixture'ları: depodaki MIT örnekler. | 5 | Y |
| L3D geometri | .l3d = ZIP: structure.xml + OBJ/MTL. Joints (hedefleme), LightEmittingObjects ve Surfaces. MIT, telif "DIAL - RELUX" ([GitHub](https://github.com/globallightingdata/l3d)). | **Yok** | `l3d.js` + view3d eklentisi (`registerView3DAddon`, three OBJLoader 0.187'de var). Joint → eğim özniteliği. | 3 | O |
| Kapalı katalog biçimleri (ULD, ROLF, eklentiler) | DIAL/Relux'a özel. | Bilinçli olarak yok | **Uygulanmayacak.** Tersine mühendislik yapılmaz. | 0 | — |
| Kullanıcı armatür kütüphanesi | Tip = fotometri + Φ + P + boyut + CCT/Ra + IP/IK + bakım. | **Dalga 2'de planlı** (`catalog.js` henüz yok) | Katalogda "armatür" ve "sensör" türleri, klasörden toplu içe aktarma. | (Dalga 2) | Y |
| Polar LVK, kartezyen eğri, koni diyagramı | C0/180 ve C90/270 cd/klm. Koni: D = 2·h·tan(γ½), E = I(0)/h². | **Yok** | `photometry-plot.js` → SVG (diyalog, rapor) ve DXF (`E-AYD-LVK`). Komut: LVK. | 3 | Y |
| Fotometrik katı (3B) | r = I(C,γ)/Imax küresel ağ. | **Yok** | view3d eklentisi, 5° × 5° ağ. IESSpotLight yalnız WebGPU'da çalıştığı için kullanılmaz. | 2 | O |
| İzolüks ve değer ızgarası | Marching squares. | **Tam.** `isolines`, `chain`, `photometryEntities`, testler | Eğri üstü etiket, Chaikin yumuşatma, otomatik Ē ve 0,6·Ē düzeyleri. | 1 | O |
| Sahte renk 2B/3B + lejant | Değer → renk (doğrusal/log), viridis/cividis. 2B'de SOLID hücre (gerçek renk), 3B'de vertexColors. | **Yok** | `falsecolor.js` + `lightviz3d.js`. | 3 | Y |
| Aydınlatma raporu PDF | Kapak, armatür listesi ve veri sayfası (LVK, UGR tablosu), oda özeti (hedef/gerçek ✓/✗), sahte renk, izolüks, değer ızgarası, sahne/grup tabloları, LENI, kullanılan motor ve kabuller. Kendi düzenimiz tasarlanır, şablon kopyalanmaz. | **Kısmi.** "3A" tablo (ext/photometry.js:386-391). `pdfdoc.js`'de görüntü gömme yok | `lightreport.js` + `elreport` "Aydınlatma" bölümü + pdfdoc'a DCT/Flate görüntü gömme. | 7 | Y |
| Fotogerçekçi render | three-gpu-pathtracer (MIT), three IESLoader ile IES ışık. | **Yok** | İsteğe bağlı eklenti, dinamik import. "Hesap değildir" etiketi. | 5 | D |
| Radiance `.rad` dışa aktarma | Oda yüzeyleri + `ies2rad` + `.pts` + betik. Sonuçlar `rtrace -I` ile. | **Yok** | `export-rad.js`. Kullanıcı Radiance'ı kendisi kurar. Geliştirici tarafında referans test aracı. | 3 | O |
| IFC armatür eşlemesi | IfcLightFixture(+Type), Pset_LightFixtureTypeCommon, IfcLightSourceGoniometric, IfcLightIntensityDistribution. İçe aktarımda IfcSpace → Room. DIALux evo IFC 2x3 ve kısmi IFC4 destekler ([DIAL IFC](https://www.dial.de/en-GB/news/dialux-evo-132-even-stronger-in-ifc-based-planning)). | **Yok.** Dalga 3'te `ifc-export.js` (web-ifc, MPL-2.0) planlı | Dalga 3 planına bu eşlemeler eklenir. Hesap sonucu özel Pset olarak yazılır. | 10 | O |
| STF alışverişi | Eski CAD ↔ DIALux biçimi. evo içe aktarır, dışa aktarmaz. Resmî açık belge yok ([DIAL STF](https://evo.support-en.dial.de/support/solutions/articles/9000073195-stf-data-exchange)). | **Yok** | Açık belge bulunmazsa yapılmayacak; IFC tercih edilir. | (3) | D |

---

## 6. Hesap çekirdeği mimarisi önerisi

### 6.1 Dosya düzeni (tek kural)

- Saf hesap modülleri `src/light/` altında toplanır: `illum.js`, `calcsurf.js`, `room.js`, `radiosity.js`, `glare.js`, `emergency.js`, `maintenance.js`, `scenes.js`, `energy.js`, `gldf.js`, `l3d.js`, `falsecolor.js`, `photometry-plot.js`. Yol aydınlatması `src/road/` altındadır.
- İşçiler, mevcut `src/parser.worker.js` desenine göre kaynak modülün yanında durur: `src/light/radiosity.worker.js`, `src/light/daylight.worker.js`, `src/road/optimize.worker.js`. `src/workers/` klasörü açılmaz.
- Komutlar ve diyaloglar `src/ext/` altındaki eklentilerdedir (`lightcalc.js`, `emergency.js`, `road.js`, `lightviz.js`), ext-api üzerinden bağlanır: `registerReportSection`, `registerView3DAddon`, `extData`.
- Kural verisi `src/rules/*.json` altındadır (Dalga 2 planıyla aynı), katalog verisi `data/catalog/*.json` altındadır. `src/photometry.js` geriye uyum için kalır ve illum.js'i çağırır.

### 6.2 Veri modeli

```text
LuminaireType { id, hash(ph dosyası), ph, flux, power, dims{L,W,H, emitL, emitW}, cct, ra,
                pstLM?, svm?, maint{Lx,By,ratedH, lmfClass}, emergency?{emFlux, blf, durationMin} }
LuminaireInstance { uid, typeId, pos{x,y,z}, rotZ, tilt, roll, aim?{x,y,z}, fluxScale,
                    controlGroup, circuitRef }          // uid → src/uid.js
Room { id, ring[], H, wp, rho{ceil,wall,floor}, openings[{wallIdx, offset, w, sill, head, tau, kind}],
       obstacles[{kind:'box'|'extrude', geom, rho}], profileRef (en12464-1.json), MF }
CalcSurface { id, kind:'task'|'surround'|'background'|'wall'|'ceiling'|'free'|'route'|'antipanic',
              poly3D, normal, measure:'Eh'|'Ev'|'Eperp'|'Ez'|'Esz'|'Ehs'|'L', edgeBand, spacing|'auto' }
Patch (radyozite) { surfId, center, normal, area, rho, Edir, M (çıkış), Munshot }
Result { surfId, engine:'direct'|'radiosity', bounces, perGroup: Float32Array[], stats{Eavg,Emin,Emax,Uo,g2},
         stale:boolean, inputsHash }
```

Saklama `extData('lightcalc')` içinde `{types, instances, rooms, surfaces, scenes, results}` olarak yapılır. Fotometri dosyaları hash'le ve fflate ile sıkıştırılarak gömülür.

### 6.3 Algoritmalar

1. **Doğrudan bileşen (illum.js).** Her armatür için yerel çerçeve şöyle kurulur: R = Rz(rotZ)·Ry(tilt)·Rx(roll). Hesap noktası p ve yüzey normali n için:
   - Armatürden noktaya vektör v = p − pos, uzaklık d = |v|.
   - Bu vektör yerel çerçevede (C, γ) açılarına çevrilir ve fotometriden I(C,γ) okunur.
   - E = fluxScale·MF·I(C,γ)·max(0, −v̂·n)/d².
   - Silindirik: Ez = I·sin ε/(π·d²), ε düşey eksene göre açıdır.
   - Yarı silindirik: Esz = I·(1+cos α)·sin ε/(π·d²).
   - Yarı küresel: Ehs = I·(1+cos ε)/(4d²).
   - Göz düzleminde: E_göz = I·cos θ/d².

   Ek kurallar:
   - Alan kaynakta d < 5·max(emitL, emitW) ise kaynak n×m alt kaynağa bölünür.
   - İsteğe bağlı görünürlük fonksiyonu `visible(pos, p)` önce 2½B duvar kesişimiyle, sonra BVH ile çalışır.
   - Tip B fotometri yüklenirken tip C'ye çevrilir. TILT çarpanı eğime göre uygulanır.
2. **Radyozite (radiosity.js + worker).**
   - Yama ayrıklaştırma: kenar ≤ min(0,25 m, d_oda/20). Gradyanın yüksek olduğu yerlerde ikiye bölünür (ileride Hanrahan 1991 hiyerarşik radyozitesi).
   - Form faktörleri, Aşama A (kutu oda): paralel ve dik dikdörtgenler için analitik çözüm. Aşama B (genel): three-mesh-bvh üzerinde kosinüs ağırlıklı Monte Carlo, yama başına 256–1024 ışın. Karşılıklılık A_i·F_ij = A_j·F_ji ile düzeltilir.
   - Kaynak terimi, yama merkezinde illum.js'den gelen E_dir'dir. Her kontrol grubu ayrı çözülür, sahneler doğrusal toplamla elde edilir.
   - İlerlemeli iyileştirme: en büyük A·Munshot değerine sahip yama ateşlenir. Ateşlenmemiş enerji toplam akının %0,1'inin altına inince durulur.
   - Hesap noktalarında final gather: kosinüs ağırlıklı yarım küre örneklemesiyle **E_ind = π·ortalama(L)**, L = M/π. Ez için tüm küre örneklenir, sin θ ağırlığı kullanılır.
   - İşçi protokolü: `{cmd:'solve', patches: Float32Array (transferable), lums, opts}` → `progress` (kalan enerji) → `done {M, perGroup}`. `cancel` desteklenir.
   - Ölçek: 10–50 bin yama saf JS ile işlenebilir. Daha büyük modellerde WASM (Rust/wasm-bindgen) değerlendirilir, WebGL hemicube alternatif yoldur.
3. **UGR (glare.js).**
   - Her armatür için göze görünen alan A_p = emitL·emitW·cos(θ_görünüm) (yan yüzeyler dahil). L = I(göze doğru)/A_p, ω = A_p/r², p = Guth indeksi (T/R ve H/R'den çift doğrusal enterpolasyon). Tablo dışı kalan armatürler hesaba katılmaz.
   - Lb = E_ind,göz/π. Değer radyozite final-gather'dan gelir; radyozite yoksa "yaklaşık" etiketli tahmin kullanılır.
   - Tablo yöntemi (CIE 190) standart odaları kurar, Lb'yi oda formülüyle hesaplar ve 1000 lm'ye normalize eder.
4. **Yol (en13201-3.js):** r(β, tanγ) tablosu (kullanıcı içe aktarır), gözlemci kurgusu, TI ve R_EI. Saf JS'tir, çalışması anlıktır.

### 6.4 Doğrulama hattı

| Test | Referans | Tolerans |
|---|---|---|
| İzotrop 1000 cd, h = 2 m → 250 lx (mevcut) | elle | %0,1 |
| Eğik ve düşey yüzey, Ez ve Esz için 45° vakaları | elle türetilmiş formül | %0,5 |
| Dikdörtgen alan kaynak form faktörü (paralel ve dik) | analitik form faktörü formülleri | %1 |
| Kapalı küre/küp, ρ = 0,5: E_ind = Φ·ρ/(A·(1−ρ)), enerji korunumu | analitik | %2 |
| CIE 171:2006 benzeri test sahneleri: nokta kaynak, alan kaynak, karşılıklı yansıma | Kendi kurduğumuz analitik geometriler (CIE metni kopyalanmaz). **Durum numaraları (ör. "durum 5 = karşılıklı yansıma") belgeden doğrulanmalı.** Ashdown errata listesi dikkate alınır ([lightinganalysts](https://lightinganalysts.com/how-to-guide/cie-1712006-errata/)) | %2–5 |
| Aynı sahnede Radiance `rtrace -I` | pyradiance (yalnız geliştirici ortamında, ürüne girmez) | %5 |
| UGR tablosu | Üretici veri sayfası (aynı LDT) | ±1 UGR |
| EN 13201-3 basit düzen | elle hesaplanmış izotrop armatür + tek r değeri | %1 |

Doğrulama sonuçları `docs/features/lightcalc-validation.md` dosyasında yayımlanır. Bağımsız çalışmalar DIALux ve Relux'u da bu yolla doğrulamıştır: [Relux NTUA raporu](https://relux.com/assets/static/global/documents/ReluxDesktop_validation_report_Final.pdf), [DIALux 4.12/evo 4.1 karşılaştırması](https://informahealthcare.com/doi/abs/10.1080/15502724.2015.1061438).

---

## 7. Yol haritası

### 7.1 Dalga 2d: 12 paralel iş birimi (≈ 82 iş günü)

Dalga 2'nin `src/rules.js` ve `src/catalog.js` modülleri henüz yok. Birimler bunlara **ince adaptörlerle** bağlanır: kural JSON'unu doğrudan okuyan geçici bir yükleyici ve tek dosyalık bir tip sözlüğü kullanılır. Dalga 2 bittiğinde adaptörler değiştirilir.

| # | Birim | Dosyalar | Efor | Bağımlılık | Çıktı / kabul ölçütü |
|---|---|---|---|---|---|
| L1 | **3B armatür çekirdeği + çoklu tip** | `src/light/illum.js`, `src/photometry.js` (sarmalayıcı), `src/ext/photometry.js` (tip çözümü), `tests/illum.test.js` | 6 | — (temel) | Armatür başına z, dönüş ve eğim; Eh, Ev, Ez, Esz, Ehs, E_göz; tip B → C; TILT; çoklu lamba seti; hash'li çoklu fotometri saklama. Eski testler aynen geçer. |
| L2 | **Hesap yüzeyleri + EN 12464-1 ızgarası** | `src/light/calcsurf.js`, `src/ext/lightcalc.js` | 5 | L1 arayüzü | Otomatik p (§5.4), kenar bandı, görev alanı / yakın çevre / arka plan, g2, L, HESAPYUZEY ve GOREVALANI komutları. |
| L3 | **Bakım faktörü + FC** | `src/light/maintenance.js`, diyalog düğmesi | 3 | — | LLMF/LSF/LMF/RSMF, FC; tablolar kullanıcı JSON'u. |
| L4 | **GLDF + L3D içe aktarma** | `src/light/gldf.js`, `src/light/l3d.js`, `src/ext/gldf.js`, fixture'lar | 8 | L1 tip modeli | Mevcut fflate kullanılır; varyant seçimi; acil ve sensör verisi; L3D view3d'de. |
| L5 | **EN 1838 acil aydınlatma paketi** | `src/light/emergency.js`, `src/ext/emergency.js`, `src/rules/en1838.json` | 8 | L1 (mevcut çekirdekle de başlanabilir) | Kaçış yolu, anti-panik, yüksek risk, kamaşma tablosu, vurgu noktaları, işaret kapsamı. Komutlar: KACISYOLU, ANTIPANIK, YUKSEKRISK. |
| L6 | **Görselleştirme** | `src/light/falsecolor.js`, `src/light/photometry-plot.js`, `src/ext/lightviz.js` | 6 | L1 | Polar LVK (SVG + DXF), 2B/3B sahte renk + lejant, fotometrik katı, izolüks iyileştirmeleri. |
| L7 | **UGR + armatür luminans tablosu** | `src/light/glare.js`, `tests/glare.test.js` | 8 | L1 (Lb için L9 isteğe bağlı) | UGR noktası (UGRNOKTA), CIE 190 tablosu, luminans tablosu; doğrulama ±1. |
| L8 | **Oda modeli** | `src/light/room.js`, `src/ext/room.js` | 8 | L2 | ODA komutu; ρ, açıklıklar, engeller; `toPatches()`, `toThree()`; pencere nesnesi gün ışığıyla ortak. |
| L9 | **Radyozite Aşama A + işçi + analitik testler** | `src/light/radiosity.js`, `src/light/radiosity.worker.js`, `tests/radiosity.test.js` | 12 | L1, L8 arayüzü | Kutu odada analitik form faktörü, ilerlemeli çözüm, final gather, grup başına sonuç; küre/küp testleri; UF tablosu ile duvar/tavan E. |
| L10 | **Sahneler + kontrol grupları + bayatlama** | `src/light/scenes.js`, `src/uid.js` entegrasyonu | 5 | L1 | Doğrusal süperpozisyon; grup = devre varsayılanı; DALI 64/16 denetimi; "bayat" rozeti ve toplu yeniden hesap. |
| L11 | **Enerji: LPD + LENI (basit) + elektrik bağı** | `src/light/energy.js`, `src/rules/en15193-defaults.json`, `src/rules/lpd-limits.json` | 6 | L1, L10 | FOTOMETRI sonucunda LPD; LENI komutu; devre yükü ve sürücü ani akımı uyarısı (MCB başına sürücü sayısı). |
| L12 | **Aydınlatma raporu + uygunluk tabloları** | `src/light/lightreport.js`, `src/pdfdoc.js` (görüntü gömme), `src/rules/en12464-1.json` şablonu | 7 | L2, L5, L6 (ötekiler geldikçe genişler) | Armatür sayfası, oda sayfası (✓/✗), acil sayfası; "kullanılan motor ve kabuller" satırı; sorumluluk notu. |

Toplam: 6+5+3+8+8+6+8+8+12+5+6+7 = **82 iş günü**. Kritik yol L1 → L8 → L9'dur (≈ 26 g). Ekip 4–6 paralel kişiden oluşursa takvim ≈ 4–5 haftadır. İlk hafta yalnız L1, L3 ve L5'in doğrudan kısmı başlatılmalıdır.

### 7.2 Sonrası

| Dalga | İş | Efor (g) |
|---|---|---|
| 2e | Radyozite Aşama B: çokgen oda, engeller, three-mesh-bvh (Dalga 3 HLR planından öne alınır), uyarlamalı bölme | 13 |
| 2e | EN 12464-2 dış alan + GR + ışık kirliliği (CIE 150) | 8 |
| 2e | Otomatik yerleşim (ARMYERLES, fillRoom) + UF diyaloğu | 4 |
| 2e | Acil akü / EN 50172 belgeleri + otomatik acil yerleşim | 7 |
| 2f | EN 13201 yol paketi: sınıf seçimi, -3 hesabı, TI/R_EI, -5 enerji, optimizasyon + gerilim düşümü | 20 |
| 2f | Sensör kapsama (ReluxSensor/SensCalc mantığı) + GLDF sensör verisi | 10 |
| 2f | Gün ışığı: DF + BRE IRC, gök modelleri, EN 17037, FD (LENI'ye bağlanır) | 23 |
| 3 | Saatlik gün ışığı ve sensör enerji simülasyonu (EPW/TurTMY) | 25 |
| 3 | IFC armatür eşlemesi (web-ifc), Radiance `.rad` dışa aktarımı, path tracer render | 18 |
| 3 | TM-33, LDT/IES yazıcı, spor (EN 12193), CCT/Ra/titreşim raporu | 15 |
| İsteğe bağlı | Melanopik metrikler (CIE S 026), tünel (CIE 88), devreye alma ölçüm karşılaştırması. Ticari araçlarda bulunup bulunmadıkları doğrulanmadı. | — |
| Sürekli | "TR profili" veri paketi: Binaların Yangından Korunması Hakkında Yönetmelik acil aydınlatma maddeleri, BEP-TR, TS EN serisi; madde numaraları kullanıcı tarafından doğrulanır | 3 |

---

## 8. Açık kaynak benzerleri ve dersler

Lisanslar eleştirmen denetiminde depo dosyalarından ve crates.io'dan 2026-11-30'da doğrulandı. "Doğrulanmalı" yazanlar netleşmedi.

| Proje | Lisans (doğrulanmış durum) | Kullanım biçimi | Ders |
|---|---|---|---|
| [Radiance (LBNL)](https://github.com/LBNL-ETA/Radiance) | Radiance Software License v2.0 (Radiance 6.1), **BSD-3-Clause-LBNL** biçiminde. "Radiance" adını kullanma yasağı **yok**; UC/LBNL/DOE adlarıyla onay yasağı ve "Enhancements" hibe maddesi var. Ad kısıtı eski v1.0'daydı ([License.txt](https://raw.githubusercontent.com/LBNL-ETA/Radiance/master/License.txt)). | Harici süreç (kullanıcı kurar) ve referans/doğrulama. Gömme lisans olarak mümkün, ancak paket boyutu ve platform nedeniyle önerilmez. | Relux ışın izlemesi bunun değiştirilmiş hâlidir. Irradiance cache, `-ab` ve `rtrace -I` doğrulamada altın standarttır. |
| [pyradiance](https://github.com/LBNL-ETA/pyradiance) | Radiance Software License v2.0 ([license.txt](https://raw.githubusercontent.com/LBNL-ETA/pyradiance/main/license.txt)) | Yalnız geliştirici ortamında referans değer üretmek için | CI'da referans E değerlerini sabit veri olarak tests/ altına koymak. |
| [Accelerad](https://github.com/nljones/Accelerad) | Depodaki License.txt Radiance SL **v1.0** (ad maddeli). Ayrıca ikili dağıtım EULA'sı ve OptiX/CUDA çalışma zamanı var. | Kullanılmaz, dağıtılmaz | GPU ışın izleme 10–100 kat hız verir. VoltCAD için karşılığı WebGL/WebGPU hemicube veya foton atışıdır. |
| [three-gpu-pathtracer](https://github.com/gkjohnson/three-gpu-pathtracer) | MIT (doğrulandı) | İsteğe bağlı bağımlılık, görsel render | IES ışık destekler, fotometrik kalibrasyonu yoktur; "hesap değildir" diye sunulmalı. |
| [three-mesh-bvh](https://github.com/gkjohnson/three-mesh-bvh) | MIT (doğrulandı) | Bağımlılık: radyozite, gün ışığı, sensör görüş hattı, HLR | Tek bağımlılıkla birden çok dalgaya hizmet eder; Dalga 3'ten öne alınmalı. |
| three.js IESLoader / OBJLoader | MIT (three 0.187 içinde mevcut) | Mevcut bağımlılık | IESSpotLight yalnız WebGPU'da çalışır; kendi `intensity()` ağımız daha taşınabilir. |
| fflate | MIT, three ile geliyor (`export3d.js:14`) | GLDF/L3D açma | Yeni bağımlılık gerekmez. |
| [GLDF](https://github.com/globallightingdata/gldf) / [L3D](https://github.com/globallightingdata/l3d) | MIT (doğrulandı). gldf.io'daki "All rights reserved" ibaresi site içeriği içindir. | Biçimi uygulamak, XSD ile doğrulama | Üretici verisini DIALux/Relux veritabanı olmadan almanın yasal yolu. Varyant modeli tip kataloğuna doğrudan uyar. |
| [gldf-rs](https://crates.io/crates/gldf-rs) | Güncel 0.4–0.5 sürümleri **AGPL-3.0-or-later**, eski sürümler GPL-3.0-or-later (raporlardaki "MIT" iddiası yanlıştı) | Kod gömülmez; yalnız ayrı süreçte karşılaştırma | Kenar durumlarını öğrenmek için okunabilir. |
| [l3d_rs](https://crates.io/crates/l3d_rs) | GPL-3.0-or-later | VoltCAD GPL-3.0-or-later ile uyumlu ama gerek yok (JS daha basit) | — |
| [eulumdat (Rust)](https://crates.io/crates/eulumdat) | 0.7.x–0.8.1 **AGPL-3.0-or-later**; yalnız 0.1–0.2 MIT OR Apache-2.0 | Yalnız ayrı süreçte UGR tablosu test kâhini | UGR tablo hesabının açık bir örneği. |
| [Ladybug / honeybee-radiance](https://github.com/ladybug-tools/honeybee-radiance) | AGPL-3.0 (doğrulandı) | Kod alınmaz | Sensör ızgarası, oda ve açıklık veri modeli (HBJSON) ve gün ışığı metrikleri tasarım örneğidir. |
| [OpenStudio / EnergyPlus](https://github.com/NREL/OpenStudio) | BSD-3 **artı "OpenStudio(R)" ad ve marka maddesi** (değiştirilmiş sürüm aynı adla anılamaz) | Kavram ve EPW biçimi | Aydınlatma programları ve DaylightingControls modeli LENI tasarımına örnektir. |
| [web-ifc](https://github.com/ThatOpen/engine_web-ifc) / IfcOpenShell | MPL-2.0 / LGPL-3.0+ | Dalga 3 IFC; IfcOpenShell yalnız testte | IFC çalışma biçimi değil, alışveriş biçimidir. |
| LuxCoreRender | Apache-2.0 (bellekten, doğrulanmalı) | Kullanılmaz | Spektral render C++ yığını gerektirir, Electron için ağırdır. |
| d3-contour | ISC | Karşılaştırma | Mevcut `isolines` için eyer hücresi referansı. |

**Genel dersler:**

1. DIALux, Relux ve AGi32'nin üçü de bağımsız doğrulama raporu yayımlıyor. VoltCAD'in güvenilirliği de bir doğrulama belgesine dayanmalı.
2. Ticari araçların hepsinde hesap ile görselleştirme ayrıdır: sayısal motor (radyozite veya foton atışı) bir yanda, render (ışın izleme) öbür yanda.
3. Kontrol gruplarının doğrusal süperpozisyonu sahne hesabını ucuzlatır.
4. Açık veri yolu GLDF'tir. Veritabanı dağıtmak hem hukuki hem bakım yükü getirir.

---

## 9. Hukuki notlar ve dürüst sınırlar

**Tescilli yazılımlar.** DIALux evo (DIAL GmbH) ve ReluxDesktop, ReluxSensor ve SensCalc (RELUX Informatik AG) kapalı kaynaklıdır.
- Kodları, arayüz metinleri, simgeleri, rapor şablonları ve armatür/sensör veritabanları kopyalanmaz.
- Kapalı biçimler (ULD, ROLF, katalog eklentileri) okunmaz ve tersine mühendislikle çözülmez.
- İşlevler yalnız kamuya açık bilgi bankası, basın bülteni, forum ve doğrulama raporlarından öğrenildi. Hesap yöntemleri (radyozite, foton atışı, UGR formülü, süperpozisyon) bilimsel yöntemlerdir.
- Ürün adları yalnız karşılaştırma amacıyla anılır; mevcut `main.js` ve `photometry.md` kullanımı kabul edilebilir. "DIALux uyumlu", "Relux eşdeğeri" gibi ifadeler marka sorunu yaratır. Bunların yerine "EN 12464-1'e göre hesap" denir.

**Standartlar telifli metinlerdir.** EN 12464-1/-2, EN 1838, EN 50172, EN 13201, EN 15193, EN 17037, EN 13032, CIE 97/112/117/150/171/190 ve IES LM-63/TM-33 bu kapsamdadır.
- Koda ve belgelere yalnız madde numarası, formül (formüller telifle korunmaz) ve kendi ifademiz girer.
- Sayısal sınır tabloları gömülü ve doğrulanmamış değerler olarak dağıtılmaz. Bunun yerine `src/rules/*.json` paketlerine `{surum, kaynak_madde, kullanici_dogruladi}` alanlarıyla konur ve kullanıcının lisanslı TS EN nüshasından doğrulanır.
- Raporlardan birindeki "sayılar telif kapsamında değildir, genellikle kabul görür" ifadesi riskli bulunduğu için bu belgede benimsenmedi.
- CIE r-tabloları (yol) kullanıcı içe aktarımıdır; kurulumla dağıtılmaz.

**Doğrulama dili.** "CIE 171:2006 test durumlarıyla doğrulandı (validated)" denir, "sertifikalı" denmez. VoltCAD resmî bir sertifika almış değildir; DIALux veya Relux'tan bağımsız bir hesaptır. Sonuçlar ticari araçlarla birebir aynı çıkmayabilir, çünkü yansıma modeli, ızgara ve alan kaynak bölme farklıdır. Doğrulama belgesi farkları açıkça yazmalıdır.

**Üretici verisi.** LDT, IES ve GLDF dosyaları üreticinin kullanım koşullarına tabidir. VoltCAD bunları paketleyip dağıtmaz. Kullanıcı kendi projesine gömer, bu onun sorumluluğundadır. Fixture'lar sentetik dosyalar ya da GLDF deposundaki MIT örneklerdir. EULUMDAT ve LM-63 fiilen açık biçimlerdir, ancak LM-63 ve TM-33 standart metinleri ücretlidir.

**Lisans uyumu (VoltCAD GPL-3.0).**
- Uyumlu: MIT (GLDF, L3D, three, three-mesh-bvh, three-gpu-pathtracer, fflate), ISC (d3-contour), MPL-2.0 (web-ifc) ve BSD-3-LBNL (Radiance SL v2.0).
- Kod alınmaz ya da gömülmez: AGPL bileşenleri (Ladybug, gldf-rs 0.4+, eulumdat 0.7+). Accelerad dağıtılmaz. OpenStudio değiştirilirse adı kullanılamaz.

**Mühendislik sorumluluğu.** Acil aydınlatma bir can güvenliği konusudur. Raporlarda şu not korunur: "tasarım yardımıdır; Binaların Yangından Korunması Hakkında Yönetmelik, itfaiye onayı ve mühendis doğrulaması esastır." Hesap kabulleri (doğrudan bileşen, BLF, MF, süre, motor ve yansıma sayısı) rapora yazılır. Radyozite gelene kadar "yalnız doğrudan bileşen: gerçek değerin altında kalır" uyarısı her rapor satırında taşınır.

**Hâlâ doğrulanmamış değerler** (uygulamadan önce birincil kaynak gerekli):
- CIE 171 durum numaraları
- EN 1838:2024'teki değişiklikler (alan tabanlı yaklaşım, vurgu noktalarında düşey 5 lx) ve "Relux 2026.2" notları
- İşaret görüş katsayısı z = 200
- GR üssü (0,9 / 0,8)
- EN 15193:2007 varsayılanları (tD/tN, FO, FC ≈ (1+MF)/2, parazitik değerler)
- Ez ölçüm yükseklikleri (1,2 / 1,6 m)
- Yakın çevre tablosu ve 2021 duvar/tavan/Ēz değerleri
- EN 12464-1:2021 ızgara maddesinin numarası (§5.4)
- DIALux evo'nun sahne başına UGR davranışı
- Türk mevzuatı madde numaraları

---

### Başlıca kaynaklar

- DIAL: [evo hesap yöntemi PDF](https://www.dialux.com/fileadmin/documents/DIALux_evo-_New_calculation_method.pdf), [hesap yöntemi KB](https://evo.support-en.dial.de/support/solutions/articles/9000066382-calculation-method-in-evo), [UGR](https://evo.support-en.dial.de/support/solutions/articles/9000116115-ugr), [acil aydınlatma](https://www.dial.de/en-GB/dialux-for-emergency-lighting), [evo 11 enerji](https://www.dial.de/en-GB/press/new-in-dialux-energy-saving-with-dialux-evo-11), [STF](https://evo.support-en.dial.de/support/solutions/articles/9000073195-stf-data-exchange), [IFC](https://www.dial.de/en-GB/news/dialux-evo-132-even-stronger-in-ifc-based-planning)
- Relux: [ışın izleme uzman kipi](https://relux.com/knowledge-hub/knowledge-db/relux-desktop/raytracing/expert-mode), [acil hesap](https://www.relux.com/knowledge-hub/knowledge-db/relux-desktop/emergency-lighting/emergency-lighting-calculation-requirements), [sensörler](https://relux.com/knowledge-hub/knowledge-db/relux-desktop/sensors/about-sensors), [SensCalc](https://relux.com/senscalc), [doğrulama raporu](https://relux.com/assets/static/global/documents/ReluxDesktop_validation_report_Final.pdf), [TI gözlemcisi](https://relux.com/knowledge-hub/knowledge-db/relux-desktop/measuring-objects/observer-ti)
- Standart özetleri: [Fagerhult EN 12464-1](https://www.fagerhult.com/knowledge/light-planning/en-12464-1/calculation-areas/number-of-calculation-points/), [Helvar 2021](https://helvar.com/wp-content/uploads/2021/05/Helvar_New_Norm_Whitepaper.pdf), [ZVEI UGR](https://www.licht.de/fileadmin/Publications/ZVEI_Publications/2110_E_ZVEI_UGR_method.pdf), [TRILUX EN 1838](https://trilux.com/en/lighting-practice/indoor-lighting/general-requirements/emergency-lighting/safety-lighting-for-escape-routes), [EN 13201 özeti](https://cost-lonne.eu/solutions/en-13201-explained/), [CENSE EN 15193](https://build-up.ec.europa.eu/sites/default/files/P091_EN_CENSE_EN_15193_p3245.pdf), [VELUX EN 17037](https://designingwithdaylight.velux.com/en/15-using-en-17037), [STN EN 12464-1:2021 içindekiler](https://normy.normoff.gov.sk/norma/133805/nahlad)
- Türkiye: [81 il medyan dış aydınlık düzeyi, ABMYO 2023](https://dergipark.org.tr/en/download/article-file/3158025)
- Doğrulama: [CIE 171 errata](https://lightinganalysts.com/how-to-guide/cie-1712006-errata/), [DIALux karşılaştırma çalışması](https://informahealthcare.com/doi/abs/10.1080/15502724.2015.1061438)
- Lisanslar: [Radiance](https://raw.githubusercontent.com/LBNL-ETA/Radiance/master/License.txt), [pyradiance](https://raw.githubusercontent.com/LBNL-ETA/pyradiance/main/license.txt), [OpenStudio](https://raw.githubusercontent.com/NREL/OpenStudio/develop/LICENSE.md), [eulumdat](https://crates.io/crates/eulumdat), [gldf-rs](https://crates.io/crates/gldf-rs), [l3d_rs](https://crates.io/crates/l3d_rs)
- Önceki VoltCAD araştırması: `docs/arastirma/2026-11-28-ozellik-bosluk-analizi-ve-acik-kaynak-arastirmasi.md` (Dalga 2 rules.js / catalog.js / netgraph planı, Dalga 3 IFC ve HLR)
