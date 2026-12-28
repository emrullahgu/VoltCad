# DXF kayıpsızlığı — inceleme düzeltmeleri (d2/dxfpass-fix)

<!-- geliştirici -->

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

## 2. XREF blok varlığıyla tanıtıcı çakışması (önemli)

**Sorun:** `planHandles` yinelenen tanıtıcıyı ilk yazılan nesneye veriyordu; blok tanımları ENTITIES'ten önce yazılır.
XATTACH, başka dosyanın varlıklarını özgün tanıtıcılarıyla `doc.blocks`'a kopyaladığından, aynı tanıtıcılı model nesnesi
tanıtıcısını kaybediyor, ona giden 1005 işaretçileri de blok varlığına yönleniyordu.

**Düzeltme:** `planHandles` yazımdan önce ön plan çıkarır: model ve pafta nesneleri (öznitelikler dahil) önce, blok
varlıkları sonra sahiplenir. `handleFor(e, H, inBlock)` planlanan tanıtıcıyı yalnız planlanan sahip türüne (model/pafta ↔ blok)
verir; diğerleri yeni tanıtıcı alır. `written()` her zaman model nesnesinin tanıtıcısını döner.

## 3. Şablonla çakışan tanıtıcıya giden XDATA işaretçisinin atılması (küçük)

**Sorun:** Tanıtıcısı şablonun sabit tanıtıcılarıyla (ör. `2`) çakışan nesne yeni tanıtıcı alıyordu; ona işaret eden 1005,
nesne henüz yazılmadığı için çözülemiyor ve uygulama grubunun tamamı atılıyordu.

**Düzeltme:** Ön planda şablonla çakışan (ya da 2⁵² üstü) tanıtıcılar yazımdan önce yeni tanıtıcıya eşlenir (tohum
ilerletilir). `written()` bu eşlemeyi hemen verir; işaretçiler yazım sırasından bağımsız çözülür.

## Testler

`tests/dxfpass.test.js` (son üç test) ve `tests/dxfident.test.js` (`planHandles` öncelik testi).
Kaynak: AutoCAD DXF Reference 2004, "Group Code Value Types", "Extended Data" (1005 tanıtıcı başvurusu); metin kopyalanmadı.
