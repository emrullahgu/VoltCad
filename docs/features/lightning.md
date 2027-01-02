# Yıldırımdan korunma — IEC 62305-3 dış YKS (yuvarlanan küre, ağ, iniş, ayırma mesafesi)

**Ne yapar:** YKS sınıfına (I–IV) göre yuvarlanan küre analizini planda (çatı referans düzlemi) ve kesitte yapar, ağ (göz) yöntemini denetler, gerekli iniş iletkeni sayısını bulup çevreye yerleştirir, ayırma mesafesini hesaplar ve metraj çıkarır. Sonuçlar çizime (YK-… katmanları), Hesap sekmesine, elektrik hesap raporuna ("3A. Ek hesaplar") ve genel Metraj penceresine girer.

**Komutlar** (**Elektrik → Topraklama ve yıldırım** → "Yıldırımdan korunma (IEC 62305-3)…"; pafta sekmesinde çalışmaz)
- **YK / YILDIRIM / LPS**: merkez pencere — YKS sınıfı, Tablo 2/4/10 özeti, tüm komutlar, rapora ekle.
- **YKCUBUK**: planda yakalama çubuğu (`VC_YK_CUBUK`, YK-CUBUK); yükseklik `3`, `2.5` veya `H=2,5` yazılarak değişir, YK_H özniteliğinde saklanır; imleçte koruma dairesi önizlenir.
- **YKPLAN**: çatı sınırı (kapalı polyline) + çubuklar (seçimde yoksa çatı içindekiler) → koruma daireleri (YK-KORUMA), korunmayan çatı alanı taraması ve oranı, p > h olan uç çiftleri (YK-KORUNMAYAN), not (YK-NOT). Çatı referans düzlemi kotu nota ve iniş boyu önerisine yazılır.
- **YKUC** / **YKKESIT**: kesitte düşey yakalama ucu çizer / seçili profil + uçlar üzerinde küreyi yuvarlar: merkez izi (YK-KESIT-IZ), korunan bölge sınırı yayları (YK-KESIT), yapıya değen nokta ve yüzeyler (YK-KESIT-TEMAS). YK-CUBUK/YK-ILETKEN/YK-INIS katmanları yakalama düzeni, diğerleri yapı sayılır.
- **YKAG**: çatı sınırı + iletkenler → gözler (en küçük alanlı çevreleyen dikdörtgen a × b), w'yi aşan gözler ve ağ dışı çatı (YK-AG-HATA), kenar örtüsü. İletkenler isteğe bağlı YK-ILETKEN katmanına taşınır; çatı kenarı çevre iletkeni sayılabilir (ör. metal parapet örtüsü).
- **YKINIS**: kapalı çevre → n = max(2, ⌈P/d⌉); eşit aralık (tıklanan köşeden) ya da dışbükey köşeler + ara inişler (aralık ≤ d); `VC_YK_INIS` (YK_NO, YK_L öznitelikleri).
- **YKAYIRMA**: ayırma mesafesi; **YKMETRAJ**: çubuk (yüksekliğe göre), YK-ILETKEN boyu, iniş adedi/boyu (CSV). Satırlar genel metraja <!-- geliştirici -->`registerBoqSection` kancasıyla <!-- /geliştirici -->eklenir; bu bloklar genel sembol sayımında yinelenmez.
- Hesap sekmesi → **Yıldırımdan korunma (IEC 62305-3)**: r, d = 2r, sehim p, iniş sayısı, ayırma mesafesi.

**Değerler ve bağıntılar** (IEC 62305-3:2010 numaralandırması)
- Tablo 2: R = 20 / 30 / 45 / 60 m; göz 5×5 / 10×10 / 15×15 / 20×20 m (YKS I / II / III / IV).
- Tablo 4: iniş iletkenleri arası tipik (tercih edilen) uzaklık 10 / 10 / 15 / 20 m; 5.3.3: yalıtılmamış YKS'de en az 2 iniş, çevreye olabildiğince eşit ve açık köşelere.
- 6.3, Denk. (4): s = ki·(kc/km)·l. Tablo 10 ki = 0,08 / 0,06 / 0,04 / 0,04; Tablo 11 km: hava 1, beton/tuğla/ahşap 0,5 (başka malzeme: üretici değeri); Tablo 12 kc: 1 iniş 1 (yalnız yalıtılmış YKS), 2 iniş 0,66, ≥ 3 iniş 0,44 (B tipi topraklama; A tipinde komşu elektrot dirençleri en çok 2 kat farklıysa, aksi halde kc = 1). 6.3.2 basit yaklaşımda l iniş boyunca düşey uzunluktur.
- Geometrik (küre tanımından, Pisagor): koruma yarıçapı r = √(2Rh − h²) (h ≥ R → r = R); sehim p = R − √(R² − (d/2)²) (DEHN kılavuzu s. 66). Eşit yükseklikte p ≤ h ⇔ d ≤ 2r (testte doğrulanır).
- Plan: korunmayan alan = çatı − ∪ dairelerin, Green teoremiyle kesin; sınır yayları bulge ile taranır. Komşu çiftler Gabriel grafı (kare düzende köşegen dahil).
- Kesit: küre merkezi = parçaların R ötelemesi ve köşelerin R yaylarının üst zarfı; zarf kırığında iki temas → korunan bölge yayı; düşey yüzeyde kayma → yan yüzey teması.
- 2024 baskısında (IEC 62305-3:2024) numaralar değişti: iniş aralığı Tablo 5, ki/km/kc Tablo 11/12/13, Ek A kaldırıldı.

**Doğrulama kaynakları**
- IEC 62305-3:2010 önizleme (içindekiler; tablo/madde numaraları): https://vde-verlag.de/iec-normen/preview-pdf/info_iec62305-3{ed2.0}b.pdf
- EN 62305-3:2011 (DSTU EN 62305-3:2012) metni — Tablo 2: https://dnaop.com/html/61930_3.html ; 5.3.3 ve Tablo 4: https://dnaop.com/html/61930_4.html ; 6.3, Denk. (4), Tablo 10–12: https://dnaop.com/html/61930_5.html
- DEHN Lightning Protection Guide, 3. baskı 2014 (Tablo 5.1.1.1, 5.1.1.2 sehim tablosu — testlerde karşılaştırıldı, 5.1.1.3, 5.2.1.1, 5.6.1, 5.6.2; km ve p formülü): https://www.dehn-international.com/sites/default/files/media/files/lpg_en_complete.pdf
- ABB/Furse teknik referans (Tablo 4 değerleri, en az 2 iniş): https://library.e.abb.com/public/ee4d371685e544e09e8d9712fbd716c9/IEC%20BS%20EN%2062305%201%20-%204.pdf
- IET, "Separation from lightning conductors" (s bağıntısı, ki/km, örnek s = 0,63 m; makaledeki n = 2 için kc = 0,5 değeri 2010 Tablo 12 ile uyuşmaz, 0,66 kullanıldı): https://electrical.theiet.org/media/1437/separation-from-lightning-conductors.pdf
- IEC 62305-3:2024 önizleme (yeni numaralar): https://cdn.standards.iteh.ai/samples/22760/c8d9df6bfb0f43a9a68af592097c2ee3/IEC-62305-3-2024.pdf

**Çatı sınırı:** Kendini kesen sınırda korunan alan ve ağ gözü hesaplanmaz; sınırı düzeltin.

**Kabuller:** YKS sınıfı proje girdisidir; IEC 62305-2 risk analizi ayrı `YILDIRIMRISK` komutuyla yapılır ve önerilen sınıf oradan bu pencereye aktarılabilir ([earthlp](earthlp.md)); varsayılan III ve 2 m çubuk yalnız örnektir. Plan analizinde tüm uçlar aynı düz çatı referans düzlemindedir; çiftlerde iki yüksekliğin küçüğü alınır. Kesitte zemin profilin en alt kotunda yataydır (kapatılabilir). Ağ denetimi plan izdüşümünde yapılır. Köşe yerleşiminde köşe = yön değişimi ≥ 20° olan dışbükey köşe (geometrik ölçüt). Uzunluklar çizim biriminden metreye çevrilir. Türk mevzuatına atıf yapılmamıştır.

**Kesit ve zemin:** YKKESIT'te zemin seçeneği açıksa profilin en alt kotundaki yatay parçalar zemin sayılır; seçenek kapalıysa ya da seçimde bu parçalardan başka yapı yoksa (yalnız düz çatı ya da iki ucunda parapeti olan düz çatı) bunlar yapıdır ve zemin eklenmez. İki duvar arasındaki parça gerçekten zeminse zemin çizgisini duvarların dışına uzatın. Pencere hangisinin uygulandığını yazar.

**Önceki çıktılar:** YKPLAN, YKKESIT ve YKAG yalnız seçilen çatının / kesitin kendi çıktısını yeniler; yakındaki çatınınkine dokunmaz. Eski sürümde çizilmiş ya da çatısı silinmiş çıktının sahibi bilinmez: varsa pencerede ayrıca sorulur, işaretlenmedikçe silinmez. Vazgeç proje ayarlarını (YKS sınıfı, kot, iniş boyu) değiştirmez.

**Sınırlamalar:** Koruma açısı yöntemi (Şekil 1 grafiği) doğrulanabilir sayısal tablo bulunamadığından eklenmedi. Kesit 2B'dir; küre yalnız yukarıdan erişebildiği konumlarda değerlendirilir (saçak/çıkma altı boşluklar yok sayılır). Plan analizi çatı üstü yapıları ve kenardan yan darbeyi içermez. Eğimli çatıda göz eğim yüzeyinde ölçülmelidir. Ek C ayrıntılı kc, yalıtılmış YKS (5.3.2) iniş kuralları, topraklama düzeni, malzeme kesitleri (Tablo 6) ve iç YKS hesaplanmaz. Dizi bloklarının (VC_ARRAY) içindeki çubuk/inişler analizde ve metrajda sayılmaz (MINSERT sayılır). Metraja bağlantı/klemens/tutucu payı dahil değildir.

**Kod / test:** `src/lightning.js` (saf hesap ve çizim varlıkları), `src/ext/lightning.js` (komutlar, Hesap, rapor, metraj), `src/ext-api.js` + `src/boq.js` (`registerBoqSection` kancası), `tests/lightning.test.js` (elle hesaplanmış değerler), `tests/lightning-dxf.test.js` (metraj, ezdxf 0 hata, libredwg geri okuma), `tests/lightning-ext.test.js` (kayıtlar, rapor, gerçek PDF).

**Birleştirme notu (2c-14a):** `origin/wf/lightning` dalı `dalga-1` üzerine alındı. <!-- geliştirici -->`registerBoqSection` kancası `src/ext-api.js` dosyasının sonundaki `// ---- d2x/legacy ----` bloğuna taşındı (registry nesnesi değiştirilmedi); `src/boq.js` MINSERT sayımında `count.js` ortak kuralını (`insertCount`) korur.<!-- /geliştirici --> Alt komutlara İngilizce eş adlar eklendi: LPSROD, LPSPLAN, LPSTIP, LPSSECTION, LPSMESH, LPSDOWN, LPSSEP, LPSBOQ. IEC 62305-2 risk analizi `YILDIRIMRISK` komutundadır; sonucu bu bölümün raporuna da yazılır.
