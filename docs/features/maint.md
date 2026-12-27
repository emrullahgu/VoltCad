# Bakım faktörü (CIE 97 yöntemi) ve sabit aydınlık düzeyi kontrol faktörü FC

**Ne yapar:** Aydınlatma tasarımında kullanılan bakım faktörünü (MF) dört bileşenin çarpımı olarak hesaplar ve sabit aydınlık düzeyi kontrolü (CIC) olan tesisatta enerji hesabı için FC faktörünü verir. MF artık elle yazılmak zorunda değildir: aydınlatma (AYD, lümen yöntemi) ve fotometri (FOTOMETRI) diyaloglarındaki MF alanının yanında **“CIE 97…”** düğmesi vardır. Düğme hesap penceresini açar; **Uygula** tasarım MF'sini alana yazar.

> **Veri uyarısı:** Programla gelen tablolar **“kullanıcı doğrulamalı örnek”** olarak etiketlidir. Değerler kurgusal bir parametrik modelden üretilmiştir (bkz. “Örnek tabloların üretimi”). **CIE 97 tablo değerleri değildir.** Standart ve üretici tabloları kopyalanmamıştır. Tablolar proje kullanımından önce yürürlükteki yayına ve üretici veri sayfasına göre düzeltilmeli, ardından `"verified": true` yapılmalıdır. Doğrulanmamış tablo kullanılırsa diyalogda ve raporda uyarı görünür.

## Kullanım
- **BAKIMFAKTORU** komutu (diğer adlar: MAINTFACTOR, BAKIMF), `Elektrik → Aydınlatma` menüsündeki “Bakım faktörü (CIE 97: LLMF·LSF·LMF·RSMF) + FC…” öğesi ya da Hesap sekmesindeki “Bakım faktörü (CIE 97) + FC” kartı bağımsız hesap açar. **Kaydet** sonucu proje verisine yazar.
- **AYD diyaloğu:** “Bakım faktörü MF” alanının yanında “CIE 97…” düğmesi bulunur. Oda indeksi k, lümen hesabının k değeriyle otomatik doldurulur.
- **FOTOMETRI diyaloğu:** k, hesap alanının dış ölçülerinden ve h = montaj yüksekliği − çalışma düzlemi bağıntısından bulunur. Hesap sekmesindeki tek nokta kontrolünde de aynı düğme vardır.
- Pencere ana diyaloğun üstünde ayrı bir `<dialog>` olarak açılır, çağıran diyalog kapanmaz. **Kapat** alanı değiştirmez. Pencere açıkken klavye olayları pencerede durdurulur; Delete, Backspace, Ctrl+Z/Y/S/O/P gibi çizim kısayolları arkadaki çizime ulaşmaz.
- **Girdiler:** lamba/LED verisi, LED Lx verisinin By tabanı (B50 medyan, B10 güvenli taraf ya da tüm noktalar), yıllık çalışma süresi [h/yıl], bakım çevrimi (lamba değişimi) [yıl], tekil (anında) değişim, armatür bakım kategorisi (A–F), ortam (çok temiz, temiz, normal, kirli), armatür ve oda yüzeyi temizlik aralıkları [yıl], ışık dağılımı (doğrudan, doğrudan/dolaylı, dolaylı), oda indeksi k, sabit aydınlık düzeyi kontrolü ve sürücünün akıdan bağımsız güç payı p0.
- **Çıktılar:** LLMF, LSF, LMF, RSMF, MF ve tasarım MF'si (iki haneye **aşağı** yuvarlanır). Ayrıca FC, MF(τ) eğrisi (temizlik sonrası testere dişi) ve uyarılar gösterilir. Uyarılar veri aralığı dışına çıkma, karışık By verisi ve doğrulanmamış tablo durumlarını kapsar.
- **Tablolar (JSON)…** düzenleyicisi tabloyu metin olarak gösterir. Düğmeler: Doğrula, Projeye kaydet (geçersiz JSON kaydedilmez), Dosyadan yükle, Dışa aktar (`bakim-tablolari.json`), Örneğe dön.
- **Saklama:** proje verisinde `ext.maint` = `{tables, input, last, report}`. Bu veri .vcad ve tarayıcı deposunda tutulur. DXF'e yazılmaz, çünkü MF bir çizim nesnesi değildir.
- **Rapor:** “Son uygulanan hesabı elektrik hesap raporuna ekle” işaretliyse son hesap “Ek hesaplar” bölümüne yazılır. Yazılanlar: bağıntı, bileşenler, FC, tablo etiketi ve doğrulama durumu. Rapor metni yalnız PDF yazı tipinde (Helvetica + Symbol) karşılığı olan karakterleri kullanır; integral işareti yerine “çevrim boyunca zaman ortalaması” yazılır.

## Model ve bağıntılar

### MF = LLMF · LSF · LMF · RSMF
CIE 97:2005 (2. baskı) yöntemi kullanılır. Bileşen tanımları aşağıdadır. Yayının madde ve tablo numaraları burada **verilmemiştir**; kullanıcı bunları yürürlükteki metinden doğrulamalıdır. TS EN 12464-1, tasarımda kullanılan MF'nin ve bakım planının belgelenmesini ister; ilgili madde numarası standardın baskısına göre değişir.

**Kaynaklar ve madde durumu.** Standart metinleri telifli olduğundan kopyalanmamıştır. Araştırma belgesi (`docs/arastirma/2026-11-30-dialux-relux-entegrasyonu.md`, §2 ve §7) bu madde numaralarını **doğrulanmamış** olarak işaretler. Bu yüzden aşağıdaki tabloda yalnız doğrulama durumu bilinen atıflar verilir. Tahmini madde ya da tablo numarası yazılmamıştır.

| Kaynak | Bu modülde kullanılan içerik | Madde / tablo | Durum |
|---|---|---|---|
| CIE 97:2005 (2. baskı), iç mekân aydınlatma tesisatlarının bakımı | MF = LLMF·LSF·LMF·RSMF çarpım yapısı; LMF için A–F armatür kategorisi × ortam × temizlik aralığı; RSMF için dağılım × ortam × oda indeksi | Bölüm ve tablo numaraları verilmedi | Kullanıcı yayından doğrulamalı. Tablo değerleri kopyalanmadı (örnek tablolar kurgusaldır). |
| EN 12464-1:2011 | Tasarımda kullanılan MF'nin ve bakım planının belgelenmesi | §4.9 “Bakım faktörü” (ikincil kaynaklara göre) | 2021 baskısındaki karşılık doğrulanmalı. |
| EN 15193-1:2017 | Enerji bağıntısındaki F_C terimi (W_L = Σ{Pn·FC·FO·[(tD·FD) + tN]}/1000) | Madde numarası verilmedi | Standart metninden doğrulanmalı. F_C'nin hesap yöntemi burada türetilmiştir (aşağıda). |
| Bu çalışma | FC = çevrim ortalaması bağıl güç, kapalı biçim MF·ln(1/MF)/(1 − MF) | — | Türetme aşağıda, testlerde elle türetilen değerlerle denetlenir. |

| Bileşen | Tanım | Bu modüldeki hesap |
|---|---|---|
| LLMF | t çalışma saatinde lambanın ilk akısına göre kalan akı oranı | **LED (Lx/By):** veri sayfası noktaları (ör. L80B50 @ 50 000 h → (50 000 h; 0,80)) ve (0 h; 1) başlangıcı arasında **üstel** ara değer kullanılır: ln f, t ile doğrusal değişir. İki nokta arasında f(t) = f_a·(f_b/f_a)^((t−t_a)/(t_b−t_a)). Son noktanın ötesinde son aralığın azalma hızıyla dışdeğer yapılır ve uyarı verilir. Aynı saatte birden çok nokta varsa en küçüğü alınır. **Tablo lamba:** (saat, değer) noktaları arasında doğrusal ara değer. |
| LSF | t saatinde çalışır durumdaki lamba oranı | Tekil (anında) değişimde LSF = 1. LED **Cz** verisinde (z: t_z saatte ani arıza yüzdesi) LSF = 1 − (z/100)·t/t_z (doğrusal kabul, alt sınır 0,01). Tablo lambada doğrusal ara değer. Veri yoksa LSF = 1 alınır ve uyarı verilir. |
| LMF | Armatür optiğinin kirlenmesiyle kalan oran | Kategori × ortam × temizlik aralığı tablosundan, (0 yıl; 1) başlangıçlı doğrusal ara değer. Temizlikte **tam geri kazanım** kabul edilir. |
| RSMF | Oda yüzeylerinin kirlenmesiyle iç yansımadan gelen bileşenin kaybı | Dağılım × ortam × temizlik aralığı × oda indeksi tablosundan çift doğrusal ara değer. k tablo aralığı dışındaysa uç değere kenetlenir ve uyarı verilir. k bilinmiyorsa tablonun orta k değeri kullanılır ve uyarı verilir. |

- Oda indeksi: **k = L·W / (hm·(L + W))**. hm, armatür ile çalışma düzlemi arasındaki yüksekliktir (`src/lighting.js` ile aynı tanım).
- **Değerlendirme anı:** LLMF ve LSF, t = yıllık çalışma × bakım çevrimi anında alınır. LMF ve RSMF kendi **tam** temizlik aralıklarının sonundaki değerle alınır.
  - Temizlik aralıkları çevrimi tam bölüyorsa bu birleşim çevrim sonunda gerçekten oluşur.
  - Tam bölmüyorsa (ör. çevrim 10 yıl, temizlik 3 yıl) birleşim zamanda hiç oluşmaz. Çevrim sonunda armatür 1 yıl önce temizlenmiştir. Değer yine de **muhafazakârdır** ve tasarım MF'si olarak kalır. Program ayrıca kritik anları tarar (her temizlikten hemen önce ve çevrim sonu) ve zamana bağlı gerçek en düşük MF'yi (MFmin, τ) uyarıda ve açıklama satırlarında “Not:” olarak verir. Örnek tabloyla 10/3/3 yıl: formül MF = 0,582, zamana bağlı en düşük MF = 0,594 (τ = 9 yıl).
  - Tablo satırları temizlik aralığıyla monoton azalmıyorsa (doğrulamada uyarılır) kritik anlardan biri formül değerinin altına düşebilir. Bu durumda tasarım MF'si o an olur ve “En düşük MF çevrim sonunda değil” uyarısı verilir.
- **Girdi sınırları:** bakım çevrimi en çok 100 yıl, çevrim başına en çok 1000 temizlik (armatür ve oda yüzeyi ayrı ayrı). Sınır dışı girdi hata iletisi verir. Böylece MF ≈ 0 / FC = NaN sonuçları ve tuş başına yavaş yeniden hesap önlenir.
- **Tasarım MF'si** = ⌊100·MF⌋/100. Aşağı yuvarlama güvenli taraftadır.

### FC — sabit aydınlık düzeyi kontrol faktörü
Yeni ya da temizlenmiş tesisat bakım edilmiş değerden fazla ışık verir. CIC bu fazlayı dimleyerek bakım edilmiş değeri korur. Aşağıdaki bağıntı bu çalışmada türetilmiştir:

- Gereken bağıl akı: r(τ) = min(1, MF_t / MF(τ)). MF_t tasarım MF'sidir (çevrimdeki en küçük değer).
- Bağıl güç: p(τ) = p0 + (1 − p0)·r(τ). p0, sürücünün akıdan bağımsız güç payıdır. 0 değeri, gücün akıyla orantılı olduğunu kabul eder.
- **FC = (1/T)·∫₀ᵀ p(τ) dτ.** Temizlik süreksizlikleri arasında parça parça Simpson integraliyle hesaplanır. CIC yoksa FC = 1.
- **Kapalı biçim (denetim):** MF(τ) çevrim boyunca 1'den MF'ye doğrusal düşerse ve p0 = 0 ise ∫₀¹ MF/(1 − (1 − MF)s) ds = **MF·ln(1/MF)/(1 − MF)**. Örnek: MF = 0,80 için FC = 0,893.
- Karşılaştırma için kaba **(1 + MF)/2** yaklaşımı da gösterilir. Araştırma belgesine göre bu yaklaşımın standart kaynağı doğrulanmamıştır.
- FC, EN 15193-1:2017 enerji bağıntısında W_L = Σ{Pn·FC·FO·[(tD·FD) + tN]}/1000 terimindeki F_C'dir. Madde numarası standardın kendisinden doğrulanmalıdır. LENI hesabı ayrı birimdedir (L11).

## Tablo biçimi (`voltcad.bakim/1`)
```json
{
  "schema": "voltcad.bakim/1", "label": "kullanıcı doğrulamalı örnek", "verified": false, "note": "…",
  "environments": { "VC": {"label": "Çok temiz"}, "C": {…}, "N": {…}, "D": {…} },
  "lmf":  { "intervals": [0.5, 1, 1.5, 2, 2.5, 3],
            "categories": { "A": { "label": "…", "values": { "VC": [6 değer], "C": […], "N": […], "D": […] } }, … } },
  "rsmf": { "intervals": [0.5, 1, …], "roomIndex": [0.7, 2.5, 5],
            "distributions": { "direct": { "label": "…", "values": { "N": [[k=0,7 satırı], [k=2,5], [k=5]], … } }, … } },
  "lamps": [
    { "id": "…", "label": "…", "type": "led", "lx": [{"x": 90, "y": 50, "h": 25000}, {"x": 80, "y": 50, "h": 50000}], "cz": {"z": 10, "h": 50000} },
    { "id": "…", "label": "…", "type": "table", "llmf": [[0, 1], [8000, 0.9]], "lsf": [[0, 1], [12000, 0.95]] }
  ]
}
```
**Doğrulama** (`validateTables`):
- Aralıklar artan ve pozitif olmalıdır.
- Değerler 0 < f ≤ 1 aralığında olmalıdır.
- Satır uzunlukları aralık ve oda indeksi sayısıyla eşleşmelidir.
- Lamba id'leri tekil olmalıdır.
- LED için x ≤ 100, 0 < y < 100 ve h > 0 olmalıdır.
- Tablo lambada saatler artan olmalıdır.
- Her LMF kategorisi ve her RSMF dağılımı, `environments` içindeki her ortam için değer içermelidir (`environments` yoksa satırlarda geçen ortamların birleşimi beklenir). Böylece diyalogda seçilebilen her birleşim hesaplanabilir. `environments` içinde olmayan ortam satırı için uyarı verilir.
- Temizlik aralığı uzadıkça değeri artan satır için uyarı verilir.

Kategori, ortam ve dağılım anahtarları kullanıcı tarafından genişletilebilir. Diyalog listeleri tablodan okur.

## Örnek tabloların üretimi (kurgusal)
- LMF: f(t) = p + (1 − p)·e^(−B·t). B = ortam hızı (0,25 / 0,40 / 0,60 / 0,90 1/yıl) × kategori çarpanı (A 0,6; B 0,8; C 1,0; D 1,1; E 0,7; F 1,45). p: A 0,80; B 0,76; C 0,72; D 0,68; E 0,74; F 0,60. Toz korumalı gövde (E, IP5X) optiğini kapalı gövdeden (D, IP2X) iyi koruduğu için örnekte E ≥ D tutulur; en düşük değer dolaylı (F) kategoridedir.
- RSMF: f = 1 − d·g(k)·(1 − e^(−s·t)). d: doğrudan 0,10, karma 0,18, dolaylı 0,35. g(k): 1 / 0,85 / 0,75 (k = 0,7 / 2,5 / 5). s = 0,6 … 1,3 1/yıl.
- Lambalar: iki kurgusal LED modül (L90B50/L80B50 + C10; L80B10/L70B10) ve bir kurgusal saat tablolu lamba.

Parametreler yalnız tutarlı (monoton, makul aralıkta) bir örnek üretmek için seçilmiştir. Hiçbir ürün, yayın ya da standart tablosundan alınmamıştır.

## Kabuller ve sınırlar
- Temizlikte LMF ve RSMF tam olarak 1'e döner. Kalıcı kirlenme ve yüzey eskimesi modellenmez.
- LED Lx verisi üstel bozunma kabulüyle ara değerlenir. Veri sayfası aralığı dışındaki dışdeğer yalnız uyarı ile yapılır. Uzun süreli dışdeğer sınırları (ör. LM-80 test süresine bağlı sınırlar) kullanıcı sorumluluğundadır.
- By seçimi: B50 medyan davranışı, B10 güvenli taraf bir tasarımı temsil eder. İstenen By yoksa tüm noktalar kullanılır ve uyarı verilir.
- Cz için doğrusal artan arıza kabul edilir. Gerçek arıza dağılımı (ör. Weibull) kullanıcı tablosuyla (`type: "table"`, `lsf`) girilebilir.
- FC hesabında güç ile akı arasında doğrusal ilişki (p0 ofsetli) kabul edilir. Sürücünün dimleme alt sınırı ve verim eğrisi modellenmez.
- Sonuç bir mühendislik kabulüdür. Bakım planı (temizlik ve değişim aralıkları) proje belgelerinde açıkça yazılmalıdır.

## Dosyalar
- `src/light/maintenance.js`: saf hesap (DOM yok). İşlevler: `defaultTables`, `validateTables`, `parseTablesJson`, `llmfAt`, `lsfAt`, `lmfOf`, `rsmfOf`, `maintenanceFactor`, `mfCurve`, `fcLinear`, `constantIlluminanceFactor`, `explainLines`, `roomIndex`.
- `src/ext/maint.js`: komut, diyalog, JSON düzenleyici, Hesap kartı, rapor bölümü, MF alanı yardımcısı.
- `src/ext-api.js` (`// ---- d2x/maint ----` bloğu): `registerMfAssist(fn)` ve `mfAssist(input, ctx, onPick)`. Kayıt yoksa ya da hata olursa alan aynen döner, yani eski davranış korunur.
- `src/main.js` (AYD diyaloğu) ve `src/ext/photometry.js` (FOTOMETRI diyaloğu ile tek nokta kontrolü) MF alanını bu yardımcıyla sarar.
- Testler: `tests/maint.test.js` (hesap), `tests/maint-ext.test.js` (sahte DOM ile diyalog, kayıt ve rapor), `tests/maint-fix.test.js` ve `tests/maint-fix-ext.test.js` (inceleme düzeltmeleri: muhafazakâr birleşim bildirimi, E ≥ D, ortam kapsamı, girdi sınırları, diyalog tuş yalıtımı, PDF’te basılabilir rapor bağıntısı).
