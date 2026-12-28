# UGR noktası, CIE 190 tablo yöntemi ve armatür parıltı tablosu (Dalga 2d — L7)

**Ne yapar:** İç aydınlatmada rahatsız edici kamaşmayı birleşik kamaşma oranı (UGR) ile değerlendirir.

- **UGRNOKTA:** çizimdeki armatürler için bir ya da birden çok gözlemci noktasında, bakış yönü taramasıyla UGR hesaplar.
- **UGRTABLO:** bir armatür tipinin standart odalardaki UGR tablosunu (CIE 117 / CIE 190 tablo yöntemi) fotometriden hesaplar.
- **Parıltı tablosu:** armatürün ortalama parıltısını L(C, γ) verir (ekranlı iş yerlerinde γ ≥ 65° sınırı denetimi).

Kod:
- `src/light/glare.js`: saf hesap (DOM yok). Guth konum indeksi, izdüşüm alan, parıltı, nokta UGR, bakış taraması, biçim çarpanı, karşılıklı yansıma, akı paylaşımı, tablo yöntemi, parıltı tablosu, CSV.
- `src/ext/ugr.js`: arayüz. UGRNOKTA, UGRTABLO komutları, diyaloglar, çizime yazma ve rapor bölümü.
- `src/ext-api.js` (`// ---- d2y/ugr ----` bloğu): `registerUgrBackground` / `ugrBackground` kancası. Geçerli `RADYOZITE` çözümü varsa gözdeki dolaylı aydınlık düzeyini buradan verir.
- `tests/ugr.test.js`: analitik ve yapısal testler.

Armatür tipleri FOTOMETRİ kitaplığından (bkz. `illum.md`) okunur. Yeni dosya yükleme UGR diyaloglarında yoktur; tipler FOTOMETRİ diyaloğunda eklenir.

## Komutlar

- `UGRNOKTA` / `UGRPOINT` / `UGRN` (**Elektrik → Aydınlatma** menüsünde "UGR noktası"): armatürleri seçin. İsterseniz odayı veren kapalı polyline'ı da seçime ekleyin. Komut çalışınca gözlemci noktalarını tıklayın; Enter ile diyalog açılır. Diyalogda şunlar girilir:
  - Göz yüksekliği [m]: oturan gözlemci için 1,2, ayakta duran için 1,7 yaygın kabuldür (proje kabulü).
  - Bakış açısı başlangıç / bitiş / adım [°]. Varsayılan 0–360° / 15°, yani 24 yön. Açı dünya +X ekseninden saat yönünün tersine ölçülür. 360°'lik tam turda bitiş değeri tekrar hesaplanmaz. Bitiş başlangıçtan küçük ya da eşitse aralık 0° üzerinden sarılır (örn. 270 → 90, kuzey üzerinden 270°…450° olarak taranır). Tarama en çok 720 yöndür; daha fazlası gerekiyorsa (örn. 0,1° adım) hesap yapılmaz, hata verilir — kısmi tarama en büyük değeri kaçırabileceğinden kesilmiş sonuç döndürülmez.
  - Lb kaynağı: "Otomatik" (önce RADYOZITE sonucu, yoksa kutu oda yaklaşımı), "E_ind [lx]" ya da "Lb [cd/m²]" (kullanıcı değeri).
  - Yansıtma ρ tavan / duvar / zemin, tavan yüksekliği (boş bırakılırsa en yüksek armatür), görüş alanı sınırı ve "FOTOMETRİ bakım faktörünü uygula" (varsayılan kapalı: UGR yeni durum değeriyle verilir).
  - Armatür tipi, montaj yüksekliği, eğim ve dönüş FOTOMETRİ ile aynı kuralla çözülür: ARMATURTIPI → öznitelik → blok eşlemesi → yükselti → tip → genel.
  - Sonuç tablosunda her nokta için en büyük UGR, bu değerin yönü, Lb, Lb kaynağı ve tüm yönlerdeki değerler gösterilir.
  - "Çizime yaz ve rapora kaydet" `E-AYD-HESAP` katmanına şunları yazar: gözlemci dairesi, en büyük UGR yönünü gösteren çizgi ve "UGR 19,3" yazısı. İşlem tek geri alma adımıdır. Sonuç `.vcad` ile saklanır. Tipi ya da montaj yüksekliği belirsiz olduğu için hesaba katılmayan blok varsa sonuç raporda sayısıyla yazılır ve UGR sınırı "uygun" sayılmaz. Çizim nesneleri sıradan CIRCLE / LINE / TEXT olduğu için DXF'te de kalır.
- `UGRTABLO` / `UGRTABLE` / `UGRT`, ayrıca `LUMINANSTABLO` / `PARILTITABLO` / `LUMINANCETABLE`: armatür tipi seçilir ve iki tablo gösterilir:
  - UGR tablosu: 19 oda × 5 yansıtma birleşimi × enine/boyuna. Değerler 1000 lm'ye normalize edilir; istenirse tipin akısına göre düzeltilir.
  - Parıltı tablosu: C0…C315 ve γ 45…85°. Kullanıcı bir parıltı sınırı girerse γ ≥ 65° değerleri denetlenir ve aşan hücreler işaretlenir.
  - "UGR tablosu CSV" ve "Parıltı tablosu CSV": `;` ayraçlı, ondalık virgüllü (Excel TR) dışa aktarma.
  - "Rapora kaydet": tablo projede saklanır ve elektrik hesap raporunun "Ek hesaplar" bölümünde bir özet olarak (7 oda) yer alır.

## Model

```text
extData('ugr') = { params: {name, eyeH, from, to, step, rc, rw, rf, Hc, lbMode: 'auto'|'Eind'|'Lb', Eind, Lb, fov, useMF, textH},
                   runs: [{name, date, eyeH, rho:[c,w,f], nLum, used, sweep, eyes:[{x, y (çizim birimi), UGR, az, Lb, LbSrc}]}],
                   tables: [{typeId, name, file, date, cross[19][5], end[19][5], correction, actual, fluxKind, Lmax65, limit, over}],
                   tcalc: {type, fov, corrected, limit} }
Işık yayan geometri (glare.js luminousGeometry): {shape: 'rect'|'round', L (yerel X / C0), W (yerel Y / C90), D, h: [C0, C90, C180, C270 yüz yüksekliği]}
```

Işık yayan alanın kaynakları şunlardır:
- Tip kaydı: `emitL`, `emitW` (FOTOMETRİ tip tablosu).
- EULUMDAT: satır 16–17 alan boy/çap ve en (en 0 ise yuvarlak), satır 18–21 C0/C90/C180/C270 yüz yükseklikleri. `ldtLuminousHeights` dosya metninden okur.
- IES LM-63: genişlik / boy / yükseklik. Negatif değer yuvarlak biçim demektir.

## Formüller

### UGR (CIE 117:1995 §3)

UGR = 8 · log10[(0,25 / Lb) · Σ L² · ω / p²]

- **L = I / A_p** [cd/m²]: armatürün gözlemciye doğru ortalama parıltısı. I armatürden göze doğru ışık şiddetidir (illum.js `intensityC`, akı ölçeği, lamba seti ve TILT dahil). A_p o doğrultudaki izdüşüm ışık yayan alandır:
  - dikdörtgen: A_p = L·W·max(0, cos γ) + sin γ · (W·h0·max(0, cos C) + L·h90·max(0, sin C) + W·h180·max(0, −cos C) + L·h270·max(0, −sin C))
  - yuvarlak: A_p = π·D²/4·max(0, cos γ) + D·h̄·sin γ
- **ω = A_p / r²** [sr]. Formülün geçerlilik aralığı 0,0003 < ω < 0,1 sr'dir. Aralık dışındaki kaynaklar hesaba katılır ama uyarı verilir. Küçük kaynak düzeltmesi (CIE 147) uygulanmaz.
- **p: Guth konum indeksi.** CIE 117, Luckiesh–Guth (1949) çizelgesini kullanır. VoltCAD çizelgeyi kopyalamaz; aynı veriye uydurulmuş kapalı biçimli bağıntıyı kullanır (IES Lighting Handbook; Kim, Han ve Kim 2009; Radiance/evalglare'deki bağıntıyla aynıdır):
  p = exp[(35,2 − 0,31889·τ − 1,22·e^(−2τ/9))·10⁻³·σ + (21 + 0,26667·τ − 0,002963·τ²)·10⁻⁵·σ²]
  - Görüş koordinatları: R görüş çizgisi boyunca ileri uzaklık, T yanal uzaklık, H göz düzleminin üstündeki yükseklik.
  - σ = atan(√(T²+H²)/R) ve τ = atan(T/H), ikisi de derece.
  - Doğrulama: H/R = 0,5 için p ≈ 2,86, H/R = 1,0 için p ≈ 7,0 (Luckiesh–Guth verisiyle uyumlu; test vardır).
  - Kullanıcı kendi H/R × T/R çizelgesini verirse  çift doğrusal enterpolasyon yapılır. Çizelge dışındaki kaynak alınmaz.
- **Görüş alanı:** görüş çizgisi yataydır. Arkadaki (R ≤ 0) ve göz düzleminde ya da altındaki (H ≤ 0) kaynaklar alınmaz. Seçeneğe bağlı olarak (varsayılan açık) H/R > 1,9 ya da T/R > 3 olan kaynaklar da alınmaz; bu sınır Guth çizelgesinin kapsadığı aralıktır.
- Σ = 0 ise UGR "<10" gösterilir. CIE ölçeği 10…30 aralığındadır.
- Göz yüksekliği girilen tavandan yüksekse ya da bütün armatürler göz yüksekliğinde veya altındaysa sonuç verilmez ("<10" yazılmaz).

### Arka plan parıltısı Lb (radyozite yokken: "yaklaşık")

Lb = E_ind / π. E_ind gözdeki dolaylı aydınlık düzeyidir. Radyozite çözümü yokken aşağıdaki kutu oda yaklaşımı kullanılır. Bu yaklaşım, kullanım (yararlanma) oranı yöntemlerinin üç yüzeyli bir biçimidir:

1. **Oda kutusu:**
   - UGRNOKTA: seçilen kapalı polyline'ın çevreleyen dikdörtgeni. Polyline seçilmemişse armatürlerin ve gözlemcilerin çevresi + 0,5 m alınır ve uyarı verilir.
   - Taban z = 0'dadır, tavan girilen yükseklikte (ya da en yüksek armatürde).
   - Tablo yönteminde taban göz düzlemidir, tavan armatür düzlemidir (H).
2. **Doğrudan akı paylaşımı:**
   - Her armatürün dağılımı 5° × 5° kutulara bölünür; her kutunun akısı I·ΔΩ'dır.
   - Yukarı giden akı tavana yazılır.
   - Aşağı giden akı, taban düzlemine oda izi içinde çarpıyorsa tabana, çarpmıyorsa duvarlara yazılır. Oda izi UGRNOKTA'da çokgendir, tabloda dikdörtgendir.
   - Her yüzeyin doğrudan aydınlık düzeyi E_dir,i = Φ_i / A_i olur.
3. **Üç yüzeyli karşılıklı yansıma:** E_ind,i = Σ_j F_ij · ρ_j · (E_dir,j + E_ind,j). Biçim çarpanları:
   - Taban–tavan: eşit paralel dikdörtgenler arası analitik bağıntı (Howell katalogu C-11).
   - Diğerleri: Σ_j F_ij = 1 ve karşılıklılık A_i·F_ij = A_j·F_ji kurallarından.
   - 3 × 3 sistem doğrudan çözülür.
4. **Lb = E_ind,duvar / π**, yani duvarlara gelen ortalama dolaylı aydınlık düzeyi. Bu, CIE 117 / CIE 190 tablo yönteminin duvar dolaylı aydınlık düzeyi kabulüdür. Nokta yönteminde de, tabloyla tutarlı olsun diye aynı kabul kullanılır.

RADYOZITE sonucu varsa onun E_ind değeri kullanılır.

### Tablo yöntemi (CIE 117 §4, CIE 190:2010)

- **Standart odalar** (X × Y, H biriminde; X görüş çizgisine dik, Y görüş çizgisi boyunca): 2×2, 2×3, 2×4, 2×6, 2×8, 2×12, 4×2, 4×3, 4×4, 4×6, 4×8, 4×12, 8×4, 8×6, 8×8, 8×12, 12×4, 12×6, 12×8.
- **Yansıtma birleşimleri** (tavan/duvar/zemin): 70/50/20, 70/30/20, 50/50/20, 50/30/20, 30/30/20.
- **Armatür düzeni:** armatürler göz düzleminin H üstünde, S = 0,25·H aralıklı düzenli ızgaradadır. Hücre merkezleri: (i + ½)·S.
- **Gözlemci:** arka duvarın ortasında, göz düzleminde, görüş çizgisi Y boyunca yatay.
- **Enine / boyuna (CIE 117 crosswise / endwise):** enine görünüşte armatür ekseni görüş çizgisine dik, boyunada paraleldir. **Armatür ekseni ışık yayan alanın uzun kenarından türetilir** (`tableAxis`): L yerel X (C0–C180), W yerel Y (C90–C270) ölçüsüdür; L > W ise eksen C0–C180, aksi halde (kare ve yuvarlak dahil) C90–C270 alınır. Doğrusal armatürde EULUMDAT dosyasının ekseni C90–C270, IES dosyasınınki C0–C180 çıkar (`emitDims`). Kare / yuvarlak alanda eksen C90–C270 kabulüdür (doğrusal armatür alışkanlığı). Seçilen eksen diyalogda ve CSV'de yazılır; üretici belgesiyle doğrulanmalıdır.
- **Normalizasyon:** 1000 lm. Göreli fotometride referans lamba akısı (EULUMDAT 1. set / IES lamba akısı), mutlak fotometride dağılımdan bulunan armatür akısıdır. Başka akı için UGR = UGR_tablo + 8·log10(Φ/1000). Düzeltme, tipin gerçek akısı için diyalogda ve CSV'de verilir.
- **H'den bağımsızlık:** Σ L²ω/p² ∝ Φ/A_p ve Lb ∝ N·Φ/(X·Y·H²) olduğundan tablo H'ye bağlı değildir (test vardır). ω geçerlilik uyarıları tabloda gösterilmez.
- **Hesap kolaylığı:** akı paylaşımında eksen başına en çok 16 temsilî armatür ağırlıklı olarak kullanılır. Kamaşma toplamında ise tüm armatürler hesaba girer.

### Parıltı tablosu

L(C, γ) = I(C, γ) · k / A_p(C, γ). Değerler yeni durum içindir (MF = 1); tipin akı ölçeği ve lamba seti dahildir.

Ekranlı iş yerleri için armatür ortalama parıltı sınırı γ ≥ 65°'te denetlenir. Kaynak: EN 12464-1, ekranlı iş yerleri bölümü (2011 sürümünde §4.10; 2021 sürümünde karşılık gelen bölüm). Sınır değeri VoltCAD'de **yoktur**: kullanıcı standarttan doğrulayıp girer.

## Doğrulama (tests/ugr.test.js)

- Guth: p(0, 0) = 1; H/R 0,5 için ≈ 2,86 ve 1,0 için ≈ 7,0. Yükseklik ve yanal konumla değişim yönü de denetlenir.
- Tek kaynak elle hesap: izotrop 1000 cd, 0,6 × 0,6 m, R = 4, H = 1,6 m, Lb = 40. Formül adım adım yeniden hesaplanır.
- İzdüşüm alan:
  - düz, yan yüzlü ve yuvarlak durumlar;
  - Lambert panelde parıltının sabit olması.
- Biçim çarpanı:
  - küpte 0,19982;
  - satır toplamları 1;
  - karşılıklılık.
- Karşılıklı yansıma: eşit ρ ve alanla orantılı doğrudan akıda E_ind = ρ·E/(1−ρ) (kapalı kutu enerji dengesi). ρ = 0'da dolaylı bileşen yoktur.
- Akı paylaşımı:
  - izotrop kaynakta akının yarısı tavana gider;
  - geniş odada aşağı akı tabana gider;
  - kutu akılarının toplamı 4π·I'dır.
- Tablo:
  - 19 × 5 × 2 yapı;
  - döner simetride enine = boyuna;
  - ρ arttıkça UGR azalır, oda büyüdükçe artar;
  - 1000 lm normalizasyonu dosya akısından bağımsızdır;
  - sonuç H'den bağımsızdır;
  - ışık yayan alan iki katına çıkınca UGR −8·log10 2 değişir;
  - akı düzeltmesi 8·log10(Φ/1000)'dir;
  - asimetrik dağılımda enine ≠ boyuna.
- Nokta yöntemi, standart odada gözlemci konumunda tablo değerini ±0,1 içinde verir.

Üretici veri sayfasıyla ±1 UGR karşılaştırması gerçek (kullanıcının içe aktardığı) LDT ile yapılmalıdır. Depoda yalnız kurgusal, sentetik fotometri vardır; üretici verisi gömülmez.

## Kabuller ve sınırlamalar

- **Lb yaklaşıktır.** Lb kutu oda ve üç yüzey yaklaşımıyla bulunur; engel, mobilya, pencere ve gün ışığı yoktur. UGRNOKTA'da çokgen oda yalnız doğrudan akı paylaşımında çokgen olarak kullanılır. Biçim çarpanları çevreleyen dikdörtgenden hesaplanır. Odanın geçerli bir `RADYOZITE` çözümü varsa ve Lb kaynağı "Otomatik" ise dolaylı aydınlık düzeyi o çözümden alınır, bu yaklaşım kullanılmaz.
- **Yalnız doğrudan görünürlük.** Armatürün göze görünürlüğü engellerle denetlenmez.
- **Görüş çizgisi yataydır.** Eğik bakış ve göz düzleminin altındaki kaynaklar (Iwata indeksi) desteklenmez.
- **Parıltı ortalamadır.** Ortalama parıltı I/A_p ile bulunur; ışık yayan yüzeyde düzgün dağılım varsayılır. Yüksek parıltılı noktasal LED'lerde gerçek parıltı daha yüksektir.
- **Guth bağıntısının sapması.** Kapalı biçimli Guth bağıntısı çizelgeden birkaç yüzde sapabilir. Görüş çizgisine çok yakın yanal kaynaklarda indeks hafifçe düşer; bu yüzden tarama sonucunda en büyük değer, armatüre tam bakan yönden 15° kadar sapabilir.
- **Gözlemci konumu değişim tablosu yok.** Üretici tablolarındaki S = 1,0H / 1,5H / 2,0H gözlemci konumu değişim satırları hesaplanmaz.
- **Tablo yönleri bir kabuldür.** Tablo değerleri (enine/boyuna yönü dahil) VoltCAD hesabıdır ve üretici veri sayfasıyla karşılaştırılmalıdır.
- **Varsayılan değerler proje kabulüdür.** Göz yüksekliği 1,2 m, yansıtmalar 70/50/20 ve tarama adımı 15° birer proje kabulüdür; standart değeri değildir.
- Standart metni ve çizelgeleri kopyalanmamıştır. Bağıntılar ilk ilkelerden yeniden türetilmiş ve kaynakları belirtilmiştir.
