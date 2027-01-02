# Harita, parsel ve vaziyet planı

Çiz > Harita menüsündeki komutları Model sekmesinde kullanın. Çizim birimi mm, cm veya m olmalı. Bu sürümde harita karoları ve ağ erişimi yoktur. KML bağlantıları izlenmez.

## PARSELOKU (PARSELAL, PARCELIN)

GeoJSON, KML, KMZ veya SHP seçin. SHP ile aynı adlı DBF, PRJ ve CPG dosyalarını aynı seçimde işaretleyin. DBF öznitelikleri, PRJ koordinat sistemini, CPG yazı kodlamasını bildirir. Seçimde kalan SHX, SBN, SBX, QPJ ve SHP.XML dosyaları okunmaz.

GeoJSON dosyasında aynı nesnede bir ad iki kez yazılmışsa yalnız son değer okunur ve pencere bunu yazar. Ada, parsel, il, ilçe, mahalle, geometri ya da koordinat sistemi iki farklı değerle yazılmışsa parsel çizime işlenmez; önce dosyayı düzeltin.

Tek bir sınırı yapıştırmak için her satıra **Y (sağa) X (yukarı)** yazın. Değerleri boşluk veya noktalı virgülle ayırın. Nokta numarası ve yükseklik yazmayın. Ondalık ayıracı virgül veya nokta olabilir. Binlik ayraçlı sayı (482.000,92) alınmaz. "1.100" gibi bin yüz mü, bir virgül bir mi olduğu belli olmayan sayıda ARAZIOKU ve COORDIN ile aynı kural geçerlidir: karar öteki satırlardan verilir, verilemezse pencere satırı ve nedeni yazar. Son köşe ilkine bağlanır. Ada ve parsel numarasını yazabilirsiniz.

Önizlemede il, ilçe, mahalle, ada, parsel, alan ve okuma iletilerini inceleyin. Sistem belirsizse kaynak sistemi ve eksen sırasını seçin. Adaylar koordinatlardan yapılan tahminlerdir. Yerel düzlem seçeneği metre cinsinden yerel koordinatlar içindir.

Coğrafi koordinatlarda hedef TM dilimini seçin. Düzlem seçilene kadar alan elipsoit üzerinde gösterilir. ED50 ile ITRF96 arasında dönüşüm için üç öteleme veya yedi parametre girin. Dönüklüklerde işaret kuralını seçin. İki TM sistemi arasında en az iki ortak nokta da kullanabilirsiniz; coğrafi ED50 koordinatlarında yalnız parametre kullanılır. Her satırda kaynak Y X ve hedef Y X değerlerini metre olarak yazın. İki noktayla doğruluk kontrol edilemez. Girdi yoksa pencere “dönüşüm parametresi yok” der.

Çizimdeki sıfır noktasını metre olarak kontrol edin. Sonraki okumalar, çizimde duran ilk parselin sistemini ve sıfırını kullanır. Yanlış sistem seçtiyseniz geri alın ya da parselleri silin; sonra yeniden okuyun. Yeni parseller çizimdekilerden 5 km'den uzaksa, aynı parsel zaten varsa ya da çizimdeki parsel taşınmışsa pencere bunu yazar. Başka bilgisayardan gelen DXF ya da DWG gibi yerleşim kaydı olmayan çizimde de uyarır: ilk okumadaki sistemi seçin ve sıfır noktasını kendiniz yazın. Çizime işle, dış sınırları ve delikleri ayrı katmanlarda kapalı çoklu çizgiler olarak yerleştirir. Yükseklikler kayıtta tutulur. Çizim iki boyutludur. SHP ölçü değerleri (M) aktarılmaz. Arka arkaya yinelenen köşeler bildirilir ve bir kez çizilir. Eksik okuma veya hatalı sınır yerleşimi durdurur.

## VAZIYET (VAZİYET, SITEPLAN)

Parseli ve mesafesini ölçmek istediğiniz nesneleri seçin. Pencerede kayıtlı parsellerden birini de seçebilirsiniz. Elle çizilmiş tek bir kapalı, düz kenarlı çoklu çizgi kullanılabilir. Yerleşim kaydı yoksa çizimin sıfırı ve birimi esas alınır ve pencere bunu söyler. Elle çizilen parselde delik aranmaz. Yerleşim kaydı yalnız .vcad dosyasında saklanır: DXF olarak kaydedilip açılan parselin sınırı ve delikleri tanınır, koordinatları çizim koordinatıdır. Okunan parselin sınırı sonradan taşınır ya da düzenlenirse pencere koordinatların değiştiğini bildirir. Coğrafi kuzey için TM sistemi gerekir.

Ölçek paydasını binlik ayırıcı kullanmadan girin. Ağ aralığı boşsa ölçeğe göre seçilir. Grid veya coğrafi kuzeyi seçin. Tapu alanını m² olarak yazın. Fark, hesaplanan düzlem alanından tapu alanı çıkarılarak bulunur. Kabul sınırı girilmediğinde uygunluk kararı verilmez.

Köşe tablosunda her kenarın yaklaşma mesafesini metre olarak girin. Sıfır açık bir girdidir. En çok 600 kenarda hesaplanır. Bir değer bile boşsa “kontrol edilemedi” gösterilir ve yaklaşma sınırı çizilmez. Yönetmelik mesafesi kendiliğinden doldurulmaz.

Nokta, çizgi ve düz kenarlı çoklu çizgilerin parsel sınırına en yakın uzaklığı ölçülür. Eğriler ve bloklar için “kontrol edilemedi” gösterilir. Uzaklıklar düzlem üzerindedir. Planı yenilerken önceki planda ölçülen nesneler de ölçülür; istemiyorsanız işaretini kaldırın.

Önizleme sonrasında Çizime işle ile ağı, kuzey okunu, ölçek çubuğunu, kenar yazılarını, köşe tablosunu ve sonuçları yerleştirin. Sınır ya da ölçülen nesne değişince plan güncelliğini yitirir; MESAJLAR bunu yazar, yazdırmadan önce de uyarı çıkar. Yeni kenarları ve mesafeleri kontrol edin. Yeniden yerleştirme yalnız bu parselin önceki çıktısını değiştirir. Çıktının kopyaları ve parçalanmış (EXPLODE) parçaları silinmez; sayıları pencerede yazar. Her iki komutta da yerleşimi tek adımda geri alabilirsiniz.
