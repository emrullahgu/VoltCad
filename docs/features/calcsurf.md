# Hesap yüzeyleri, EN 12464-1 ızgarası, görev alanı / yakın çevre / arka plan

**Ne yapar:** Çizimdeki çokgenlerden yatay, düşey ve eğik hesap yüzeyleri tanımlar. Her yüzeye EN 12464-1 ızgara kuralıyla hesap noktaları yerleştirir ve 3B doğrudan bileşen çekirdeğiyle (`src/light/illum.js`) aydınlık düzeyini hesaplar. Sonuçlar yüzey başına Em, Emin, Emax, Uo ve g2'dir; yansıtma katsayısı verilirse luminans da hesaplanır. Görev alanı tanımlanınca 0,5 m yakın çevre ve 3 m arka plan bantları kendiliğinden türetilir, mahal sınırıyla kırpılır ve gereksinim ilişkileriyle (Em, Uo) karşılaştırılır.

Dalga 2d birimi L2 (araştırma belgesi `docs/arastirma/2026-11-30-dialux-relux-entegrasyonu.md` §2, §6, §7.1).

> **Veri uyarısı:** Gereksinim tablosu (`src/rules/en12464-1.json`) ikincil kaynaklara dayanır ve **doğrulanmamış** olarak gelir (`"dogrulandi": false`). Etkinlik profilleri (`ORNEK-A…C`) **kurgusal örnektir**, standarttaki etkinlik tablolarından alınmamıştır. Standart metni ve tabloları kopyalanmamıştır. Gerçek profiller ve doğrulanmış değerler kullanıcı tarafından **AYDKURAL** ile eklenir. Doğrulanmamış tablo kullanıldığında hesap diyaloğunda ve raporda uyarı görünür.

## Komutlar

| Komut | Diğer adlar | İşlev |
|---|---|---|
| **HESAPYUZEY** | HESAPYÜZEY, HYUZEY, CALCSURF, CALCSURFACE | Hesap yüzeyi ekler ya da seçili yüzeyleri düzenler |
| **GOREVALANI** | GÖREVALANI, GOREV, TASKAREA | Görev alanı ekler ya da düzenler (yakın çevre ve arka plan hesapta türetilir) |
| **YUZEYHESAP** | YÜZEYHESAP, HESAPYUZEYHESAPLA, CALCSURFRUN | Yüzeyleri hesaplar, sonuç tablosunu gösterir, çizime ve rapora yazar |
| **AYDKURAL** | EN12464, EN12464KURAL, LIGHTRULES | EN 12464-1 kural tablosunu (JSON) gösterir, doğrular ve projeye kaydeder |

Hepsi **Elektrik → Aydınlatma** menüsünde de vardır. Paftada çalışmazlar.

### HESAPYUZEY
- **Seçimde kapalı polyline varsa** her biri için yüzey oluşturulur. Yüzey yatay ya da eğik olabilir.
- **Seçimde doğru ya da açık polyline varsa** her parça ayrı bir **düşey** yüzey olur. Parça, duvarın plandaki izidir.
- **Seçim yoksa** bir kapalı polyline'a tıklanır ya da iki köşeyle dikdörtgen çizilir. Dikdörtgen UCS'ye hizalıdır.
- **Seçimde hesap yüzeyi varsa** düzenleme diyaloğu açılır. Tekli seçimde boşaltılan alan kaldırılır. Çoklu seçimde boş alan değiştirilmez.
- Diyalog alanları şunlardır: ad, rol (genel / mahal), yön (yatay / eğik), kot z, düşey yükseklik, eğim ve yükselen yön, yüz yönü, ölçü türü, Esz yüz yönü, kenar bandı, ızgara aralığı ve ρ.
  - Rol "mahal" seçilirse duvar dibi kenar bandı varsayılan olarak 0,5 m olur. "Genel" rolde ve görev alanında bant yoktur.
  - Izgara aralığı boş bırakılırsa EN 12464-1 kuralı uygulanır.

### GOREVALANI
- Seçimde **iki ya da daha çok** kapalı polyline varsa en büyüğü **mahal sınırı** sayılır, diğerleri görev alanı olur.
- **Tek** kapalı polyline seçilirse görev alanı mahal sınırı olmadan eklenir. Bu durumda bantlar kırpılmaz.
- **Seçim yoksa** alan tıklanarak ya da dikdörtgenle verilir.
- Diyalog alanları şunlardır: ad, çalışma düzlemi kotu, etkinlik profili (kural tablosundan) ya da elle Em ve Uo, yakın çevre bandı (varsayılan 0,5 m), arka plan bandı (varsayılan 3 m), ölçü türü ve ızgara aralığı.
- Diyalog, girilen değerlere göre görev alanı, yakın çevre ve arka plan gereksinimlerini anında gösterir.
- Görev alanının mahal sınırı UID ile anılır (`src/uid.js`). Polyline'lar taşınırsa bantlar bir sonraki hesapta yeni konuma göre türetilir.

### YUZEYHESAP
- Seçimde hesap yüzeyi varsa yalnız onlar hesaplanır, yoksa belgedeki tüm yüzeyler hesaplanır.
- Armatürler çizimdeki tüm aydınlatma sembolleri ve bloklarıdır. Tip, montaj yüksekliği ve eğim, FOTOMETRİ ile aynı yoldan çözülür: armatür tipleri, ARMATURTIPI değerleri, öznitelikler ve blok eşlemesi (bkz. `illum.md`).
- MF diyalogda girilir. CIE 97 yardımcısı varsa alanın yanındaki düğmeyle hesaplanabilir.
- **Hesapla** sonuç tablosunu gösterir: hücre boyutu, p, nokta sayısı, Em, Emin, Emax, Uo, g2 ve gereksinim ✓/✗.
- **Çizime yaz ve rapora kaydet** E-AYD-HESAP katmanına şunları yazar:
  - yatay yüzeylerde nokta değerleri (TEXT),
  - her yüzeyin özeti (MTEXT),
  - yakın çevre ve arka plan sınırları (yardımcı polyline; hesap yüzeyi değildir).

  Hepsi tek geri alma adımıdır. Sonuçlar elektrik hesap raporunun "Ek hesaplar" bölümüne tablo olarak girer.

### AYDKURAL
Kural tablosu JSON olarak düzenlenir. Düğmeler şunlardır: **Doğrula**, **Örneğe dön**, **Projeye kaydet**. Geçersiz tablo kaydedilmez. Kaydedilen tablo proje verisinde (`ext.lightcalc.rules`) tutulur. Eksik alanlar örnek değerlerle tamamlanır.

## Model

```text
CalcSurface { id, name, role: 'free'|'room'|'task'|'surround'|'background', orient: 'h'|'v'|'i',
              O, U, V, N (= U × V, yüzeyin baktığı yön), loops (yerel u,v halkaları; çift-tek kuralı),
              edgeBand, spacing (0 = otomatik), measure, az, rho, req {Em, Uo} }
```

- Yerel koordinattan dünyaya: **P = O + u·U + v·V** (metre). Izgara yerel (u, v) çerçevesinde kurulur, bu yüzden düşey ve eğik yüzeylerde de gerçek uzunluklar kullanılır.
- **Yatay:** N = (0, 0, ±1). U, dış halkanın en uzun kenarı doğrultusundadır, böylece döndürülmüş mahalde ızgara duvarlara hizalanır. Türetilen bantlar görev alanının hizasını kullanır.
- **Düşey:** planda p0 → p1 doğrusu, z0 … z0 + h aralığı. Yüzey çizim yönünün **sağına** bakar, N = (dy, −dx, 0)/L. "Sol" seçeneği yönü çevirir.
- **Eğik:** plandaki halka z = z0 + tan(eğim)·((x − x₀)·cos az + (y − y₀)·sin az) düzlemine kaldırılır. (x₀, y₀) ilk köşedir. N = (−g·cos az, −g·sin az, 1)/|…|, g = tan(eğim). Gerçek alan plan alanı / cos(eğim) olur.
- Yaylı (bulge) polyline parçaları en çok 10°'lik doğru parçalarına bölünür. Kiriş ile yay arasındaki sapma 0,004 · 2A/P değerini (A alan, P çevre) aşarsa parça ayrıca bölünür (en çok 24 kat). Böylece az eğik ama uzun kenarda alan ve hesap noktası yitmez; dairede alan farkı en çok %0,5'tir. Izgara hizası için az eğik yayın kirişi kullanılır.
- **Armatür seçimi (YUZEYHESAP):** Hesap tüm modeldeki eklemeleri tarar. Kullanıcı seçimi olmadığı için VoltCAD dışı bir blok yalnız armatür olduğu açıkça belirtilmişse sayılır: FOTOMETRİ blok eşlemesinde kayıtlıysa, ARMATURTIPI ile tip atanmışsa ya da tip özniteliği (ör. `ARMATUR_TIPI`) taşıyorsa. VoltCAD aydınlatma sembolleri her zaman sayılır, içinde bunlardan biri bulunan bloklar açılır. Mobilya, kapı ya da antet gibi diğer bloklar sayılmaz, adları sonuç penceresinde uyarı olarak listelenir.
- **Sonuçların ömrü:** Sonuçlar yüzey UID'sine bağlıdır. Yüzeyi silinmiş (ya da artık görev alanı olmayan yüzeyin yakın çevre / arka plan) sonuçları .vcad'e ve rapora yazılmaz ve sonraki hesapta atılır.
- **Yeniden yazma:** Aynı yüzeyin sonucu çizime yeniden yazılınca önceki özet, nokta değerleri ve çevre sınırları aynı geri alma adımında silinir ve silinen nesne sayısı bildirilir. FOTOMETRİ, UGRNOKTA, DISALAN, ISIKKIRLILIGI, RADYOZITE, sahte renk, izolüks ve seçili güzergâhın gerilim düşümü notu da böyledir (`src/written.js`). Eski sürümde yazılmış yazı yalnız yenisiyle tam aynı noktadaysa silinir.
- **Bayatlama:** Her sonuç, hesaplandığı yüzeyin (tanım, geometri, mahal sınırı, kural bantları), armatürlerin (konum, duruş, tip, akı) ve MF'nin parmak iziyle saklanır. Rapor (elektrik raporu, AYDRAPOR) üretilirken güncel çizimle karşılaştırılır. Fark varsa sonuç "BAYAT" yazılır, uygunluk kararı verilmez. Parmak izi taşımayan eski kayıtlar için raporda not düşülür.
- **Uzaktaki armatür:** Yalnız armatür izi tutmuyorsa sonuç şimdiki çizimle yeniden hesaplanır. Em, Emin, Emax ve Uo ‰5 içinde, gereksinim ve karar aynıysa sonuç güncel kalır; değilse yeni Em değeri bayatlık nedenine yazılır. ODAYUZEY yüzeyinde odanın sınırı ya da yüksekliği değişince de sonuç bayattır. Bakım faktörü elle yazılmadıkça FOTOMETRİ'deki değer izlenir.
- **Acil armatür:** Yalnız acil çalışan armatür (`VC_ACIL_AYD`) normal işletmede sönüktür; genel hesaba katılmaz, sayısı uyarı olarak yazılır.
- **Saklama:** Tanım, E-AYD-HESAP katmanındaki kapalı polyline ile saklanır. Yatay ve eğik yüzey kapalı polyline'dır, düşey yüzey iki köşeli açık polyline'dır. Bu yüzden yüzey TAŞI, DÖNDÜR ve KOPYALA ile birlikte gider ve geri alınabilir. Tanım .vcad ve DXF 2004 dosyasında nesneyle taşınır. DXF yazıcısı ASCII dışı her karakteri `\U+XXXX` (7 karakter) olarak yazdığından sınır bu kaçışlı uzunluk üzerinden uygulanır (≤ 250 karakter). Sığmazsa önce ad, sonra profil kısaltılır, böylece Türkçe karakterli uzun adlarda tanım DXF'te kaybolmaz.
  - Kısa alan adları: r rol, o yön, z kot, h yükseklik, f yüz yönü, sl/az eğim, m ölçü, ma Esz yönü, b bant, s aralık, n ad, rho, E/U görev gereksinimi, p profil, sb/bg bantlar, rm mahal UID'si.
  - Hesap sonuçları .vcad dosyasında saklanır. Türetilen bantlar `<görev UID>:surround` ve `<görev UID>:background` anahtarlarıyla saklanır.

## Bağıntılar

### Izgara (EN 12464-1:2021 §5.4 — madde numarası standart metninden doğrulanmalı; 2011 baskısında §4.4)
- **p = 0,2 · 5^log10(d)**, p ≤ 10 m. d, hesap alanının (kenar bandı çıkarılmış) uzun kenarıdır [m]. Eşdeğer yazımı p = 0,2 · d^log10(5) = 0,2 · d^0,699'dur.
- Kontrol değerleri (testlerde): d = 5 → 0,616; 10 → 1,000; 25 → 1,897; 50 → 3,080; 100 → 5,000; 1000 → 10 (sınır).
- p bir **üst sınırdır**. Her yönde hücre sayısı n = ⌈L/p⌉, hücre boyutu L/n ≤ p'dir.
- Hücre en/boy oranı ≤ 2 olmalıdır. Oran aşılırsa büyük hücreli yönde n artırılır: hücre küçülür, p sınırı korunur.
- Hesap noktaları **hücre merkezleridir**. Çokgen alanlarda yalnız içte kalan merkezler kullanılır (çift-tek kuralı, delikler dahil). Hiç merkez düşmeyen çok dar çokgende ızgara iki katına sıklaştırılır (en çok 3 kez).
- **Kenar bandı:** varsayılan 0,5 m'dir, yalnız "mahal" rolündeki yüzeylere uygulanır. Görev alanında uygulanmaz, çünkü standart görev alanının banda girmesine izin verir. Nokta hem çokgen içinde hem sınıra ≥ bant uzaklıkta olmalıdır. Izgara kutusu her yandan bant kadar daraltılır.
- **Kullanıcı aralığı** verilirse aynen kullanılır. p'den büyükse sonuçta ⚠ işareti görünür (EN 12464-1 üst sınırı aşıldı).
- <!-- geliştirici -->**Armatür hizası:** Araştırma belgesi bu durumda "yarım hücre kaydırma" önerir.<!-- /geliştirici --> Burada onun yerine hücre sayısı artırılır, çünkü noktalar hücre merkezinde kalmalı ve p sınırı korunmalıdır. Kural şudur:
  1. Armatürlerin yüzey düzlemine izdüşümünün her iki yönde en az %50'si bir nokta doğrusuna denk geliyorsa (hücrenin %5'i toleransla), iki yönde de n bir artırılır. En çok 3 kez denenir.
  2. Bu, armatürün tam altındaki noktaların Emax'ı yükseltip Uo'yu düşürmesini önler. Sonuçta ↔ işaretiyle gösterilir.

### Aydınlık düzeyi ve istatistikler
- **E = MF · Σ k_i · I_i(C, γ) · f(ölçü) / d_i²** (3B nokta kaynak, yalnız doğrudan bileşen; ayrıntı `illum.md`).
- Ölçü türleri:
  - `otomatik`: yatay ve yukarı bakan yüzeyde Eh, yatay ve aşağı bakanda Eh↓, düşey ve eğik yüzeyde yüzeye dik **Eperp** (n = N, Lambert: cos ε = ŵ·N).
  - Ayrıca Eh, Ez, Esz (yön ma) ve Ehs seçilebilir.
- **Em = Σ E / n** (aritmetik ortalama), **Uo = Emin / Em**, **g2 = Emin / Emax**.
- ρ verilirse Lambert yüzeyde **L = ρ · E / π** [cd/m²] (Lm, Lmin, Lmax). Bu değer yalnız doğrudan bileşenden geldiği için bir alt sınırdır.

### Görev alanı, yakın çevre, arka plan (EN 12464-1:2021 §5.3 — doğrulanmalı; 2011 baskısında §4.3.2, §4.3.3 ve Çizelge 1)
- **Yakın çevre** = (görev ⊕ 0,5 m) ∩ mahal − görev.
- **Arka plan** = (görev ⊕ 3,5 m) ∩ mahal − (görev ⊕ 0,5 m). Bant genişliği yakın çevrenin dışından 3 m'dir.
- ⊕, yaylı köşeli dış paralel ötelemedir: görev ile r yarıçaplı diskin Minkowski toplamı. <!-- geliştirici -->Uygulama `src/offset2d.js` (gapType 1) ile yapılır.<!-- /geliştirici -->
- <!-- geliştirici -->Boolean işlemler `src/region.js` ile yapılır.<!-- /geliştirici --> Delikli sonuç desteklenir: yakın çevre, görev alanını delik olarak içeren halkadır.
<!-- geliştirici -->- Test denetimi: dışbükey görevde (görev ⊕ r) alanı = A + P·r + π·r².<!-- /geliştirici -->
- **Gereksinimler** (kural tablosundan, kullanıcı doğrulamalı):

  | Bölge | Em gereksinimi | Uo gereksinimi |
  |---|---|---|
  | Görev alanı | Etkinlik profili ya da elle | Etkinlik profili ya da elle |
  | Yakın çevre | Tablodan, görev Em'ine göre. Örnek tablo 2011 Çizelge 1 ile uyumludur: ≥ 750 → 500, 500 → 300, 300 → 200, daha düşük → görev değeri. Ara değerde görev Em'inin aştığı en büyük alt sınırın satırı kullanılır; sonuç görev değerini aşmaz. 2021 baskısında satırlar farklı olabilir. | ≥ 0,40 |
  | Arka plan | ≥ yakın çevre **gereksiniminin** 1/3'ü | ≥ 0,10 |

- Denetim: Em ≥ gerekli Em ve Uo ≥ gerekli Uo. Sonuçta ✓/✗, rapor tablosunda "uygun" ya da "UYGUN DEĞİL" yazılır. Yalnız Uo girilmiş, gerekli Em boş bırakılmışsa sonuç "kontrol edilemedi" olur. Tipi belirsiz olduğu için hesaba katılmayan armatür varsa sayısı sonuçla saklanır, raporda yazılır ve sağlanan sınır da "kontrol edilemedi" olur; aşılan sınır "uygun değil" kalır.

## Kabuller ve sınırlar
- Varsayılan olarak **yalnız doğrudan bileşen** hesaplanır. Tavan, duvar ve zemin yansımaları eklenmez, bu yüzden Em ve Uo gerçek değerin altında kalır. Duvar ve tavan Em'i bu yüzden "alt sınır"dır; oda tanımlayıp `RADYOZITE` çalıştırınca yansıyan bileşen "Dolaylı bileşen" seçeneğiyle eklenir ([radiosity.md](radiosity.md)). Engel ve gölge hesaba katılmaz.
- Yakın çevre ve arka plan yalnız **yatay** görev alanında türetilir. Görev ve bantlar aynı kottadır.
- Mahal sınırı tek bir kapalı polyline'dır. Mahalin delikleri (kolon vb.) için birden çok halka henüz desteklenmez.
- Arka plan Em gereksinimi, yakın çevrenin **ölçülen** değerinden değil **gereksiniminden** türetilir. Bu bir tasarım kabulüdür.
- Kural tablosu ve madde numaraları ikincil kaynaklıdır. Yürürlükteki TS EN 12464-1 metniyle doğrulanmalıdır.
- Izgara başına en çok 40 000 nokta hesaplanır. Daha sık ızgarada hata verilir.
- Hesap ana iş parçacığında yapılır.

## Dosyalar
- `src/light/calcsurf.js` — saf mantık: kurallar, ızgara, yüzey kurucuları, hesap, çevre türetme, gereksinimler, `_calcsurf` tanımı.
- `src/rules/en12464-1.json` — kural tablosu (örnek, doğrulanmamış).
- `src/ext/lightcalc.js` — komutlar, diyaloglar, saklama (XDATA alanı, .vcad kancası), çizime yazma, rapor bölümü.
- `tests/calcsurf.test.js`, `tests/calcsurf-ext.test.js` — ızgara formülü vakaları, yüzey türleri, analitik karşılaştırmalar, bant alanları, gereksinimler, .vcad ve DXF gidiş-dönüş.
