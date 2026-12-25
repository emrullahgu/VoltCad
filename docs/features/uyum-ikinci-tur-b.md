# AutoCAD uyumu, ikinci tur B (Ü2.10b)

Ölçü, kılavuz çizgisi, çoklu çizgi, ACIS katıları ve açıklamalı (annotative) nesneler dört yolda korunur: DXF kaynak yaması, DXF 2004 tam yazım, DWG yerinde kayıt, R2000 DWG'ye dönüştürme. Korunamayan veri `DOSYARAPORU` kayıp raporunda görünür.

## Hangi yolda ne olur

| Veri | DXF yaması | DXF 2004 tam yazım | DWG yerinde | DWG R2000 |
|---|---|---|---|---|
| DIMENSION (bütün türler) | aynen; değişen kendi türünde | kendi türünde | aynen | WASM yazıcısında kendi türünde, JS yazıcısında blok |
| ARC_DIMENSION, LARGE_RADIAL_DIMENSION | aynen; değişen kendi türünde | kendi türünde | aynen | blok olur (raporlanır) |
| LEADER | aynen; değişen kendi türünde | kendi türünde | aynen | kendi türünde |
| MLINE, MLINESTYLE | aynen; değişen kendi türünde | kendi türünde | aynen | patlatılır (raporlanır) |
| ACIS, SAT | aynen | aynen | aynen | aynen |
| ACIS, SAB / AcDs | veri `ACDSDATA`'da kalır | SAT 4.00'a çevrilir | aynen | SAT 4.00'a çevrilir |
| Çok yüzlü ağ, TOLERANCE (DWG'den) | – | kendi türünde | aynen | kendi türünde |
| Açıklamalı bağlam verisi | aynen; değişen güncellenir | aynen; değişen güncellenir | aynen | DWG'den okunmaz |

"Kendi türünde": kaynağın kaydı temel alınır, yalnız VoltCAD'de değişen alanlar yazılır. DSTYLE geçersiz kılmaları, yazı konumu ve açısı, elle yazılmış ölçü metni ve bilinmeyen gruplar kalır.

## Dosyalar

| Dosya | İçerik |
|---|---|
| `src/dxf/nativerec.js` | Ölçü, LEADER, MLINE yerel kaydı; SCALE, MLINESTYLE, DIMSTYLE birleştirme |
| `src/dxf/annoctx.js` | Açıklamalı bağlam verisi: okuma ve değişen nesne için yeniden kurma |
| `src/acis/sabsat.js` | SAB → SAT 4.00 çevirisi |
| `src/dwg/acds.js` | DWG `AcDb:AcDsPrototype_1b` bölümünden SAB okuma |
| `src/dwg/nativeread.js` | DWG'den ölçü, LEADER, MLINE, ağ, TOLERANCE ve ACIS alanları |
| `src/mline.js`, `src/dimblock.js` | MLINE görünümü; dönüşen ölçü bloğu |
| `src/dxf/patchlinks.js` | Yamada geçersiz kalan DIMASSOC ve LEADER başvuruları |
| `tests/u2-10b-uyum.test.js`, `tests/u2-10b-inceleme.test.js` | Sınamalar; ikincisi bağımsız incelemede bulunan hatalar |
| `tests/u2-10b-birlesim.test.js` | Dinamik blok, tablo sözlükleri, proxy ve resimlerle birlikte çalışma |

## ACIS

- SAB metne çevrilirken topoloji (gövde, topak, kabuk, yüz, halka, kenar, köşe), düzlem, koni, silindir, küre, tor, doğru, elips ve dönüşüm kayıtları taşınır. Öznitelikler ve parametre eğrileri düşer.
- Spline yüzey ya da eğri, toleranslı kenar, tel ve alt kabuk içeren gövde çevrilmez. Yaklaşık veri yazılmaz; katı kayıp olarak raporlanır. DXF yaması ve DWG yerinde kayıt bu katıları da korur.
- R2013+ DXF yamasında değişen katının gövdesi özgün kalır. `ACDSRECORD` kaydı yeni tutamacı gösterir. Kopyalanan katıya kaydın kopyası eklenir, silinen katının kaydı kaldırılır.
- Taşınan katı eskisi gibi anonim blok ve INSERT ile yazılır.

## Açıklamalı nesneler

- Yapı: uzantı sözlüğü → `AcDbContextDataManager` → `ACDB_ANNOTATIONSCALES` → `ACDB_*OBJECTCONTEXTDATA_CLASS`.
- `e._anno.scales` bağlam kayıtlarının ölçeklerinden kurulur. Geçerli ölçek dosyanın `CANNOSCALE` değişkenidir; VoltCAD'in kendi verisi varsa o kazanır.
- INSERT'te bağlam ölçekleri ek açıklama ölçekleriyle orantılı ve açı aynıysa ekleme ek açıklamalı olur ve kayıtları ölçek, konum, açıyla güncellenir; değilse kayıt yalnız ötelemede güncellenir.
- TEXT, MTEXT ve INSERT'te ölçek başına konum `e._anno.off` alanındadır: `[[k, dx, dy], …]`, varsayılan temsil başta. CANNOSCALE değişince ve pafta penceresinde yazı o ölçekteki yerine geçer.
- Değişen nesnede dosyanın kendi kayıtları kalıp alınır:
  - Konum, yön ve varsayılan bayrağı güncellenir.
  - Eklenen ölçek kalıptan çoğaltılır, çıkarılan ölçeğin kaydı silinir.
  - Yalnız katman, renk gibi özellik değiştiyse kayıtlar aynen kalır.
- Bağlam konumu nesnenin konumuyla eşleşmiyorsa düzen doğrulanmamış sayılır. Bu durumda ve desteklenmeyen değişiklikte (döndürülen blok, geometrisi değişen ölçü ya da kılavuz) eski konumlu veri yazılmaz. Raporda "uzantı sözlüğü atıldı" olarak görünür.
- Yamada uzantı sözlüğünün diğer girdileri kaynakta kalır.
- Hem dinamik hem açıklamalı örnek taşınınca iki veri de kalır. Döndürülünce yalnız bağlam verisi atılır, dinamik blok bağı kalır.
- Paftadaki ve blok içindeki açıklamalı yazıda bağlam verisi yalnız nesne değişmediyse kalır; taşınınca kaldırılır.

## Nesneler arası bağlar

- İlişkili ölçü (DIMASSOC): bağlı geometri silinirse ya da ölçü tek başına taşınırsa ilişki kaldırılır. Ölçü kendi değeriyle kalır. Çoklu çizginin köşeleri iki yazımda da tutamacını, uzantı sözlüğünü ve XDATA'sını korur; köşeye bağlı ilişki yaşar.
- LEADER: bağlı yazısı silinen kılavuz yazısız olur. Kopyalanan kılavuz kopya yazıya bağlanmaz, bağsız yazılır.
- Başka çizimden yapıştırılan nesnenin eski tutamaçları kullanılmaz; ölçü bloğu ve çoklu çizgi stili hedef çizimde yeniden kurulur. Uzantı sözlüğü taşınmaz.
- Hedefte aynı adlı ama farklı tanımlı çoklu çizgi stili varsa yapıştırılan stil `AD_2` adını alır.

## Bu turda düzelen hatalar

- Yamada taşınan ARC_DIMENSION ve LARGE_RADIAL_DIMENSION'ın yeni `*D` bloğu dosyaya eklenmiyordu; ölçü olmayan bloğa başvuruyordu.
- Silinen yazıya bağlı LEADER, silinen nesnenin tutamacını yazıyordu. Artık yazısız kılavuz olur.
- Yazıcının ürettiği `VOLTCAD_n` ölçü stili dosyadaki aynı adlı stili eziyordu.
- XRECORD verisi, bloğa dönen ACAD_TABLE'ı göstermeye devam ediyordu. İşaretçi artık boş tutamaç (0) olur.

- Tam yazım, dosyada özelleştirilmiş `Standard` çoklu çizgi stilinin yerine şablonunkini yazıyordu.
- Normali aşağı bakan (230 = -1) MLINE ters tarafa çiziliyor, taşınınca MLINE ve LEADER'ın yatay kayması ters dönüyordu.
- Kayıp raporu, dosyadan gelip değiştirilen nesneyi iki kez sayıyor, silinen nesneyi saymaya devam ediyordu.

## Birleşim incelemesinde düzelen hatalar

Resim, proxy, dinamik blok, sıra tablosu, pencere katmanı, sayfa düzeni ve açıklama verisi aynı çizimdeyken bütün kayıt yolları bir denetleyiciyle sınandı (`tests/uyum3-birlesim-inceleme.test.js`).

- Yamada silinen nesneye proxy, tarama, kırpılmış pencere, ACDBASSOC, XRECORD ve XDATA 1005 işaretçileri boşta kalıyordu. Tarama ilişkisiz, pencere dikdörtgen olur; ötekiler 0 yazılır.
- Yamada uzantı sözlüklü resim taşınınca sözlüğü reaktör nesnesi sanılıyordu.
- Değişen INSERT / POLYLINE'ın öznitelik ve köşeleri yamada tutamacını, uzantı sözlüğünü ve XDATA'sını yitiriyordu; tam yazımda özniteliğin sözlüğü ve XDATA'sı hiç yazılmıyordu.
- Tam yazımda uzantı sözlüklü nesneler çizim sırasına katılmıyor, sıra bozuluyordu.
- ARC_DIMENSION ve LARGE_RADIAL_DIMENSION tam yazımda CLASS kaydı olmadan yazılıyordu.
- DWG açılınca yay uzunluğu ve kırıklı yarıçap ölçüleri, ağlar, ışıklar ve PDF altlıkları çizim sırasının sonuna eklenip her şeyin üstüne çıkıyordu. Artık dosyadaki yerlerinde açılır (`src/dwg/nativeread.js`).
- Geçerli ölçeği desteklemeyen açıklamalı yazı, kaydedilip açılınca boy değiştiriyordu.
- Bozuk kaynak: tanımsız grup kodları ve sayı olmayan sayılar yeniden yazılıp çıktıyı okunmaz yapıyordu; değersiz başlık değişkeni yamayı saniyelerce kilitliyordu; bozuk tablo aynı kaydı iki kez yazdırıyordu.
- Kayıp raporu, yamada korunan uzantı sözlüğünü kayıp sayıyor, bloğu olmayan INSERT'i saymıyordu.

## Sınırlar

- LibreDWG'nin yarıda kestiği bozuk bir DXF'te yama kaynağın tamamını korur, ama VoltCAD aynı yerde yine keser: sonradan eklenen nesneler açılışta görünmeyebilir.

- **Hiçbir çıktı gerçek AutoCAD'de açılıp denenmedi.**
- SAB → SAT çevirisi, `example_2018.dwg` ile `example_2000.dwg`'deki aynı iki REGION üzerinde AutoCAD'in kendi SAT çıktısıyla kayıt kayıt karşılaştırıldı. Koni, küre, tor ve dönüşüm yalnız kendi fikstürlerimizle sınandı.
- Örnek dosyalarda açıklamalı bağlam verisi ve `ACDSDATA`'lı DXF yok; bu iki konu yalnız sentetik dosyalarla sınandı.
- VoltCAD'de sıfırdan ek açıklamalı yapılan nesneye AutoCAD bağlam verisi yazılmaz. Kayıt düzeni gerçek dosyayla doğrulanamadı ve hatalı kayıt AutoCAD'in dosyayı açmasını engelleyebilir. VoltCAD verisi XDATA'da kalır.
- VoltCAD'de değiştirilen CANNOSCALE DXF'in `CANNOSCALE` değişkenine yazılır; DWG çıktısına yazılmaz.
- DWG'nin uzantı sözlükleri okunmaz: DWG'den DXF'e geçişte bağlam verisi taşınmaz.
- Işık (LIGHT) DWG'den okunur ve DXF'e yazılır; R2000 DWG'ye yazılmaz (kayıp raporunda sayılır), ACAD_TABLE DWG'den bloğa dönüşür.
