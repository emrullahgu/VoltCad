# Topraklama ağı — IEEE Std 80-2013 adım ve dokunma gerilimleri

**Ne yapar:** Homojen toprakta, eşit aralıklı dikdörtgen (Lx × Ly) topraklama ağı için IEEE Std 80-2013 basitleştirilmiş denklemleriyle izin verilen dokunma/adım gerilimlerini, ağ direncini, GPR'yi, ağ (dokunma) gerilimi Em ile adım gerilimi Es'yi hesaplar ve Em ≤ Edokunma, Es ≤ Eadım kontrolünü yapar. Her ara değer bağıntısıyla birlikte gösterilir.

**Kullanım**
- Hesap sekmesi → **IEEE 80 topraklama ağı (adım / dokunma)**: girdiler ρ, ρs, hs (0 = yüzey tabakası yok), Lx, Ly, iletken aralığı D *veya* iletken sayıları (nX: x'e paralel, nY: y'ye paralel), h, d, çubuk sayısı/boyu/yerleşimi, IG (doğrudan ya da If = 3I0, Sf, Df/X/R, f ile), tf, ts, kontrol ölçütü (50/70 kg).
- **TOPRAKAG** (TOPRAKLAMAAGI, EARTHGRID; menü: Elektrik → Topraklama ve yıldırım): seçili dikdörtgeni (kapalı LWPOLYLINE veya POLYLINE2D; döndürülmüş ya da OCS normali −Z olan aynalanmış polyline olabilir, yay kenarlı olamaz) ya da tıklanan dikdörtgeni / iki köşeyi alır, ölçüleri hesaba aktarır; "Ağı çiz" ile iletkenleri LINE, çubukları `VC_TOPRAKLAMA_ELEKTROT` bloğu olarak **E-TOPRAKLAMA**, sonuç notunu **E-HESAP** katmanına çizer (tek geri alma adımı; katman ve blok tanımı geri almada kalır). Çubuklar önce köşelere, sonra çevre düğümlerine eşit dağıtılır (iç bölge seçeneğinde iç düğümlere). Esc ile köşe seçimi, Vazgeç/Esc ile diyalog iptal edilir.
- Ağın x yönü (Lx, nX) dikdörtgenin dünya +X eksenine — UCS etkinse UCS +X eksenine — en yakın kenarıdır; iki köşe UCS'ye göre alınır. Ölçüler çizim biriminden (mm, cm, m, inç, ft, km; birimsizse mm kabul) metreye çevrilir.
- Pafta sekmesinde ve açık çizim yokken çalışmaz (uyarı verir).
- Elektrik hesap raporu: "Rapora ekle" işaretliyse (TOPRAKAG çizince otomatik) "3A. Ek hesaplar" altına girdiler, bağıntı tablosu ve kontrol sonucu yazılır; uygunsuzluk "4. Sonuç" listesine eklenir. Durum projeyle (.vcad) saklanır.
- Girdiler sonradan değişirse çizimdeki sonuç notu eskir: Hesap sekmesi, MESAJLAR (`TOPRAK.NOT`) ve rapor bunu bildirir; ağı TOPRAKAG ile yeniden çizin. Çizimde birden çok ağ notu varsa her biri ayrı karşılaştırılır. TOPRAKAG penceresinde Vazgeç projeyi değiştirmez. Topraklama yöntemi seçili ama UTp yoksa rapor "kontrol edilemedi" yazar.

**Bağıntılar** (IEEE Std 80-2013; numara yalnız kesin bilinenlerde verilmiştir)
- Cs = 1 − 0,09·(1 − ρ/ρs)/(2hs + 0,09) — Denk. (27)
- Eadım,50/70 = (1000 + 6·Cs·ρs)·0,116 / 0,157 /√ts — Denk. (29), (30); Edokunma,50/70 = (1000 + 1,5·Cs·ρs)·0,116 / 0,157 /√ts — Denk. (32), (33)
- Rg = ρ·[1/LT + 1/√(20A)·(1 + 1/(1 + h·√(20/A)))] (Sverak) — Denk. (52); GPR = IG·Rg
- Numarasız (standardın ağ/adım gerilimi basitleştirilmiş denklemleri): Em = ρ·Km·Ki·IG/LM, Es = ρ·Ks·Ki·IG/LS, n = na·nb·nc·nd (na = 2LC/Lp, nb = √(Lp/(4√A)), nc = nd = 1 dikdörtgende), Ki = 0,644 + 0,148n, Kh = √(1 + h/h0) (h0 = 1 m), Kii = 1 (çubuk köşe/çevrede) veya 1/(2n)^(2/n), Km = 1/(2π)·[ln(D²/(16hd) + (D+2h)²/(8Dd) − h/(4d)) + Kii/Kh·ln(8/(π(2n−1)))], Ks = 1/π·[1/(2h) + 1/(D+h) + (1 − 0,5^(n−2))/D], LM = LC + LR veya LC + [1,55 + 1,22·Lr/√(Lx²+Ly²)]·LR, LS = 0,75LC + 0,85LR, IG = Df·Sf·If, Df = √(1 + Ta/tf·(1 − e^(−2tf/Ta))), Ta = (X/R)/(2πf).

**Kabuller**
- ρs, hs, Sf, Df ve vücut ağırlığı (varsayılan 50 kg, daha temkinli) proje kabulüdür; formdaki varsayılan sayılar yalnız örnektir. Df ve X/R girilmezse Df = 1 alınır (uyarı verilir); asimetri payının en büyük değeriyle (√3) de sağlanmayan ölçütün yanına pencerede ve raporda "UYGUN" değil "Kontrol edilemedi" yazılır.
- Dx ≠ Dy ise Em ve Es her iki aralıkla hesaplanır, büyük (elverişsiz) olan alınır (proje kabulü; denklemler eşit aralık varsayar).
- D modunda iletken sayısı, gerçek aralık ≤ D olacak şekilde yukarı yuvarlanır.

**Sınırlamalar**
- hs en çok 2 m, çubuk boyu Lr en çok 200 m olabilir: cm ya da mm yazılmış değerle hesap yapılmaz. Topraklama yöntemi seçiliyken geçersiz yazılmış tf de hesabı durdurur; boş tf yerine ts kullanılır.
- Doğrulanmamış, hatalı noktalı ya da arıza süresini kapsamayan UTp eğrisi sağlansa bile sonuç "kontrol edilemedi" olur; aşılırsa "uygun değil" yazılır.
- UTp hiç girilmemişse EN 50522 denetimi yapılmaz; hesap raporunun sonucunda "isteğe bağlı sınır değeri girilmediği için kontrol edilemeyen koşullar" satırında adıyla yazılır.
- Em / Es denklemlerinin aralığı dışında "güvenli" sonucu yalnız GPR ≤ Edokunma ise (UTp girilmişse ayrıca GPR ≤ UTp ise) verilir; yoksa sonuç "belirsiz"dir.
- Yalnız homojen toprak ve dikdörtgen ağ; iki/çok katmanlı toprak, L/T biçimli ya da düzensiz ağlar için bilgisayar destekli analiz gerekir.
- Geçerlilik uyarıları: n ≤ 25, 0,25 m ≤ h ≤ 2,5 m, d < 0,25h, D > 2,5 m, 0,03 s ≤ ts ≤ 3 s; aşılırsa sayılar gösterilir ama "sağlıyor" denmez: "Karar verilemez" yazılır, rapora sorun olarak girer. GPR ≤ Edokunma ise Em/Es denklemlerine gerek yoktur; yalnız ts aralığı aranır.
- İletken kesiti (ısıl dayanım), metal–metal dokunma, çit/aktarılan potansiyeller hesaplanmaz.
- Türkiye "Elektrik Tesislerinde Topraklamalar Yönetmeliği" izin verilen dokunma gerilimi sınırları kodlanmamıştır; sonuçları yönetmelikteki sınırlarla kullanıcı karşılaştırmalıdır.

**Kod / test:** `src/earthgrid.js` (saf hesap, dikdörtgen çerçevesi `rectFrame` / `entityRectFrame`, çizim varlıkları), `src/ext/earthgrid.js` (arayüz, komut, rapor), `tests/earthgrid.test.js`, `tests/earthgrid-draw.test.js` (elle hesaplanmış değerler, UCS / OCS −Z çerçevesi, ezdxf denetimi).
