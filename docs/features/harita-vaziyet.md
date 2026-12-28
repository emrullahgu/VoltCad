# Harita, parsel ve vaziyet planı

Çiz > Harita menüsündeki komutları Model sekmesinde kullanın. Çizim birimi mm, cm veya m olmalı. Bu sürümde harita karoları ve ağ erişimi yoktur. KML bağlantıları izlenmez.

## PARSELOKU (PARSELAL, PARCELIN)

GeoJSON, KML, KMZ veya SHP seçin. SHP ile aynı adlı DBF, PRJ ve CPG dosyalarını aynı seçimde işaretleyin. DBF öznitelikleri, PRJ koordinat sistemini, CPG yazı kodlamasını bildirir.

Tek bir sınırı yapıştırmak için her satıra **Y (sağa) X (yukarı)** yazın. Değerleri boşluk veya noktalı virgülle ayırın. Ondalık ayıracı virgül veya nokta olabilir. Son köşe ilkine bağlanır. Ada ve parsel numarasını yazabilirsiniz.

Önizlemede il, ilçe, mahalle, ada, parsel, alan ve okuma iletilerini inceleyin. Sistem belirsizse kaynak sistemi ve eksen sırasını seçin. Adaylar koordinatlardan yapılan tahminlerdir. Yerel düzlem seçeneği metre cinsinden yerel koordinatlar içindir.

Coğrafi koordinatlarda hedef TM dilimini seçin. Düzlem seçilene kadar alan elipsoit üzerinde gösterilir. ED50 ile ITRF96 arasında dönüşüm için üç öteleme veya yedi parametre girin. Dönüklüklerde işaret kuralını seçin. İki TM sistemi arasında en az iki ortak nokta da kullanabilirsiniz. Her satırda kaynak Y X ve hedef Y X değerlerini metre olarak yazın. İki noktayla doğruluk denetlenemez. Girdi yoksa pencere “dönüşüm parametresi yok” der.

Çizimdeki sıfır noktasını metre olarak kontrol edin. Sonraki okumalar ilk yerleşimin sistemini ve sıfırını kullanır. Çizime işle, dış sınırları ve delikleri ayrı katmanlarda kapalı çoklu çizgiler olarak yerleştirir. Yükseklikler kayıtta tutulur. Çizim iki boyutludur. SHP ölçü değerleri (M) aktarılmaz. Eksik okuma veya hatalı sınır yerleşimi durdurur.

## VAZIYET (VAZİYET, SITEPLAN)

Parseli ve mesafesini ölçmek istediğiniz nesneleri seçin. Pencerede kayıtlı parsellerden birini de seçebilirsiniz. Elle çizilmiş tek bir kapalı, düz kenarlı çoklu çizgi kullanılabilir. Yerleşim kaydı yoksa çizimin sıfırı ve birimi esas alınır. Coğrafi kuzey için TM sistemi gerekir.

Ölçek paydasını girin. Ağ aralığı boşsa ölçeğe göre seçilir. Grid veya coğrafi kuzeyi seçin. Tapu alanını m² olarak yazın. Fark, hesaplanan düzlem alanından tapu alanı çıkarılarak bulunur. Kabul sınırı girilmediğinde uygunluk kararı verilmez.

Köşe tablosunda her kenarın yaklaşma mesafesini metre olarak girin. Sıfır açık bir girdidir. Bir değer bile boşsa “kontrol edilemedi” gösterilir ve yaklaşma sınırı çizilmez. Yönetmelik mesafesi kendiliğinden doldurulmaz.

Nokta, çizgi ve düz kenarlı çoklu çizgilerin parsel sınırına en yakın uzaklığı ölçülür. Eğriler ve bloklar için “kontrol edilemedi” gösterilir. Uzaklıklar düzlem üzerindedir.

Önizleme sonrasında Çizime işle ile ağı, kuzey okunu, ölçek çubuğunu, kenar yazılarını, köşe tablosunu ve sonuçları yerleştirin. Sınır değişince plan güncelliğini yitirir. Yeni kenarları ve mesafeleri kontrol edin. Yeniden yerleştirme yalnız bu parselin önceki çıktısını değiştirir. Her iki komutta da yerleşimi tek adımda geri alabilirsiniz.
