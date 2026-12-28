# Düzenleme seçenekleri: FILLET, CHAMFER, LENGTHEN, PEDIT, SPLINEDIT, JOIN, BREAK, BLEND, EXPLODE (Ü3.4)

Kod: `src/editgeom.js` (köşe, uzunluk, geçiş eğrisi), `src/joincurves.js` (birleştirme), `src/affine.js` (eşit olmayan ölçek) — üçü de saf geometri; komutlar `src/commands/` (`corner.js`, `modify.js`, `pedit.js`, `blend.js`, `explode.js`), kayıt `src/ext/editcmds.js`. Testler: `tests/u3-duzen-geometri.test.js`, `tests/u3-duzen-denetim.test.js`, `tests/u3-duzen-komut.test.js`. İstem sırası tablosu: [komut-esligi.md](komut-esligi.md). KIRP / UZAT: [trimmodes.md](trimmodes.md).

## Komutlar

| Komut | Ne yapar |
|---|---|
| `F` FILLET / YUVARLA | Çizgi, yay, daire, elips, spline ve polyline parçası arasında her çiftte teğet yay. İkinci nesnenin üzerinde sonuç önizlenir. **Shift** ile seçim: keskin köşe (yarıçap 0). |
| `CHA` CHAMFER / PAH | İki doğru parça arasında pah: iki mesafe ya da uzunluk ve açı. Shift: keskin köşe. |
| `LEN` LENGTHEN / UZAT2 | Uzunluğu değiştirir (menüde `Değiştir → Boy değiştir`; istemin başlığı UZUNLUK DEĞİŞTİR). Fark, Yüzde, Toplam, Dinamik. Çizgi, yay, elips yayı, açık polyline (uç parça yay olabilir) ve açık spline. Spline yalnız kısalır. |
| `PE` PEDIT | Çoklu'da Kapat ve Aç birlikte sunulur; Birleştir tolerans ve birleştirme türü sorar. Spline dönüştürülürken duyarlık sorulur. |
| `SPLINEDIT` / `SPLINEDUZENLE` | Spline'ı (ya da PEDIT Spline ile uydurulmuş polyline'ı) düzenler: Kapat/Aç, Birleştir, Uydurma verisi (ekle, sil, taşı, teğet, temizle), Köşe düzenle (denetim noktası ekle, sil, taşı, ağırlık, derece yükselt), Polyline'a dönüştür, Ters çevir. |
| `J` JOIN / BİRLEŞTİR | Çizgi, yay, polyline, elips yayı, spline, 3B polyline. |
| `BR` BREAK / KOPAR | İki nokta arası silinir; `@` aynı noktadan böler. |
| `BREAKATPOINT` / `NOKTADANKOPAR` | Nesne, sonra tek nokta: nesne o noktadan bölünür, parça silinmez. |
| `BLEND` / `GECISEGRISI` | İki açık eğrinin seçime yakın uçları arasına spline. Süreklilik: Teğet ya da Yumuşak. |
| `X` EXPLODE / PARÇALA | Blok, polyline, ölçü, çok satırlı yazı, tarama. |
| `BURST` / `YAZIYAPARCALA` | Blokları parçalar; görünür öznitelik değerleri yazı olarak kalır. |

## Köşe kuralları (FILLET, CHAMFER)

- Tıklanan taraf kalır. Birden çok teğet yay varsa seçim noktalarına en yakın olan alınır.
- Daire, tam elips ve kapalı spline kırpılmaz; yalnız yay eklenir.
- Polyline ile çizgi, yay ya da başka bir açık polyline arasında köşe yapılınca hepsi **tek polyline** olur. Polyline'ın yönü ve genişliği korunur.
- Aynı polyline'da komşu iki parça ya da arasında tek parça bulunan iki parça seçilebilir; aradaki yay ya da kısa kenar kalkar. Açık polyline'ın iki ucu seçilirse polyline kapanır.
- Kapalı polyline ile ayrı bir nesne arasında yalnız `kırpMa` (No trim) modunda yay eklenir.
- Polyline seçeneği tüm doğru–doğru köşeleri işler. FILLET'te eski köşe yayları yeni yarıçapla yenilenir; yarıçap 0 ise kaldırılır.
- Paralel iki doğruda yay, aradaki uzaklığın yarısı yarıçaplı yarım dairedir; yarıçap ayarına bakılmaz.
- Yeni yay ya da pah, iki nesne aynı katmandaysa onların ortak özelliklerini (renk, çizgi tipi ve ölçeği, çizgi kalınlığı, saydamlık, kalınlık), değilse geçerli özellikleri alır.

## PEDIT Çoklu → Birleştir

Tolerans (fuzz), birleşecek iki uç arasındaki en büyük boşluktur. En yakın uçlar önce birleşir.

| Birleştirme türü | Boşluk nasıl kapanır |
|---|---|
| Uzat (Extend) | İki parça kesişimlerine uzar ya da kırpılır. Kesişmiyorlarsa doğru parçanın ucu öteki uca taşınır. |
| Ekle (Add) | Araya doğru parça konur. |
| İkisi (Both) | Önce Uzat denenir, olmazsa Ekle. |

Sonuç ilk seçilen polyline'ın yerini alır ve onun özelliklerini taşır. Geri al (`U`) birleşen polyline'ları yeniden düzenleme kümesine sokar.

## JOIN sonuçları

- Sonuç kaynağın rengini, çizgi tipini ve ölçeğini, kalınlığını, saydamlığını ve yükseltisini taşır. Spline zincirinde uçların z'si de eşleşmelidir.
- Yay içeren spline sonucu ağırlıklıdır. Ağırlıklar DXF'e standart kodla ve VOLTCAD XDATA'sıyla yazılır (`src/splinedata.js`), çünkü DXF okuyucumuz standart kodu geri vermez. Başka programın yazdığı DXF'teki ağırlıklar bu yüzden okunamaz.
- Aynı elipsin yayları tek elips yayı olur; `cLose` (Kapat) yayı tam elipse tamamlar.
- İçinde spline ya da farklı elips yayı bulunan uç uca zincir tek SPLINE olur. Yay ve elipsler rasyonel spline'a çevrilir, şekil değişmez. Birleşim noktasında yalnız konum süreklidir.
- 3B polyline yalnız çizgi ve 3B polyline ile birleşir; z değerleri korunur ve uçların z'si de eşleşmelidir.
- Birlikte seçilenlerde sıra önemsizdir; her grup ayrı birleşir, hepsi tek geri alma adımıdır.

## EXPLODE kuralları

- Dış başvuru (XREF) parçalanmaz; önce Bağla ile bloğa çevrilir.
- Öznitelikler AutoCAD'deki gibi etiketlerine (ATTDEF) döner; değerler gerekliyse BURST kullanın.
- Eşit olmayan ölçekli blokta daire ve yay kesin elipse, spline spline'a dönüşür. İç içe blok eksenleri dik kalıyorsa blok olarak kalır, eğiliyorsa parçalanır.
- Çok büyük blok (sınırdan çok nesne oluşturacak olan) parçalanmaz, olduğu gibi kalır ve ileti nedeni söyler. Aynı ileti "parçalanabilir" kapalı, boş, tanımı eksik ve kilitli katmandaki nesneleri de sayar.
- Desenli tarama desen çizgilerine (nokta deseni noktalara) ayrılır ve kaynağın katmanını, rengini taşır. Dolu ve gradyan tarama sınır çizgisine döner. Sınırdan çok çizgi çıkacaksa parçalanmaz.
- Elips ve spline parçalanmaz (AutoCAD). Polyline'ın genişliği yitirilir; ileti bunu bildirir.

## Nesnenin kimliği ve kopyası

- KIRP ve KOPAR sonrası ilk parça çizim sırasındaki yerini ve türü değişmediyse tutamacını korur. Bütün parçalar kaynak nesnenin gruplarında kalır. Ölçülen uç başka parçada kaldıysa ölçü o parçaya bağlanır. UZAT ve BİRLEŞTİR de kaynak nesnenin grup üyeliğini korur (`src/replaced.js`, `src/dimassoc.js`).
- İlişkili ölçünün bağlantı toleransı çizim birimiyle belirlenir. Büyük koordinatlarda ölçü kopyası kendi çizgisinin kopyasını izler.
- Bir grubun bütün üyeleri birlikte kopyalanınca (KOPYALA, AYNALA, DİZİ, pano) kopyalar adsız bir grup (`*A1`…) olur. Üyelerin bir bölümü kopyalanırsa grup oluşmaz.
- Elips ve spline eğrilik yarıçapından fazla ötelenince geri dönen ilmekler atılır; kalan parça yoksa öteleme yapılmaz (`src/offsetcurve.js`).

## Bağıntılar

- Yuvarlatma merkezi, iki eğrinin ±R öteleme eğrilerinin kesişimidir. Doğru ve yaylar analitik; elips ve spline örneklenip Newton (2×2) ile çözülür.
- Uzunluk: elips ve spline'da ∫|C′(t)| dt, 5 noktalı Gauss–Legendre; hedef uzunluğun parametresi ikiye bölmeyle korunan Newton ile bulunur.
- Geçiş eğrisi kolu: h = 2d / (3(1 + cos θ)); d uçlar arası uzaklık, θ teğetin kirişle açısı. Yumuşak'ta C″(0) = 20(P₂ − 2P₁ + P₀) uçtaki eğriliğe eşitlenir (5. derece).
- Eşit olmayan ölçekte daire: c + P cos t + Q sin t; eksenler tan 2s = 2P·Q / (|P|² − |Q|²) dönüşümüyle dikleştirilir.

## Sınırlamalar

- SPLINEDIT'te Uydurma verisi → Kink ve toLerance yok. Uydurma noktalarının z'leri farklı olan spline'ın uydurma verisi düzenlenmez.
- SPLINEDIT Köşe düzenle: uydurma verisi ancak ilk başarılı düzenlemede, aynı geri alma adımında düşer. Kapalı spline'da nokta silinince eğri kapalı kalır (en az üç ayrı nokta).
- Daire kırpılınca yaya dönüşür ve yeni tanıtıcı alır. Kırpılan nesnenin geometrik kısıtları silinir. Sınırı kırpılan ya da koparılan taramanın ilişkisi kopar.
- Elips ya da spline içeren köşede çok sığ (neredeyse teğet) kesişimler bulunamayabilir.
- PEDIT duyarlığı VoltCAD'de "her spline aralığı duyarlık + 1 doğru parçası" demektir; AutoCAD'in köşe sayısıyla aynı olmayabilir. PLINECONVERTMODE (yaylarla dönüştürme) yok.
- XLINE ve RAY yuvarlatılır, pahlanır, ötelenir, koparılır, kırpılır; tür kuralları ve sınırlar: `docs/features/xline-ray.md`. BİRLEŞTİR (JOIN), UZUNLUK DEĞİŞTİR (LENGTHEN), eşit böl (DIVIDE) ve aralıkla böl (MEASURE) bunlara uygulanmaz (AutoCAD gibi).
- BLEND eğrisi ilişkili değildir: uçları sonradan taşınırsa eğri izlemez. Kol uzunluğu AutoCAD'inkiyle karşılaştırılmadı.
- 3B polyline'da FILLET, CHAMFER, LENGTHEN ve PEDIT yok. Taramada KIRP: [tarama-sinir.md](tarama-sinir.md).
- Eşit olmayan ölçekte yazının eğimi yaklaşıktır; ölçü ve tarama çizim ilkellerine (çizgi, dolgu, yazı) ayrılır.
