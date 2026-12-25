# XLINE ve RAY (sonsuz çizgi ve ışın)

XLINE iki yöne, RAY tek yöne sonsuz uzanır. Saf geometri `src/infline.js`, sınama `tests/r5-xline-ray.test.js`, `tests/r5-xline-ray-review.test.js`.

## Çizme

- `XLINE` (`XL`): nokta ve geçeceği nokta ya da `Yatay`, `Düşey`, `Açı` (Başvuru ile), `Açıortay`, `Ötele`. Başvuru ve Ötele, çizgi ve polyline kenarının yanında var olan XLINE ve RAY'i de seçer.
- `RAY`: başlangıç ve geçeceği noktalar.

## Davranış

| Konu | Davranış |
| --- | --- |
| Çizim | Her yakınlıkta, pafta penceresinde ve blok içinde görünümü boydan boya geçer. Kesikli desen baz noktasından sayılır; kaydırırken yerinde durur |
| Kapsam | ZOOM Extents ve çizim sınırları bunları yok sayar. Çizimde yalnız sonsuz doğru varsa görünüm değişmez |
| Seçim | Tıklama, kesişen pencere, kesişen çokgen ve çit seçer. Tümünü içeren pencere hiçbir zaman seçmez |
| Yakalama | XLINE baz noktası MID, RAY başlangıcı END verir. INT, PER, NEA, APP, PAR doğrunun tamamında çalışır |
| Tutamaçlar | Baz noktası taşır, yön tutamaçları döndürür |
| ESNET | Baz noktası kesişen pencerenin içindeyse taşınır |
| Baskı, SVG | PDF'te çizdirilen pencereye (paftada görünüm penceresine), SVG'de çizim kapsamına kırpılır |
| XCLIP | Kırpılan blokta yalnız sınırın içi, ters kırpmada sınırın iki yanından sonsuza giden kısımlar çizilir |
| Tarama, SINIR | Sınır sayılır; ilişkili taramada sınır nesnesi olur. Kesişimler ekranın ya da çizim kapsamının dışındaysa arama büyütülür. Yüzlerce sonsuz doğru varken arama iç noktanın yakınından başlayıp büyür. HPGAPTOL yalnız RAY'in gerçek başlangıcını köprüler, paralel iki doğruyu birleştirmez |
| LIST | Baz noktası (RAY'de başlangıç), birim yön vektörü ve açı |
| Pano, blok | Seçimde yalnız sonsuz doğru varsa baz noktası ilk doğrunun baz noktasıdır |
| 3B görünüm | Çizim kapsamına kırpılır (sığdırmayı büyütmez); 3B dosyaya aktarılmaz |
| Eğik yön (Z'li) | Kırpma, kopma, taşıma ve tutamaçta eğim ve yükseklik korunur; 2B işlemler plan izdüşümünde çözülür |
| LISP | `entget` 10 (nokta) ve 11 (yön) gruplarını verir; `entmake` ve `entmod` bunlarla çalışır |

## Düzenleme

| Komut | Sonuç |
| --- | --- |
| KIRP | XLINE → RAY; iki kesici arası silinirse iki RAY; iki yanı silinirse LINE. RAY → LINE ya da RAY. İkisi de kesici kenar olur; kenar modu Uzat'ta RAY geriye de uzar |
| UZAT | İkisi de sınır olur. RAY'in başlangıcı geriye doğru sınıra uzar; XLINE uzatılamaz |
| YUVARLA, PAH | Seçilen taraf kalır: XLINE → RAY, RAY → RAY ya da LINE. Paralel çiftte yarım daire, ucu olan nesneye hizalanır; iki paralel XLINE yuvarlatılamaz ("Çizgiler paralel"). Polyline ile köşe yapılır ama tek polyline'a birleşmez |
| ÖTELE | Aynı türde paralel kopya; Noktadan geçen seçeneğinde uzaklık doğruya diktir |
| KOPAR | XLINE → iki RAY; RAY → LINE + RAY |

Türü değişen nesne yeni tutamaç (handle) alır; geri alma özgün nesneyi döndürür.

## Kayıt

DWG R2000 ve DXF 2004 her iki türü aynen yazar. DXF R12 biçiminde bu türler yoktur: yazılmaz, kaydetmeden önce kayıp sorulur.

## Sınırlar

- Nesneyi yakınlaştır (ZOOM Object) ve kutu gerektiren işler (dizi aralığı önerisi) XLINE / RAY'i hesaba katmaz.
- Çizimde kutusu olan nesne yoksa 3B görünümde çizilmez.
