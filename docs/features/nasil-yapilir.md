# Nasıl yapılır?

Günlük işlerin kısa adımları. Programda: F1 → "Nasıl yapılır?". <!-- geliştirici -->Bu dosya `src/help/howto.js` listesinden üretilir (`node tools/build-help-index.mjs`); elle düzenlemeyin.<!-- /geliştirici -->

## Çizgi, dikdörtgen ve duvar çiz

1. LINE yazın ya da "Çizgi" düğmesine basın ve ilk noktayı tıklayın. İmleci gideceği yöne götürüp uzunluğu yazın, Enter'a basın.
2. Bitirmek için yeniden Enter'a basın. F8 çizgiyi yatay ve düşeyde tutar. Dikdörtgen için RECTANG yazıp iki köşe gösterin.

Komutlar: `LINE`, `RECTANG`

## Sembolleri devreye bağla

1. Sağ paneldeki Sembol sekmesinden priz, anahtar ve armatürleri yerleştirin.
2. Sembolleri seçip DEVRE yazın; pano, devre no ve sembol başına gücü girin.
3. Linye güzergâhı ve etiketi çizilir; güç ve uzunluk pano cetveline aktarılır.

Komutlar: `DEVRE`

## Bütün devreleri otomatik oluştur ve denetle

1. AUTODEVRE yazın, devre başına en fazla sembol ve güç sınırını girin; semboller devrelere dağıtılır.
2. TESISATDENETIM atanmamış sembolleri ve cetvelle uyuşmayan devreleri listeler.

Komutlar: `AUTODEVRE`, `TESISATDENETIM`

## Pano cetveli ve tek hat şeması

1. PANO yazın, panonun ve devrelerin verisini girin. Uygun olmayan değerler satırında gösterilir.
2. "Tek hat + cetveli çizime yerleştir" düğmesine basın ve çizimde yerini gösterin.

Komutlar: `PANO`

## Gerilim düşümü ve kablo kesiti

1. Kablo güzergâhını (çizgi ya da polyline) seçin ve GERILIMDUSUMU yazın.
2. "Seçimden al" uzunluğu doldurur; güzergâh payı hesapta bu uzunluğa eklenir. Gücü ve gerilimi girince düşüm ve uygun en küçük kesit görünür.

Komutlar: `GERILIMDUSUMU`

## Metraj ve hesap raporu

1. METRAJ kablo boylarını, şalt malzemesini ve sembol adetlerini listeler; CSV olarak kaydedilir ya da çizime konur.
2. RAPOR bütün panoların hesap raporunu PDF olarak yazar.

Komutlar: `METRAJ`, `RAPOR`

## Ölçekli PDF ya da yazıcı çıktısı

1. Ctrl+P ile yazdırma penceresini açın; kâğıdı, yazdırma alanını ve ölçeği seçin.
2. Önizlemeyi denetleyin, sonra yazdırın. PDF vektöreldir.

Komutlar: `PLOT`

## Pafta oluştur ve ölçek ver

1. YENIPAFTA yazın, kâğıdı seçin; antetli pafta oluşur.
2. Paftada MV yazıp iki köşe gösterin: görünüm penceresi açılır. Pencereye çift tıklayıp ölçeğini girin.

Komutlar: `YENIPAFTA`

## Bütün paftaları tek PDF yap

1. PUBLISH yazın; geçerli çizimin paftaları listelenir. Başka çizim de ekleyebilirsiniz.
2. Sırayı ve sayfa ayarlarını denetleyip yayınlayın.

Komutlar: `PUBLISH`

## AutoCAD kullanan birine dosya ver

1. Ctrl+Shift+S ile DXF 2004 olarak kaydedin ve bu dosyayı gönderin.
2. Pano ve hesap verisi için kendi çalışma dosyanızı .vcad olarak ayrıca saklayın.

Komutlar: `SAVEAS`

## Mimari altlığı bağla

1. DWG ya da DXF altlık için XATTACH yazıp dosyayı seçin; altlık değişince XRELOAD ile yenilenir.
2. Altlık PDF ise PDFIMPORT ile çizgiye çevirerek alın.

Komutlar: `XATTACH`, `PDFIMPORT`

## İki sürümü karşılaştır

1. Yeni çizimi açın, COMPARE yazın ve eski dosyayı seçin; eklenen, silinen ve değişen nesneler renklendirilir.
2. COMPAREEXPORT farkları PDF ya da CSV olarak yazar.

Komutlar: `COMPARE`

## Yalnız bir katmanla çalış

1. LAYISO yazıp katmandan bir nesne seçin; öteki katmanlar kapanır ya da kilitlenir.
2. LAYUNISO katmanları eski hâline getirir.

Komutlar: `LAYISO`, `LAYUNISO`

## Kaydedilmemiş çizimi kurtar

1. DRAWINGRECOVERY yazın; otomatik kayıtlar listelenir.
2. Doğru kaydı açın ve yeni bir adla kaydedin. Önceki sürüm çizimin yanındaki .bak dosyasıdır: KURTAR komutuyla açın.

Komutlar: `DRAWINGRECOVERY`
