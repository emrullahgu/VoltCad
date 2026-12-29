# Bloklaştır: BLOKLASTIR / BLOCKIFY — parçalanmış sembolleri INSERT'e çevirme

Başka programlardan gelen ya da parçalanmış (EXPLODE) çizimlerde semboller çoğu kez çizgi, yay, daire ve yazı yığını olarak durur; sayım, metraj, çapraz başvuru ve öznitelik tabanlı her iş bu yüzden çalışmaz. **BLOKLAŞTIR**, kullanıcının seçtiği bir örnek grubun (ya da kütüphanedeki bir blok tanımının) çizimdeki tüm kopyalarını — döndürülmüş, ölçeklenmiş, aynalanmış olsalar da — bulur, önizlemede renkli gösterir, kısmen silinmiş ya da başka bir sembolün parçası olan şüpheli eşleşmeleri ayrı listeler, yakındaki yazıları öznitelik (ATTRIB) yapar ve hepsini **tek geri alma adımıyla** blok eklemesine (INSERT) çevirir.

Kod: `src/blockify.js` (saf mantık: imza, uzamsal dizin, varsayım üretimi, Procrustes/Kabsch, sınıflandırma, dönüşüm planı), `src/ext/blockify.js` (komutlar, önizleme kaplaması, "Bloklaştır" sekmesi, uygulama). Test: `tests/blockify.test.js`.

Mevcut `COUNT` paletindeki "parçalanmış olabilir" denetimi (`src/count.js findExploded`) yalnız çizimde **aynı ölçekte zaten eklenmiş** blokları arar; BLOKLAŞTIR ölçeği bilinmeyen, örnekten tanımlanan ve kütüphanedeki tüm sembolleri birlikte arar. İkisi bağımsızdır; COUNT davranışı değişmedi.

## Komutlar

| Komut | Türkçe | İş |
|---|---|---|
| `BLOCKIFY` | `BLOKLASTIR`, `BLOKLAŞTIR` | Seçili nesneler örnektir (seçim yoksa önce seçim istenir). Örnek kütüphanedeki bir blokla aynıysa (çizimdeki blok tanımları + 36 yerleşik sembol) o blok kullanılır; değilse **baz noktası** (Enter: sınır kutusu ortası) ve **yeni blok adı** sorulur. Ardından çizim aranır ve sonuç "Bloklaştır" sekmesinde açılır. |
| `BLOCKIFYALL` | `BLOKLASTIRTUMU`, `BLOKLAŞTIRTÜMÜ` | Kütüphane modu: tüm kütüphane şablonları birlikte aranır; çakışmada çok nesneli şablon kazanır (ör. "Çift priz" ⊃ "Topraklı priz"). Önceden seçim varsa yalnız seçim içinde aranır. |
| `BLOCKIFYAPPLY` | `BLOKLASTIRUYGULA` | Önizlemedeki eşleşmeleri (ve işaretlenen şüphelileri) dönüştürür. |
| `BLOCKIFYCLOSE` | `BLOKLASTIRKAPAT` | Önizlemeyi kaldırır. |

Araçlar → Sayım ve veri menüsünde iki giriş vardır: *Bloklaştır (seçimi örnek al)* ve *Bloklaştır (kütüphanedeki tüm semboller)*.

### Bloklaştır sekmesi (sağ panel)
- **Ayarlar** (belgeye özgü; `.vcad` dosyasında saklanır, yalnız varsayılandan farklı olanlar):
  - *Tolerans %* (varsayılan %0,2): konum/yarıçap toleransı, şablonun RMS yarıçapı × ölçek ile çarpılır (alt sınır 1e-9 birim). Yazı açısı toleransı 0,02 rad.
  - *En küçük / en büyük ölçek*: boş = serbest ölçek.
  - *Aynalı kopyalar* (açık), *Yakın yazılar → öznitelik* (açık), *Yazı arama payı* (1: yazı, sembolün sınır yarıçapının 2 katı içinde olmalı).
  - *Örnek yazıları öznitelik* (kapalı): açıkken örnekteki yazılar sabit geometri değil, yeni blokta **ATTDEF** olur; böylece "S1", "S2"… gibi farklı etiketli kopyalar da aynı blok olarak bulunur ve etiketler değerleriyle aktarılır.
  - *İçinde fazla nesne → şüpheli* (açık), *Büyük sembolün parçası → şüpheli* (açık).
- **Eşleşmeler**: blok adına göre gruplu; her satır konum, açı, ölçek ve ayna bilgisini gösterir, tıklanınca yakınlaşır ve nesneleri seçer.
- **Şüpheli**: neden ve ayrıntıyla. Turuncu olanlar (dönüştürülebilir) kutucukla onaylanırsa *Uygula*'ya katılır; kırmızı olanlar (kısmi, çakışma) dönüştürülmez.
- **Önizleme** (çizim üstü kaplama): eşleşmeler yeşil dolgulu çerçeve, dönüştürülebilir şüpheliler turuncu kesikli (onaylanınca yeşil), kısmi eşleşmeler kırmızı noktalı çerçeve. Çerçeve, şablonun sınır kutusunun eşleşme dönüşümüyle taşınmış hâlidir (döndürülmüş/aynalanmış).
- Aramadan sonra tolerans, ölçek aralığı ya da ayna gibi bir arama ayarı değişirse sonuç uygulanmaz; önce *Yeniden ara* gerekir.
- **Uygula** (tek geri alma adımı): eşleşen nesneler ve öznitelik olan yazılar silinir, yerlerine INSERT eklenir. Yeni blok tanımı (örnekten) ya da çizimde henüz olmayan yerleşik sembol tanımı aynı geri alma adımında eklenir; geri alınca tanım da kalkar. Kilitli ya da görünmeyen katmanlardaki nesneler aranmaz/değiştirilmez.

## Model

### Öğeler ve şablon
Her desteklenen nesne öğelere ayrılır <!-- geliştirici -->(`count.js entityFeatures` + yazı açısı)<!-- /geliştirici -->: doğru parçası `{a, b}`, daire `{c, r}`, yay `{c, r, p, q}` (uçlar sırasız), yazı `{p, str, rot}`. Desteklenen türler ve eşleştirme sınıfları: LINE (L), LWPOLYLINE/POLYLINE2D (P; yaylı kenarlar dahil), CIRCLE (C), ARC (A), SOLID/TRACE (S; kenarlar), TEXT (T), MTEXT (M). Örnekteki diğer türler (tarama, iç blok…) şablona katılmaz ve uyarılır. Kütüphanede yalnız tümü desteklenen türlerden oluşan, anonim/dış referans/dinamik olmayan bloklar kullanılır.

Şablon çerçevesi blok koordinatıdır: yeni blokta `örnek − baz noktası`, kütüphane bloğunda `blok nesneleri − basePoint`. Eşleşme dönüşümü `H: şablon → çizim` olduğundan ekleme noktası `H(0,0)`, açı `atan2(H₁, H₀)`, ölçek `s = √|det H|`, ayna `det H < 0` ⇒ `yScale = −s` (INSERT matrisi `T(ip)·R(θ)·diag(s, ±s)·T(−bp)` ile birebir).

### Dönüşümden bağımsız imza (`shapeSignature`)
Öteleme, dönme, eşit ölçek ve aynaya göre değişmez:
- sınıf sayıları (çizgi, çoklu çizgi, daire, yay, dolu alan, yazı),
- **kenar boyu histogramı**: kenar boyları / RMS yarıçap, sıralı,
- daire/yay yarıçapları / RMS yarıçap, sıralı,
- **açı dizisi**: ortak uçlu kenar çiftlerinin, uçtan dışa yönleri arasındaki işaretsiz açı ∈ [0, π], sıralı,
- **merkezden uzaklık momentleri**: anahtar noktaların ağırlık merkezine uzaklığı `dᵢ/R` için `μ₃ = ⟨d³⟩`, `μ₄ = ⟨d⁴⟩` (`μ₂ = 1` tanım gereği; `R` RMS yarıçap).

İmza; örneğin kütüphanede tanınmasında ön süzgeçtir (`identifyTemplate`: imzası aynı ve nesne sayısı eşit bloklar birebir eşlemeyle doğrulanır) ve aday kümelerin sınıf histogramı denetiminde kullanılır.

### Aday kümeler (uzamsal dizin)
`buildIndex` çizimdeki nesnelerin öğelerini, anahtar noktasına (kenar ortası, merkez, yazı noktası) göre bir ızgaraya (hücre ≈ 2 × medyan öğe boyu) ve kenar boyu / yay ve daire yarıçapına göre sıralı dizilere koyar.

**Çapalar** (varsayım kaynakları; kısmen silinmiş kopyalar da bulunabilsin diye farklı nesnelerden en çok 3 tane):
1. `seg`: en uzun kenarlar (farklı nesnelerden). Çizimde boyu `[ℓ·s_min, ℓ·s_max]` aralığındaki aynı sınıftan her kenar için 2 yön × (aynasız / aynalı) benzerlik dönüşümü kurulur.
2. `arc`: yay kirişi uçları (yarıçapa göre ikili arama).
3. `cpair`: daire merkezi + ikinci ayırt edici nokta (başka daire merkezi, yazı noktası, kenar ortası); ölçek yarıçap oranından, açı ikinci noktadan.
4. `tpair`: iki farklı yazı (ör. motor "M" + "3~").
5. `c0`: dönmeden bağımsız daire (tek ya da eş merkezli daireler); açı varsa merkezdeki yazının açısından.

**Ön süzgeçler** (varsayım kurulmadan, dönüşümden bağımsız; yalnız *gerekli* koşullar — gerçek kopya her zaman geçer):
- *Birleşim*: şablonda çapa kenarının (ya da yay kirişinin) uçlarında birleşen öğeler için işaretsiz birleşim açısı ve boy oranı (`ℓ_ortak / ℓ_çapa`) saklanır. Çizimde aday kenarın uçlarında (uç ızgarası, tolerans `t`) aynı sınıf/türden, boyu `oran·ℓ ± 4t`, açısı `±3(t/ℓ + t/ℓ_ortak)` içinde bir ortak bulunmalıdır.
- *Tanık*: çapaya en yakın iki başka nesnenin birer öğesi çapa çerçevesinde `(u, v)` ile tutulur (orijin P₁, x ekseni P₁→P₂, birim |P₁P₂|); çizimde öngörülen noktada (aynada `v → −v`) aynı türden, aynı boy/yarıçap/yazıda bir öğe aranır.
- Örnek kipinde kısmi eşleşmeler kaybolmasın diye, karşılanmayan ortak/tanık nesne sayısı kısmi eşleşmede izin verilen eksik nesne sayısını (`n − max(2, ⌈n·0,5⌉)`) aşmadıkça varsayım üretilir. Kütüphane kipinde (çok şablon) süzgeç katıdır: çapanın komşuları eksikse o çapadan varsayım üretilmez (kısmi kopya başka bir çapadan bulunabilir).
- Etki: 200 sembol + 20 000 ilgisiz çizgi ile kütüphane kipi ≈ 1 M → ≈ 2 bin varsayıma, ~35 s → ~3 s'ye iner; arama kesilmez.

Her varsayımda: (a) çapa nesnesinin kendisi tutmalı (ucuz ret), (b) şablonun sınır dairesi (`H(c)` merkezli, `rmax·s` yarıçaplı) içinde ızgaradan alınan **aday kümenin sınıf sayıları şablonun sınıf histogramını karşılamalı** (karşılamıyorsa yalnız kısmi eşleşme aranır), (c) doğrulama.

### Doğrulama ve onay (Procrustes / Kabsch)
Şablonun her nesnesi `H` ile taşınır ve çizimde aynı sınıftan, öğe sayısı aynı, öğeleri tolerans içinde **birebir** tutan ve başka şablon nesnesine verilmemiş bir nesneye eşlenir (bir çizim nesnesi iki şablon nesnesini karşılayamaz; böylece "Ana pano"nun dolu alanı "Tali pano"nun çerçevesiyle eşleşemez). Eşleşen öğelerden nokta çiftleri `(xᵢ, yᵢ)` toplanır ve 2B en küçük kareler benzerlik dönüşümü (Umeyama/Kabsch; karmaşık sayı biçimi) hesaplanır:

- merkezleme: `x̃ᵢ = xᵢ − x̄`, `ỹᵢ = yᵢ − ȳ`,
- yansımasız: `y ≈ z·x + w`, `z = Σ conj(x̃ᵢ)·ỹᵢ / Σ|x̃ᵢ|²`; yansımalı: `x` yerine `conj(x)`,
- `s = |z|`, `θ = arg z`, `w = ȳ − z·x̄`; artık `RMS = √(Σ|H(xᵢ) − yᵢ|² / n)`.

Artık ≤ tolerans ise eşleşme onaylanır ve ekleme parametreleri bu dönüşümden okunur (gürültülü/yuvarlanmış koordinatlarda tek çapadan kurulan dönüşümden daha doğrudur). Simetrik şekillerde aynı nesne kümesi birden çok dönüşümle tutar; aynasız ve açısı 0'a en yakın olan seçilir. Yazı açısı eşleşmeye katılır (aynada okunur yazı için 180° çevrilmiş açı da kabul edilir), bu yüzden "kWh" yazılı sayaç gibi simetrik çerçeveli sembollerin açısı yazıdan doğru çıkar.

### Sınıflandırma (eşleşme / şüpheli)
- **Üst üste binmiş kopyalar**: iki kez parçalanmış/kopyalanmış birebir aynı kopyalar için, tam eşleşme bulunduğunda aynı dönüşümle, bulunan nesneler dışarıda bırakılarak yeniden doğrulama yapılır; her kopya ayrı eşleşme olur.
- **Tek nesneli sembol** (kütüphane kipi): tek nesneden oluşan şablon (ör. "Buat" = tek daire) çizimdeki her benzer nesneyle (kolon, delik, oda dairesi…) eşleşir ve geometriden ayırt edilemez. Bu eşleşmeler kendiliğinden dönüştürülmez; *Tek nesneli sembol* şüphelisi (turuncu, onaylanabilir) olur. Sekmedeki "Tek nesnelilerin tümünü onayla" düğmesi, önizlemede denetledikten sonra hepsini işaretler. Örnek kipinde (kullanıcının seçtiği tek nesneli örnek) davranış değişmedi; arayüz uyarır.
- **Kütüphane kipinde çakışma**: tam eşleşmeler nesne sayısına göre büyükten küçüğe sıralanır; nesnelerinin tümü daha büyük bir eşleşmeye ait olan eşleşme atılır (alt küme), bir kısmı ait olan *Çakışma* şüphelisidir.
- **Daha büyük sembolün parçası** (örnek kipi): örnek şablonu, kendisinden çok nesneli kütüphane bloklarının içinde aranır (gömülme ölçek oranları); her eşleşmenin çevresinde (yarıçap `2·rmax(C)·s_C`) yerel dizinle o büyük sembol aranır ve eşleşmeyi kapsayan tam bir kopya bulunursa eşleşme şüphelidir (ör. "Adi anahtar" örneği "Vavien" kopyalarında, "Buat" dairesi "Spot" kopyalarında). Simetrik şablonlarda gömülme dönüşümü tek olmadığından dönüşüm bileşimi yerine yerel arama yapılır.
- **İçinde fazla nesne**: şablonun sınır kutusu (şablon çerçevesinde, tolerans payıyla) içinde kalan, eşleşmeye ve başka bir kesin eşleşmeye ait olmayan nesne varsa. *Yakın yazılar → öznitelik* açıkken tek satır yazı (TEXT; ör. sembol içine yazılmış devre etiketi "L1") fazla sayılmaz, ATTRIB olur; öznitelik kapalıyken TEXT, her durumda MTEXT fazla nesnedir. ("Topraklı priz" örneği içinde "2" yazısı olan çift priz kopyası, kütüphanede çift priz varsa *Daha büyük sembolün parçası* olarak yakalanır.)
- **Kısmi eşleşme**: nesnelerin en az `max(2, ⌈n·0,5⌉)`'i tutan ama tamamı tutmayan varsayım (en az 3 nesneli şablonlarda). Tam eşleşmelerle ortak nesnesi olanlar atılır; aynı nesnelerde en yüksek oranlı şablon kalır. **Dönüştürülmez.**

### Yazı → öznitelik
Dönüştürülecek eşleşmelerin dışında kalan her TEXT, sınır yarıçapı × (1 + pay) içindeki **en yakın** eşleşmeye atanır (bir yazı yalnız bir eşleşmeye). Örnek yazıları öznitelik tanımıysa, tanımın taşınmış konumuna en yakın yazı o etiketi alır; kalanlar `ETIKET`, `ETIKET2`, … etiketleriyle mesafe sırasıyla eklenir. ATTRIB dünya koordinatındadır (konum, yükseklik, açı, hizalama, stil yazıdan aynen); yazı nesnesi aynı geri alma adımında silinir. Yetim ATTRIB kalmasın diye (DXF / ATTSYNC uyumu) blok tanımında karşılığı olmayan her etiket için **ATTDEF** eklenir: konum ve yükseklik, o etiketi alan ilk yazının eşleşme dönüşümünün tersiyle blok çerçevesine taşınmış hâlidir (varsayılan değer boş, `planConversion(...).attdefs` + `withAttdefs`). Mevcut bir tanım değişirse eski tanım aynı geri alma adımında geri gelir; ATTDEF patlatmada ve çizimde görünmez.

INSERT değerleri 12 anlamlı basamağa yuvarlanır; koordinat büyüklüğünün / sembol boyunun 1e-12'si altındaki yuvarlama gürültüsü (ör. −2,2e-17) 0 yazılır, 2π'ye çok yakın açı 0 olur.

### Nerede saklanır

Sonuç sıradan blok ve blok eklemesidir: `.vcad`, DXF ve DWG'ye olduğu gibi yazılır.

<!-- geliştirici -->
Sonuç sıradan blok tanımları ve INSERT'lerdir: `.vcad` ve DXF 2004 yazıcıları (BLOCK/ATTDEF/INSERT/ATTRIB) değişmeden kullanılır. Ayarlar `registerNativeHook('blockify')` ile `.vcad` belge verisinde saklanır.
<!-- /geliştirici -->

## Doğrulama (testler)
- 36 yerleşik sembolün rastgele döndürülmüş, 40–600 ölçekli, %50 aynalanmış 200 parçalanmış kopyası (sentetik fikstür, sabit tohumlu): kütüphane kipinde **%100 bulunur (tek nesneli "Buat" kopyaları onaylanabilir *tek* şüphelisi olarak), 0 yanlış eşleşme, başka şüpheli yok**; her eşleşmenin INSERT'i patlatılınca özgün öğeler (yazı açıları dahil) 1e-6 göreli toleransla geri gelir.
- Tek nesneli "Buat" kopyaları kütüphane kipinde *tek* şüphelisidir (onaylanınca INSERT'leri özgün geometriyi verir); yalnız düz dairelerden oluşan çizimde 0 eşleşme.
- Aynı fikstürde koordinatlar 0,001'e yuvarlanıp 300 ilgisiz çizgi/daire eklendiğinde de tüm çok nesneli kopyalar bulunur, 0 yanlış.
- Ölçek: 200 kopya + 12 000 rastgele ya da birbirine bağlı (duvar benzeri) çizgi: kesilmez, 200/200, sahte şüpheli yok, < 100 bin varsayım (`tests/blockify-fix.test.js`).
- Üst üste binmiş iki kopya iki eşleşme; sembol içindeki etiket yazısı ATTRIB; ATTDEF ekleme ve yuvarlama gürültüsü.
- Örnek kipi: her sembolün ilk kopyası örnek alınınca kütüphanede doğru sembol olarak tanınır, yalnız kendi kopyaları eşleşir; büyük sembollerin içindeki parçalar yalnız şüpheli listesine düşer.
- Kısmen silinmiş kopyalar (≥ 3 nesneli her sembolde bir nesnesi silinmiş 2 kopya): hiçbir kipte kendi sembolü olarak dönüştürülmez; örnek kipinde *Kısmi eşleşme* şüphelisidir.
- Procrustes: bilinen benzerlik dönüşümü (yansımalı/yansımasız) 1e-9 ile geri bulunur; gürültüde en küçük kareler.
- Yeni blok + yazı → öznitelik + tek geri alma; örnek yazıları ATTDEF; içinde fazla nesne; ölçek aralığı; ayna kapalı.

## Varsayımlar ve sınırlar
- Yalnız **benzerlik dönüşümü** (eşit ölçek, dönme, öteleme, ayna). Eşit olmayan ölçekli (`xScale ≠ yScale`) parçalanmış kopyalar bulunmaz (patlatma bunları zaten çoklu çizgiye/parçalara çevirir).
- Eşleşme nesne düzeyinde ve sınıf korumalıdır: örnekte çoklu çizgi olan dikdörtgen, çizimde dört ayrı LINE ise eşleşmez (tekrar parçalanmış kopyalar için örneği de aynı biçimde seçin).
- Tek nesneli örnek (ör. yalnız bir daire) serbest ölçekte aynı türdeki her nesneyle eşleşir; örnek kipinde arayüz uyarır, büyük sembollerin parçaları şüpheliye ayrılır, kalan yanlış adaylar önizlemede ayıklanmalıdır (ölçek aralığı verin). Kütüphane kipinde tek nesneli semboller hiçbir zaman kendiliğinden dönüştürülmez.
- Bir sembolden parça silinince kalan geometri başka bir kütüphane sembolünün tam kopyasıysa (ör. "2" yazısı silinmiş çift priz = topraklı priz) kütüphane kipinde o sembol olarak bulunur; bu geometrik olarak ayırt edilemez.
- "İçinde fazla nesne" denetimi sınır kutusuna bakar; sembolün içinden geçen bir hat da eşleşmeyi şüpheliye düşürebilir (onaylanarak dönüştürülebilir).
- Dinamik (görünürlük durumlu) bloklar ve iç içe blok içeren tanımlar kütüphane şablonu olarak kullanılmaz.
- Büyük çizimlerde varsayım bütçesi (3 milyon) aşılırsa arama yarıda kesilir ve "süre sınırı" uyarısı verilir; kapsamı seçimle daraltın. Kütüphane kipinde şablonlar büyükten küçüğe aranır ve bütçe kalan şablonlar arasında eşit paylaştırılır: bir şablon bütçeyi tüketse de sonrakiler aranır.
- Ön süzgeçli kütüphane kipi birkaç on bin nesnede saniyeler sürer; arama hâlâ arayüz iş parçacığında, eşzamanlı çalışır (çok büyük çizimlerde kapsamı seçimle daraltın).
- Çapasının uçtaki komşusu ve iki tanığı yanında olmayan çapa, ön süzgeç gereği o kopya için varsayım üretmez; bu yüzden kütüphane kipinde kısmi kopyalar yalnız sağlam bir çapadan bulunabildiğinde *Kısmi eşleşme* olarak listelenir.
- Yerleşik semboller VoltCAD'in kendi genel gösterimleridir; hiçbir üretici kütüphanesi kullanılmaz ya da dağıtılmaz.
