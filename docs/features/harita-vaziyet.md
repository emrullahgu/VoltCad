# Harita, parsel ve vaziyet planı

| Komut | Öteki adları | Menü | Ne yapar |
| --- | --- | --- | --- |
| PARSELOKU | PARSELAL, PARCELIN | Çiz > Harita > Parsel oku | Dosyadan ya da nokta listesinden parsel sınırını çizer |
| VAZIYET | VAZİYET, SITEPLAN | Çiz > Harita > Vaziyet planı | Köşe tablosu, yaklaşma sınırı, bina uzaklıkları, TAKS ve antetli pafta |

Komutları Model sekmesinde kullanın. Çizim birimi mm, cm veya m olmalı. Bu sürümde harita karoları ve ağ erişimi yoktur. KML bağlantıları izlenmez.

## PARSELOKU (PARSELAL, PARCELIN)

GeoJSON, KML, KMZ veya SHP seçin. SHP ile aynı adlı DBF, PRJ ve CPG dosyalarını aynı seçimde işaretleyin. DBF öznitelikleri, PRJ koordinat sistemini, CPG yazı kodlamasını bildirir. Seçimde kalan SHX, SBN, SBX, QPJ ve SHP.XML dosyaları okunmaz.

GeoJSON dosyasında aynı nesnede bir ad iki kez yazılmışsa yalnız son değer okunur ve pencere bunu yazar. Ada, parsel, il, ilçe, mahalle, geometri ya da koordinat sistemi iki farklı değerle yazılmışsa parsel çizime işlenmez; önce dosyayı düzeltin.

Tek bir sınırı yapıştırmak için her satıra **Y (sağa) X (yukarı)** yazın. Değerleri boşluk veya noktalı virgülle ayırın. Ondalık ayıracı virgül veya nokta olabilir. Binlik ayraçlı sayı (482.000,92) alınmaz. "1.100" gibi bin yüz mü, bir virgül bir mi olduğu belli olmayan sayıda ARAZIOKU ve COORDIN ile aynı kural geçerlidir: karar öteki satırlardan verilir, verilemezse pencere satırı ve nedeni yazar. Son köşe ilkine bağlanır. Ada ve parsel numarasını yazabilirsiniz.

### Nokta listesinden parsel (NCN, TXT, CSV, XYZ)

Nokta dosyasını seçin ya da listeyi yapıştırın: nokta numarası, Y (sağa), X (yukarı), kot ve varsa kod. Sütunlar boşluk, sekme, virgül veya noktalı virgülle ayrılabilir; ondalık ayıracı virgül veya nokta olabilir. Dosya ARAZIOKU ile aynı biçimde okunur; binlik ayraçlı ve belirsiz sayılar için yukarıdaki kural geçerlidir. Sütunların anlamı dosyada yazmaz: tahmini örnek satırlardan inceleyin, gerekirse değiştirin ve **Sütunları denetledim** kutusunu işaretleyin. Okunamayan satırlar listelenir. Numara sütunu yoksa noktalar satır sırasıyla 1, 2, 3 … diye numaralanır.

Köşe sırasını siz yazarsınız: `101-102-103-104` ya da `101-118`. İki numara arasındaki tire aralık demektir; ters aralık (`118-101`) da yazılabilir. Parçaları virgülle birleştirebilirsiniz: `101-105, 110, 112-114`. Listede olmayan, iki kez yazılan ya da aynı numarayla iki ayrı yerde bulunan nokta bildirilir ve parsel kurulmaz.

Program sırayı yalnız iki durumda önerir: bütün noktaları köşe kodlu (K, KÖŞE, PARSEL gibi) liste ilk noktayı sonda yineleyerek kapanıyorsa ya da parsel köşesi kodlu (PARSEL, SINIR, MÜLKİYET, KADASTRO gibi) noktaların numaraları art arda gidiyorsa. İkisinde de köşe sayısı en çok 5 olmalı ve parselin içe dönük köşesi bulunmamalıdır; çünkü öteki şekillerde aynı noktalardan birden çok sınır geçebilir. Kodsuz ya da köşe olabilecek başka bir nokta varsa da öneri verilmez. Öneri kendiliğinden kullanılmaz. **Öneriyi kullan** düğmesine basın ve sırayı plandan denetleyin.

Önizlemede il, ilçe, mahalle, ada, parsel, alan ve okuma iletilerini inceleyin. Sistem belirsizse kaynak sistemi ve eksen sırasını seçin. Adaylar koordinatlardan yapılan tahminlerdir. Yerel düzlem seçeneği metre cinsinden yerel koordinatlar içindir.

Sınırı kendini ya da başka bir sınırı kesen, deliği dış sınırın dışına taşan parselde alan hesaplanmaz. Üçten fazla bileşenli GeoJSON koordinatı reddedilir.

Coğrafi koordinatlarda hedef TM dilimini seçin. Düzlem seçilene kadar alan elipsoit üzerinde gösterilir. ED50 ile ITRF96 arasında dönüşüm için üç öteleme veya yedi parametre girin. Dönüklüklerde işaret kuralını seçin. İki TM sistemi arasında en az iki ortak nokta da kullanabilirsiniz; coğrafi ED50 koordinatlarında yalnız parametre kullanılır. Her satırda kaynak Y X ve hedef Y X değerlerini metre olarak yazın. İki noktayla doğruluk kontrol edilemez. Girdi yoksa pencere “dönüşüm parametresi yok” der.

Çizimdeki sıfır noktasını metre olarak kontrol edin. Sonraki okumalar, çizimde duran ilk parselin sistemini ve sıfırını kullanır. Yanlış sistem seçtiyseniz geri alın ya da parselleri silin; sonra yeniden okuyun. Yeni parseller çizimdekilerden 5 km'den uzaksa, aynı parsel zaten varsa ya da çizimdeki parsel taşınmışsa pencere bunu yazar. Başka bilgisayardan gelen DXF ya da DWG gibi yerleşim kaydı olmayan çizimde de uyarır: ilk okumadaki sistemi seçin ve sıfır noktasını kendiniz yazın. Çizime işle, dış sınırları ve delikleri ayrı katmanlarda kapalı çoklu çizgiler olarak yerleştirir. Yükseklikler kayıtta tutulur. Çizim iki boyutludur. SHP ölçü değerleri (M) aktarılmaz. Arka arkaya yinelenen köşeler bildirilir ve bir kez çizilir. Eksik okuma veya hatalı sınır yerleşimi durdurur.

## VAZIYET (VAZİYET, SITEPLAN)

Parseli ve mesafesini ölçmek istediğiniz nesneleri seçin. Pencerede kayıtlı parsellerden birini de seçebilirsiniz. Elle çizilmiş, yaylı ya da düz kenarlı tek bir kapalı çoklu çizgi kullanılabilir. Yerleşim kaydı yoksa çizimin sıfırı ve birimi esas alınır ve pencere bunu söyler. Elle çizilen parselde delik aranmaz. Yerleşim kaydı yalnız .vcad dosyasında saklanır: DXF olarak kaydedilip açılan parselin sınırı ve delikleri tanınır, koordinatları çizim koordinatıdır. Okunan parselin sınırı sonradan taşınır ya da düzenlenirse pencere koordinatların değiştiğini bildirir. Coğrafi kuzey için TM sistemi gerekir.

Ölçek paydasını binlik ayırıcı kullanmadan girin. Ağ aralığı boşsa ölçeğe göre seçilir; küçük parselde her yönde en az iki çizgi görünsün diye küçültülür (kâğıtta en az 20 mm). Grid veya coğrafi kuzeyi seçin. Tapu alanını m² olarak yazın. Fark, hesaplanan düzlem alanından tapu alanı çıkarılarak bulunur. Kabul sınırı girilmediğinde uygunluk kararı verilmez.

Köşe tablosunda her kenarın yaklaşma mesafesini metre olarak girin. Sıfır açık bir girdidir. Ağ aralığı, tapu alanı, TAKS ve mesafe alanlarında “1.250” gibi belirsiz yazılış kabul edilmez; pencere ne yazacağınızı söyler. En çok 600 kenarda hesaplanır. Bir değer bile boşsa “kontrol edilemedi” gösterilir ve yaklaşma sınırı çizilmez. Yönetmelik mesafesi kendiliğinden doldurulmaz.

Nokta, çizgi ve düz kenarlı çoklu çizgilerin parsel sınırına en yakın uzaklığı ölçülür. Bina olarak işaretlenmemiş daire, yaylı çizgi ve bloklar için “kontrol edilemedi” gösterilir. Uzaklıklar düzlem üzerindedir. Planı yenilerken önceki planda ölçülen nesneler de ölçülür; istemiyorsanız işaretini kaldırın.

Önizleme sonrasında Çizime işle ile ağı, kuzey okunu, ölçek çubuğunu, kenar yazılarını, köşe tablosunu ve sonuçları yerleştirin. Parsel, ölçülen bina ya da nesne veya çıktının kendisi değişince plan güncelliğini yitirir; VAZIYET penceresi, MESAJLAR ve çizdirme öncesi uyarı bunu yazar. Mesafeleri pencerede değiştirip çizime işlemezseniz pencere “Çizimdeki plan bu girdilerle yapılmadı” der. Yeni kenarları ve mesafeleri kontrol edin. Yeniden yerleştirme yalnız bu parselin önceki çıktısını değiştirir. Çıktının kopyaları ve parçalanmış (EXPLODE) parçaları silinmez; sayıları pencerede yazar. Her iki komutta da yerleşimi tek adımda geri alabilirsiniz.

### Binanın kenarlara uzaklığı

Binanın kapalı çevresini (bir ya da birkaç tane) parselle birlikte seçin. Kapalı çoklu çizgiler bina olarak işaretli gelir. Daireyi siz işaretleyin: direk ve ağaç da daireyle çizilir. Ölçülen, seçtiğiniz çevredir; balkon, saçak ve bodrum çıkması gibi bölümler çevrede yoksa hesaba girmez.

Her kenar için en kısa uzaklık, girdiğiniz yaklaşma mesafesi ve fark yazılır. Uzaklık yaylı binada ve yaylı sınırda yayın kendisinden ölçülür. Sonuç:

- **uygun**: bütün kenarların mesafesi girilmiş, bina bütünüyle parselin içinde ve hiçbir kenarda eksik yok.
- **uygun değil**: bina bir kenara gerekenden yakın, sınırı aşıyor ya da parselin dışında. Kenar ve eksik metre yazılır.
- **kontrol edilemedi**: mesafesi girilmeyen kenar var, çevre kapalı değil ya da kendini kesiyor, ya da en kısa çizgi komşu parselden geçiyor. Nedeni yazılır. Bilinen bir eksik varsa boş kenara rağmen “uygun değil” yazılır.

Yetmeyen uzaklık aşağı, eksik miktar yukarı yuvarlanır. Çizime işleyince her kenarın en kısa uzaklığı ölçü olarak çizilir; sınıra değen kenarda ölçü çizilmez.

### TAKS

TAKS = bina taban alanı / parsel alanı. Üst üste binen binaların ortak yeri bir kez sayılır. Tapu alanı girilmişse oran onunla da yazılır. Program sınır değer önermez. Karar istiyorsanız imar durumundaki değeri **İzin verilen TAKS** alanına yazın (ör. 0,40). Hesaplanan alan ile tapu alanı farklı sonuç veriyorsa ya da bina parselin içinde değilse karar “kontrol edilemedi” olur. Emsal (KAKS) hesaplanmaz.

### Yaylı parsel

Sınırı yay içeren kapalı çoklu çizgide alan, yay boyu ve uzaklıklar yaydan hesaplanır. Kenar yazısında yay boyu ile yarıçap (R) bulunur; köşe tablosundaki uzunluk da yay boyudur. Yaklaşma sınırı yaylı çizilir ve köşeleri yuvarlaktır. Yalnız düz kenarlı parselde köşeler sivri kalır. En çok 2000 köşe kullanılabilir. Spline ve elips sınırları önce yaylı çoklu çizgiye çevirin.

### Antetli pafta

Planı çizime işleyin, VAZIYET penceresini yeniden açın ve **Çizimdeki planla pafta oluştur** düğmesine basın. Program, planın ölçeğinde (ör. 1:200, 1:500, 1:1000) sığan en küçük yatay kâğıdı seçer. Paftada çerçeve, antet ve iki kilitli pencere bulunur: biri planı, öteki kuzey okunu, ölçek çubuğunu, köşe koordinatlarını ve sonuçları gösterir. Planın çevresinde en çok 25 mm boşluk kalır; 30 × 20 m’lik bir parselin 1:200 paftası A3 olur. Kâğıt büyük çıkarsa ölçek paydasını büyütün.

Plandaki köşe numarası, kenar boyu, ağ ve uzaklık yazıları üst üste konmaz: yer yoksa yazı yana, uzaklık yazısı kendi ölçü çizgisi boyunca kayar. Yine de yer bulunamayan yazı plana konmaz; kaç yazının konmadığı sonuçların sonunda söylenir, değerler tabloda ve sonuçlarda durur.

Antet proje bilgilerinden doldurulur. Yer boşsa dosyadan okunan il, ilçe, mahalle ve ada/parsel yazılır. Bilinmeyen alanlar boş kalır; elle doldurun. Planı başka ölçekle ya da başka yere yeniden işlerseniz MESAJLAR paftanın uyuşmadığını yazar: paftayı silip yeniden oluşturun. Pafta tek adımda geri alınır.

### Örnek

Parsel uydurmadır. Aşağıdaki listeyi PARSELOKU penceresine yapıştırın:

```
101 500100.00 4400200.00 812.40
102 500130.00 4400200.00 812.60
103 500130.00 4400220.00 812.90
104 500100.00 4400220.00 812.70
```

1. Sütunları (nokta no, Y, X, kot) denetleyip kutuyu işaretleyin. Köşe sırasına `101-104`, ada 12, parsel 5 yazın. Kaynak sistem olarak TUREF/TM33 seçin. Alan 30 × 20 = 600 m² olmalı. Çizime işleyin.
2. Parselin sol alt köşesinden 5 m sağda ve 5 m yukarıda başlayan 12 × 10 m bir dikdörtgen çizin.
3. Parseli ve dikdörtgeni seçip VAZIYET yazın. Ölçek 200, ağ aralığı 5, tapu alanı 598,50, izin verilen TAKS 0,40. Yaklaşma: 1-2 kenarı 5, ötekiler 3.
4. Önizleme:

| Sonuç | Elle hesap |
| --- | --- |
| Alan farkı +1,50 m² | 600 − 598,50 |
| Yapı yaklaşma alanı 288,00 m² | (30 − 3 − 3) × (20 − 5 − 3) |
| Kenar 1-2: 5 m, fark 0 m | alt kenar |
| Kenar 2-3: 13 m, fark 10 m | 30 − 5 − 12 |
| Kenar 3-4: 5 m, fark 2 m | 20 − 5 − 10 |
| Kenar 4-1: 5 m, fark 2 m | sol kenar |
| Bina: uygun | hiçbir kenarda eksik yok |
| TAKS 0,2 ve tapu alanıyla 0,201 | 120 / 600 ve 120 / 598,50 |

1-2 kenarına 6 yazarsanız sonuç “uygun değil — 1-2 kenarında 1 m eksik” olur. Çizime işleyin, pencereyi yeniden açıp paftayı oluşturun.
