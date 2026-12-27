# Aydınlatma görselleştirme: LVK, sahte renk, fotometrik katı, iyileştirilmiş izolüks (Dalga 2d-L6)

**Ne yapar:** Armatür ışık dağılımını polar ve kartezyen diyagram (LVK) ile koni diyagramı olarak gösterir. Fotometrik hesap ızgarasını sahte renkle 2B çizimde ve 3B görünümde (çalışma düzlemi + duvarlar) değer ölçeği/lejantla sunar. 3B görünümde her armatürün fotometrik katısını çizer. Eş aydınlık (izolüks) eğrilerini yumuşatılmış, eğri üstü etiketli ve Ē / 0,6·Ē düzeyleriyle yazar.

> **Kapsam ve kabuller:** Bu birim **hesap yapmaz, gösterir.** Değerler FOTOMETRİ hesabından (yalnız doğrudan bileşen, `src/light/illum.js`) gelir; yansıma (radyozite) dahil değildir. Duvar sahte rengi de aynı doğrudan bileşen bağıntısıyla hesaplanır. Örnek fotometri verisi programla birlikte gelmez; diyagramlar kullanıcının yüklediği EULUMDAT / IES dosyalarından çizilir. Test verileri sentetiktir (`tests/photometry-fixtures.js`).

## Komutlar

| Komut (diğer adlar) | İşlev |
|---|---|
| **LVK** (POLARLVK, ISIKDAGILIMI, IŞIKDAĞILIMI, LDC) | Işık dağılım eğrisi diyaloğu: polar (LVK), kartezyen (γ ±90° / ±180°), koni diyagramı. Birim cd/klm ya da cd. C düzlem çiftleri seçilebilir (en çok 4, ör. `0-180; 90-270; 45-225`; `C45-C225` gösterimi de kabul edilir). Okunamayan girdi diyalogda uyarıyla bildirilir; hiçbir çift okunamazsa varsayılan C0–C180 / C90–C270 kullanılır ve bu da yazılır. **SVG kaydet…** ve **Çizime yerleştir** (E-AYD-LVK katmanı; polar: merkez noktası, kartezyen: sol alt köşe). Armatür tipi FOTOMETRİ proje kütüphanesinden seçilir; **Dosyadan önizle** bir .ldt / .ies dosyasını projeye eklemeden gösterir. |
| **SAHTERENK** (SAHTE_RENK, FALSECOLOR, RENKHARITA) | Son FOTOMETRİ ızgarasının sahte renk diyaloğu: palet, doğrusal / logaritmik ölçek, kademe sayısı (0: sürekli), ölçek alt/üst sınırı (alt > üst girilirse sınırlar yer değiştirilir, eşitse aralık genişletilir; her iki durumda diyalogda ve çizime yazma bildiriminde uyarı gösterilir), 2B çıktı (SOLID hücreleri / IMAGE / yok), lejant, 3B çalışma düzlemi ve duvarlar. Önizleme ve lejant diyalogda görünür. **Çizime yaz** E-AYD-RENK katmanına yazar; dolgular çizim sırasında en alta gönderilir. |
| **IZOLUKS** (İZOLÜKS, ISOLUX, ESAYDINLIK, EŞAYDINLIK) | İyileştirilmiş eş aydınlık eğrileri: düzeyler (boş: otomatik), otomatik düzeylere Ē ve oran·Ē (varsayılan 0,6), Chaikin yumuşatma (0…4), eğri üstü etiketler ve aralığı, yazı yüksekliği, düzeye göre renk, ince ağda yeniden değerlendirme. E-AYD-IZOLUKS katmanına yazar. |
| **FOTOKATI** (FOTOMETRIKKATI, FOTOMETRİKKATI, PHOTOSOLID) | 3B görünümde fotometrik katıları açar / kapatır (son hesaptaki armatürler, konum ve duruşlarıyla). |

Menü: SAHTERENK, IZOLUKS ve LVK **Elektrik → Aydınlatma**, FOTOKATI **Görünüm → 3B görünüm** altındadır; dördü de şeritte **Aydınlatma → Gösterim** panelindedir. FOTOMETRİ'nin kendi “Eş aydınlık eğrileri çiz” seçeneği **değişmedi** (eski çıktı korunur); iyileştirilmiş eğriler IZOLUKS ile ayrıca yazılır.

### Akış
1. FOTOMETRİ diyaloğunda **Hesapla**: ızgara sonucu <!-- geliştirici -->`registerLightResultHook` ile <!-- /geliştirici -->yayınlanır, lightviz son sonucu proje verisine sıkıştırarak kaydeder.
2. SAHTERENK / IZOLUKS / FOTOKATI bu son sonucu kullanır. Proje yeniden açıldığında sonuç `extData('lightviz').last` kaydından kurulur. Armatür sahnesi, FOTOMETRİ tip kütüphanesinden (`extData('photometry')`) yeniden hazırlanır; tip silinmişse fotometrik katı ve ince ağ değerlendirmesi kullanılamaz, sahte renk ızgaradan çalışmaya devam eder.
3. UCS döndürülmüşse hesap UCS eksenlerinde yapılır; çizim nesneleri ve 3B ağlar `rotate(ua)` ile çizime geri döndürülür (FOTOMETRİ ile aynı kural).

## Modüller

| Dosya | İçerik |
|---|---|
| `src/light/falsecolor.js` | Paletler, ölçek (`makeScale`), lejant işaretleri, SOLID dikdörtgen birleştirme, lejant nesneleri ve SVG'si, raster (RGBA) ve PNG kodlayıcı (fflate zlib), IMAGE nesnesi, 3B ızgara/yüzey ağları, duvar yüzeyleri, alan sıkıştırma (`packField` / `unpackField`). DOM yok. |
| `src/light/photometry-plot.js` | Birim çarpanı (cd/klm, cd), polar / kartezyen veri, SVG ve çizim nesneleri, yarı değer açısı, koni diyagramı ve SVG'si, fotometrik katı ağı, renkleri ve dünyaya yerleşimi. DOM yok. |
| `src/light/isolux.js` | Chaikin yumuşatma, yay uzunluğu, eğri üstü etiket yerleri, etiket boşlukları, otomatik düzeyler, izolüks nesneleri. DOM yok. |
| `src/ext/lightviz.js` | Komutlar, diyaloglar, LVK yerleştirme aracı, son sonucun saklanması, 3B görünüm eklentisi (`registerView3DAddon`; three.js dinamik içe aktarılır). |
| `src/ext-api.js` (son blok `// ---- d2y/lightviz ----`) | `registerLightResultHook(fn)` → kaldırma işlevi; `publishLightResult(res)`. |
| `src/ext/photometry.js` | Yalnız iki satır: içe aktarma ve **Hesapla** sonrası `publishLightResult(...)`. Davranış değişmedi. |
| `tests/lightviz.test.js` | 23 test: renk eşleme, SOLID/IMAGE/PNG, DXF yazımı, 3B ağlar, saklama, LVK SVG/DXF, koni, katı, izolüks. |
| `tests/lightviz-ext.test.js` | 6 test (sahte ana makine): komut adları, FOTOMETRİ → SAHTERENK / IZOLUKS / LVK akışı, proje verisinden yeniden kurulum, 3B eklentisi (düzlem, duvar, katı ağları). |

## Model ve bağıntılar

### Işık dağılım eğrisi (LVK)
- Fotometri tip C'dir (tip B dosyalar yüklemede çevrilir, bkz. `illum.md`). I(C, γ) çekirdekteki çift doğrusal enterpolasyonla okunur (`intensityC`).
- **Polar yerleşim (bu yazılımın kabulü):** γ = 0° aşağı (nadir), γ = 180° yukarı. Düzlem çiftinin **ilk** C açısı (C0, C90) **sağ**, ikincisi (C180, C270) **sol** yarıdadır. Nokta: x = ±r·sin γ, y = −r·cos γ, r = I·f / R_maks. Diyagramda “sağ: C0, sol: C180” açıkça yazılır. Sunum EN 13032-2'deki polar diyagram fikrine benzer, ancak biçimi birebir kopyalanmamıştır; madde numarası verilmez.
- **cd/klm:** göreli fotometride ayrıştırıcı I'yı 1. lamba setinin akısına göre verir (EULUMDAT: I = değer·Φ₁/1000·CFLI). Bu yüzden cd/klm = I·1000/Φ₁. Mutlak fotometride (IES lamba akısı −1) Φ yerine dağılımdan integrallenen armatür akısı kullanılır: Φ = ∫∫ I(C, γ)·sin γ dγ dC (5° × 1° bölgesel katı açı toplamı). Bu durum etikette “armatür akısına göre” diye yazılır.
- **cd:** I · (tipin akı ölçeği Φ_kullanıcı/Φ_dosya) · (lamba seti çarpanı). MF ve TILT çarpanı uygulanmaz (diyagram armatürün kendisini gösterir).
- **Eksen:** I_maks'ı kapsayan 1–2–5 × 10ⁿ adımlı yaklaşık 5 halka.
- **Kartezyen:** x = γ; ilk C düzlemi +γ, ikincisi −γ yanında. Aralık ±90° ya da ±180°.
- **Çizim nesneleri:** halkalar CIRCLE (ACI 8), 30°'lik ışınlar LINE (ACI 8), açı ve değer yazıları TEXT, eğriler LWPOLYLINE (1. çift ACI 1 kırmızı, 2. çift ACI 5 mavi, 3. ACI 3, 4. ACI 6), açıklama satırları ve başlık. Hepsi E-AYD-LVK katmanındadır ve DXF 2004 ile taşınır. SVG'de ikinci çift kesikli çizilir. Dosyadan gelen metinler (armatür adı) XML kaçışlıdır.

### Koni diyagramı
- **γ½:** C düzleminde I(C, γ) ≤ I(0)/2 olduğu ilk açı (0,25° adım, doğrusal enterpolasyon). Çiftin iki yarı düzleminin ortalaması alınır. I(0) yerine I_maks kullanan tanımlar da vardır; bu modül koni diyagramı geleneğine uygun olarak nadir şiddetini esas alır. Kanatlı (batwing) dağılımlarda anlamlı değildir.
- **Işık lekesi çapı:** D = 2·h·tan γ½ (h: armatürden düzleme dik uzaklık).
- **Merkez aydınlık düzeyi:** E(0) = I(0)·f / h² (nokta kaynak, ters kare kanunu, dik geliş; MF ve yansıma yok).
- Yalnız SVG olarak kaydedilir (çizime yerleştirilmez).

### Sahte renk
- **Doğrusal:** t = (v − v_min)/(v_max − v_min). **Logaritmik:** t = (ln v − ln v_min)/(ln v_max − ln v_min), v_min > 0 (≤ 0 girilirse v_max/1000). t ∈ [0, 1] kırpılır.
- **Kademeli:** n bant, b = ⌊t·n⌋, renk bandın ortasından ((b + ½)/n). Açık düzey listesiyle (ör. izolüks düzeyleri) bant = v'den küçük ya da eşit düzey sayısı.
- **Otomatik aralık:** doğrusal [min(0, Emin), Emax]; logaritmik [en küçük pozitif değer, Emax].
- **Paletler:** viridis, cividis, inferno (matplotlib paletlerinin CC0 kontrol noktalarından sRGB'de doğrusal ara değer), gri, gökkuşağı. Gökkuşağı algısal olarak düzgün değildir; renk körlüğüne duyarlı sunumda viridis ya da cividis önerilir.
- **2B SOLID:** ızgara hücreleri (düğüm merkezli sx × sy) aynı renk anahtarına göre önce satır boyunca, sonra aynı sütun aralığında düşey olarak dikdörtgenlere birleştirilir. Renk gerçek renktir (colorIndex 257 + `color`, DXF 62 en yakın ACI + 420 gerçek renk). Sürekli ölçekte 64 renk kademesi kullanılır. DXF ile taşınır.
- **2B IMAGE:** hücre başına k × k piksel, değerler düğümler arasında çift doğrusal enterpole edilir, alan dışı pikseller saydamdır. PNG, fflate zlib ile kodlanır ve altlık resim gibi veri URL'si olarak saklanır. **DXF'e yazılmaz** (mevcut altlık resim sınırı); yalnız .vcad ile korunur.
- **Lejant:** düşey renk çubuğu (kademede bant başına, süreklide 48 dilim SOLID; açık düzey listesiyle kurulan ölçekte bant sınırları düzeylerin ölçek üzerindeki gerçek konumuna — `S.t(düzey)` — yerleştirilir, böylece düzensiz aralıklı düzeylerde de renk geçişleri işaretlerle çakışır), işaret çizgileri ve değerleri (doğrusal: yuvarlak adım; logaritmik: 1–2–5 × 10ⁿ; kademeli: bant sınırları), başlık (ölçü türü, lx). Hesap alanının sağına yerleştirilir.
- **3B:** çalışma düzlemi (z = wp) köşe renkli üçgen ağdır. Duvarlar hesap alanı halkasının kenarlarından düşey yüzeylerdir (0 … duvar yüksekliği; boşsa en yüksek armatür). Normal içe bakar (saat yönü tersine halkada kenarın solu). Düğümlerde E_n = Σ k·I·max(0, ŵ·n̂)/d² hesaplanır<!-- geliştirici --> (illum.js `En` ölçüsü)<!-- /geliştirici -->. Aynı renk ölçeği kullanılır. Yüzey başına en çok 20 000 düğüm.

### Fotometrik katı
- Yerel çerçeve<!-- geliştirici --> (illum.js ile aynı)<!-- /geliştirici -->: +X = C0, +Y = C90, +Z yukarı. ŵ(C, γ) = (sin γ·cos C, sin γ·sin C, −cos γ), yüzey noktası r·ŵ, r = I(C, γ)/I_maks. Ağ 5° × 5°'dir; C dikişi yinelenir.
- Dünyaya yerleşim: p = konum + ölçek · R_dünya · (x, s·y, z). R_dünya = Rz(ua) · R, R <!-- geliştirici -->illum.js `poseMatrix` <!-- /geliştirici -->duruşudur (dönüş, eğim, yanal eğim). Aynalı eklemede s = −1. Bu yerleşimin `localAngles` ile tutarlılığı testle denetlenir: yerel (C, γ) → dünya → (C, γ).
- Ölçek: I_maks yönü “solidSize” metre (varsayılan 0,5 m) uzunlukta çizilir. Renk inferno paletinde I/I_maks'a göredir.
- three.js `IESSpotLight` kullanılmaz (yalnız WebGPU'da çalışır); katı yalnız görsel ağdır.

### İzolüks iyileştirmeleri
- <!-- geliştirici -->Eğriler `src/photometry.js` `isolines` (marching squares) ile bulunur.<!-- /geliştirici --> **İnce ağ** seçeneği, armatür sahnesi varsa ızgara aralığının yarısında yeniden değerlendirir (FOTOMETRİ'deki eğri ağıyla aynı yöntem).
- **Chaikin yumuşatma:** her kenar ¾P_i + ¼P_i+1 ve ¼P_i + ¾P_i+1 noktalarıyla değiştirilir. Açık eğrinin uçları (alan sınırı) korunur. k tekrar ikinci derece B-spline'a yakınsar. Görünüm iyileştirmesidir; eğri en çok yarım ağ aralığı mertebesinde kayar, hesap değerleri değişmez.
- **Etiketler:** yay uzunluğu boyunca eşit aralıklı (boş: 40 × yazı yüksekliği), her eğride en az bir. Yazı eğriye teğet döndürülür ve açı (−90°, 90°] aralığına getirilir (baş aşağı yazı olmaz). Çizgi etiket genişliği kadar kesilir (≈ 0,7·h·karakter sayısı + 0,8·h). Kapalı eğride başlangıç noktasından geçen parçalar birleştirilir. Etiketi sığmayan kısa eğriler etiketlenmez.
- **Otomatik düzeyler:** 1–2–5 adımlı yuvarlak düzeyler (Emin < düzey < Emax) + **Ē** (ızgara aritmetik ortalaması) + **oran·Ē** (varsayılan 0,6). Özel düzeylere aralığın %3'ünden yakın yuvarlak düzeyler atılır. Ē eğrisi 0,50 mm, oran·Ē eğrisi 0,35 mm kalınlıkta çizilir. 0,6 değeri TS EN 12464-1:2021 gereksinim tablolarındaki düzgünlük sütununda (U0 = Emin/Ē) sık görülen sınırdır. Mahal için geçerli değer ve tablo/madde numarası standardın yürürlükteki baskısından doğrulanmalıdır; burada madde numarası verilmez.
- **Renk:** “düzeye göre renk” açıkken eğri ve etiket, SAHTERENK ayarlarındaki ölçekle düzey değerinin rengini alır (gerçek renk). Kapalıyken katman rengindedir.

## Saklama
- **Proje verisi** `ext.lightviz` = `{settings, last}`. `settings`: palet, ölçek, kademe, sınırlar, 2B/3B seçenekleri, LVK ve izolüks tercihleri. `last`: son sonucun özeti `{source, name, measure, mSpec, stats, toM, wp, ua, MF, ring, spacing, field: {nx, ny, sx, sy, ox, oy, v}, insts}`. `v`, Float32 değerlerin (alan dışı NaN) fflate deflate + base64 kodlamasıdır. .vcad ve tarayıcı deposunda tutulur.
- **DXF:** LVK, SOLID sahte renk, lejant ve izolüks nesneleri sıradan DXF nesneleridir (LWPOLYLINE, CIRCLE, LINE, TEXT, SOLID; gerçek renk 420 grubu). IMAGE sahte renk DXF'e yazılmaz. 3B ağlar çizim nesnesi değildir.

## Sınırlar
- Yalnız doğrudan bileşen gösterilir. Yansıma, engel ve gölge yoktur (FOTOMETRİ kabulleri geçerlidir). Duvar değerleri de doğrudan bileşendir.
- Duvarlar hesap alanı halkasından türetilir. Oda modeli ([room.md](room.md)) burada kullanılmaz; açıklıklar ve engeller gösterilmez.
- Sahte renk ve izolüks son hesap sonucunu kullanır. Çizim sonradan değişirse sonuç bayattır; FOTOMETRİ ile yeniden hesaplanmalıdır (bayatlama işareti L10 birimindedir).
- Polar yarı düzlem yerleşimi ve koni γ½ tanımı bu yazılımın kabulüdür; üretici veri sayfalarıyla karşılaştırırken etiketlere bakılmalıdır.
- Koni diyagramı çizime yerleştirilmez (yalnız SVG).
- LVK diyagramı en çok 4 düzlem çifti gösterir.
- Ticari aydınlatma programlarının biçimleri, kütüphaneleri ve görünümleri kopyalanmamıştır. Komut adlarında marka kullanılmaz.
