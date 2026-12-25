# Bozuk ve yarım dosyalar, kurtarma

Yarım kopyalanmış, bozulmuş ya da kasıtlı bozuk dosyalar için ilkeler:

* Okunabilen her şey açılır; eksik kalan **her zaman** bildirilir.
* Özgün dosyanın üzerine yazılmaz.
* Uzun süren açılıştan vazgeçilebilir, program donmaz.

## Hasarlı çizim açılınca

| Dosya | Yapılan |
|---|---|
| DWG 2000, 2004, 2010, 2013, 2018 | Sağlama toplamı (CRC) tutmayan kayıtlar ayıklanır, kalanlar açılır. Nesne haritası kayıpsa sağlam kayıtlar taranarak bulunur. DWG 2000'de dosya başı ya da bölüm konumları bozuk / kaymışsa bölümler nöbetçi baytlarından bulunur, bulunamayan ayar bölümü yerine boş bölüm konur (`src/dwg/repair.js`). |
| DWG R13, R14 | Onarılmaz; bozuk kayıtlar sayılır ve bildirilir. |
| DXF (metin, ikili) | Yarım son nesne atılır, açık kalan blok ve bölümler kapatılır, araya giren çöp satırlar geçilir, okunamayan sayı yerine 0 yazılır (`src/dxf/repair.js`). |
| .vcad | Yarım JSON ya da zip baştan okunabildiği yere kadar açılır. CRC hatası, eksik gömülü dosya, çözülemeyen karakter ve tutarsız nesne kimlikleri bildirilir. Listelerdeki tek tük bozuk kayıt atlanır ve sayısı bildirilir. Koordinatı, köşesi ya da ölçüsü boş nesne bildirilir; `DENETLE` aynı nesneyi bulur (`src/entgeom.js`). Sekme değiştirilmeden önce proje dizileri ve sürümü denetlenir (`src/vcadrecover.js`). |

DXF'te sağlama toplamı olmadığından ayrıca **eksiksizlik denetimi** vardır (`src/dxf/complete.js`): dosyadaki nesne, katman ve blok
kayıtları sayılır, okunanlarla karşılaştırılır. Sayı tutmazsa ya da nesne adı, tutamaç, alt sınıf adı, blok adı, kod sayfası bozuksa
çizim eksik olabilir diye bildirilir. Yazı / ölçü / çizgi tipi stilleri ve paftalar da sayılır. Satır düzeni bozulmayan kayıplar için basit nesnelerin
(çizgi, daire, yay, nokta, yazı, polyline, elips, blok) alt sınıfı ve zorunlu koordinatları denetlenir: iki nesnenin birleşmesi böyle
anlaşılır. Bir kayıtta iki tutamaç, adsız tablo kaydı, silinmiş katman tablosu ve yanlış bölümde kalan kayıtlar da böyle yakalanır.
Metinde bulunamayacak baytlar (sıfır dolu disk sektörü), geçersiz sayı biçimi, sayı taşması ve ilk EOF'tan sonraki kayıtlar da hasar sayılır.

Bir kaydın hasarı ardındakileri götürmesin diye okuyucuya verilen kopyada ayrıca:

* Tam sayı beklenen yerdeki çöp yerine 0 yazılır ve bildirilir. "1.0" ya da "1E2" gibi yazım tam sayıya çevrilir, hasar sayılmaz. Tarama ve
  çoklu çizginin öğe sayısı okunamıyorsa yalnız o nesne atlanır.
* Tek harfi bozulmuş alt sınıf adı, model / kâğıt uzayının blok adı ve tanınmayan `$ACADVER` düzeltilir ve bildirilir.

Geçerli ama LibreDWG'nin eksik okuduğu DXF'ler okuyucuya düzeltilmiş bir **kopyayla** verilir, hasar sayılmaz ve özgün metin değişmez:
yalnız ENTITIES bölümü olan dosya (model uzayı bloğu eklenir), `$DWGCODEPAGE` içermeyen 2007+ dosya (eklenmezse bütün adlar bozuk çözülür
ve çizim boş açılırdı). Bölüm içindeki 999 açıklamaları okunurken atlanır ve kaydedilen dosyaya yazılmaz. Görsel stil (VISUALSTYLE)
kayıtları okuyucuya hiç verilmez: alan sırası bozuk olanı okuyucuyu sonsuza dek döndürüyordu.

Açılışta kapatılana kadar duran bir pencere neyin kaybolduğunu yazar. Belge "hasarlı" işaretlenir: **Kaydet** yeni ad sorar, özgün
dosyanın adı seçilse de üzerine yazılmaz. Tarayıcıda dosya tutamacı varsa aynı dosya seçimi de engellenir. DWG yerinde kaydedilmez.
Kurtarılan çizim kaydedilmemiş sayılır. Kapatırken kayıt sorusu çıkar.

Eskiden 11–18 sn süren (bazıları hiç bitmeyen) bozuk DWG açılışının nedeni, okuyucunun CRC'ye bakmadan çöp kayıtları nesne sanıp
milyarlarca tur dönmesiydi. Ayıklamadan sonra aynı dosyalar yaklaşık 60 ms'de okunur.

Kap hiç çözülemediği halde bir şeyler okunabildiyse ya da katı cisim verisi bölümü bozuksa çizim yine "eksik olabilir" diye işaretlenir.

Sahibi (330) dosyada tanımlı olmayan nesne, dosyada bulunduğu yere konur ve bildirilir. LAYOUT kaydı kayıp paftanın içeriği model uzayına
düşmez; pafta varsayılan adla kurulur ve çizim "eksik olabilir" diye işaretlenir.

DXF, WBLOCK ve DWGOUT kaydında geçersiz koordinat ya da ölçü yerine 0 yazılır (R12'de noktası eksik nesne atlanır) ve bu söylenir.

## Açılamayan dosyada neden

* Tür uzantıdan değil içerikten anlaşılır (`src/drawingkind.js`): adı `.dxf` olan DWG ve adı `.dwg` olan DXF doğrudan açılır.
* Boş dosya (0 bayt), yalnız sıfırlardan oluşan dosya, çizim olmayan içerik (PDF, zip, indirme sayfası) ve parola korumalı DWG ayrı
  iletiyle bildirilir. Parola sorulup dosya çözülmez.

* 2018'den (AC1032) yeni DWG sürümü tanınmaz ve bu söylenir. Hiçbir nesne ve katman okunamayan dosya boş çizim olarak açılmaz.
* Başında UTF-8 imzası (BOM) olan DXF (Not Defteri'nde kaydedilmiş) hasarsız açılır; metni sürümü ne olursa olsun UTF-8 sayılır.
* 2007+ DXF'te tek tük bozuk bayt (ortasından kesilmiş harf) öteki yazıları bozmaz; çözülemeyen karakter bildirilir.

## KURTAR (RECOVER)

Dosya seçtirir, onararak açar, denetim onarımını (AUDIT) çalıştırır ve sonucu gösterir. Tür içerikten anlaşılır: `.bak`, `.sv$` ve
yanlış uzantılı çizimler de açılır. İçerik tanınmazsa (dosyanın başı bozuk) uzantıya göre onarılır. `FILEDIA` = 0 iken yol komut satırından
sorulur. Yedekten açılan çizim yeni belgedir; yedeğin üzerine kaydedilmez.

## Uzun süren açılış

DWG, DXF ve .vcad ayrıştırması işçide yapılır. 3 sn sonra ilerleme perdesinde **Vazgeç** çıkar (Esc de olur).
Vazgeçilmezse okuma 180 sn + MB başına 20 sn sonunda durdurulur. Belgeye yerleştirme bu sürenin dışındadır.
64'ten büyük spline dereceli eğri ya da tarama DWG / DXF'te atlanır ve bildirilir; .vcad projesinde proje açılmaz. Bu sınır,
bozuk derece değerinin milyarlarca düğüm ayırmasına ve karesel hesap yüküne yol açmasını önler.

## Kayıt sırasında hata

* Kayıt önce geçici dosyaya yazılır, sonra adı değiştirilir; yarıda kesilirse eski dosya durur.
* Disk dolu, kota, bağlantı kopması ve dosya boyu sınırı ayrı Türkçe iletiyle bildirilir.
* Ad değiştirme mümkün değilse (dosya başka programda açık) içerik kopyalanır; kopyalama kesilirse eski içerik geri konur, o da olmazsa önceki sağlam halin yolu yazılır.
* Otomatik kayıt yazılamazsa bu da bildirilir.
* IndexedDB'den kurtarılan çizimin eski kaydı yalnız yeni kayıt işlemi tamamlanırsa ve çizim eksiksiz açılmışsa silinir.
  Kota hatasında ya da eksik okumada eski kopya korunur.

## Pencere çökerse ya da yanıt vermezse

* Çökme: boş pencere yerine neden ve **Yeniden aç** / **Kapat**. Oturumun `.sv$` otomatik kaydı silinmez, Çizim Kurtarma Yöneticisi'nde
  görünür.
* Yanıt vermeme: **Bekle** / **Zorla yeniden başlat**. Program kendine gelirse soru kapanır.

## Öteki dosyalar

| Dosya | Davranış |
|---|---|
| Resim (PNG, JPEG, GIF, BMP, WebP, TIFF), PDF | Sonu eksikse açılır, eksik olduğu bildirilir; dış referans paletinde "Dosyanın sonu eksik" yazar. |
| IFC | Yarım dosya, yinelenen kimlik ve çözülemeyen kayıtlar bildirilir. Eksik noktalı virgülden sonraki kayıt da okunur. |
| XLSX, GLDF, L3D | Zip girdisinin CRC'si tutmazsa hata iletisi verilir. |
| CTB / STB | Yarım ya da bozuksa içe aktarılmaz; yalnız sağlama toplamı tutmuyorsa uyarıyla alınır. |
| IES, LDT, SHX, PAT | Eksik değer hata verir; PAT'ta atlanan satır bildirilir. |

## Sınırlar

* R13 / R14 ve R2007 (AC1021) DWG onarılmaz; LibreDWG ne okursa o açılır. R2007'de kayıt sağlaması denetlenemez: yalnız LibreDWG'nin
  kritik hatası bildirilir, daha küçük eksikler sessiz kalabilir. Askıda kalırsa Vazgeç ya da süre sınırı keser.
* R14 denetimi gerçek R14 dosyasıyla değil, sürüm dizgisi değiştirilmiş DWG 2000 örneğiyle sınandı.
* DXF'te değeri bozulan ama biçimi geçerli kalan veri anlaşılamaz: `7.5` yerine `1.5`, katman adında bir harf, başka bir nesnenin
  tutamacına dönüşen tutamaç, tümüyle silinmiş nesne ya da ayar satırı, katı cisim (ACIS) metninde değişen harf.
* G4 sıkıştırmalı TIFF'te şerit içindeki hasar anlaşılamaz.
* LIN ve DXB dosyası açılmaz (program bu türleri içe aktarmaz).
* .vcad doğrulaması bütün nesne ve eklenti alanlarını kapsamaz. Büyük çizimlerde ana iş parçacığındaki geometri ve belge yükleme sürebilir.
* Çökme, yanıt vermeme ve Vazgeç pencereleri birim sınamalarıyla denendi; gerçek Electron penceresinde denenmedi.

Sınamalar: `tests/dwg-repair.test.js`, `tests/dxf-repair.test.js`, `tests/drawing-kind.test.js`, `tests/vcad-recover.test.js`, `tests/save-damage.test.js`,
`tests/crashguard.test.js`, `tests/raster-cut.test.js`, `tests/fuzz-regress.test.js`, `tests/mobile-budget.test.js`,
`tests/u5-sekme.test.js`, `tests/u5-sekme-web-kayit.test.js`, `tests/ifcin-worker.test.js`, `tests/r7-bozuk-dosya.test.js`.
