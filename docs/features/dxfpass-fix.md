# DXF kayıpsızlığı — inceleme düzeltmeleri (d2/dxfpass-fix)

Ana belge: [dxfpass.md](dxfpass.md). Bu sayfa Dalga 2 incelemesinde bulunan hataların düzeltmelerini özetler.
Yeni komut ya da seçenek yoktur; `DXFPASS` sistem değişkeni aynen geçerlidir.

## 1. Ham varlıktan sonra yazılan nesnelerin kaybolması (önemli)

**Sorun:** Özel sınıflı (`ACME_WIDGET` + CLASS kaydı) ya da CLASS kaydı olmayan bilinmeyen bir varlık ENTITIES'e ham
çiftlerle yazılıyordu. libredwg-web (DXF okuyucu) ENTITIES'te tanımadığı türe rastlayınca okumayı keser: ondan sonra yazılan
her varlık (oturumda çizilen, KOPYALA/DİZİ ile üretilen) DXF yeniden açıldığında kayboluyordu. Blok tanımlarında okuma kesilmez.

**Düzeltme:** `writePassEntity`, model/pafta alanında yazdığı ham kaydın (ve alt kayıtlarının) başını `w.tail` kümesine
koyar; `writeDxf2004` tüm sonlandırıcılardan sonra ENTITIES dizisini kararlı biçimde ikiye böler ve bu kayıtları sona taşır.
Sonlandırıcılardan sonra yapıldığı için gruplar (GROUP) gibi konum kaydeden gözlemciler etkilenmez. Ham varlıkların kendisi
zaten geçiş taramasından (`scanDxfPass`) geri kurulduğu için kaybolmaz.

**Sınır:** Ham varlıkların çizim sırası değişebilir (SORTENTS yazılmıyor).

## 2. XREF blok varlığıyla tutamaç çakışması (önemli)

**Sorun:** `planHandles` yinelenen tutamacı ilk yazılan nesneye veriyordu; blok tanımları ENTITIES'ten önce yazılır.
XATTACH, başka dosyanın varlıklarını özgün tutamaçlarıyla `doc.blocks`'a kopyaladığından, aynı tutamaçlı model nesnesi
tutamacını kaybediyor, ona giden 1005 işaretçileri de blok varlığına yönleniyordu.

**Düzeltme:** `planHandles` yazımdan önce ön plan çıkarır: model ve pafta nesneleri (öznitelikler dahil) önce, blok
varlıkları sonra sahiplenir. `handleFor(e, H, inBlock)` planlanan tutamacı yalnız planlanan sahip türüne (model/pafta ↔ blok)
verir; diğerleri yeni tutamaç alır. `written()` her zaman model nesnesinin tutamacını döner.

## 3. Şablonla çakışan tutamaca giden XDATA işaretçisinin atılması (küçük)

**Sorun:** Tutamacı şablonun sabit tutamaçlarıyla (ör. `2`) çakışan nesne yeni tutamaç alıyordu; ona işaret eden 1005,
nesne henüz yazılmadığı için çözülemiyor ve uygulama grubunun tamamı atılıyordu.

**Düzeltme:** Ön planda şablonla çakışan (ya da 2⁵² üstü) tutamaçlar yazımdan önce yeni tutamaca eşlenir (tohum
ilerletilir). `written()` bu eşlemeyi hemen verir; işaretçiler yazım sırasından bağımsız çözülür.

## Testler

`tests/dxfpass.test.js` (son üç test) ve `tests/dxfident.test.js` (`planHandles` öncelik testi).
Kaynak: AutoCAD DXF Reference 2004, "Group Code Value Types", "Extended Data" (1005 tutamaç başvurusu); metin kopyalanmadı.
