# Paftalar ve görünüm pencereleri

Pafta (layout) kâğıttır; görünüm penceresi modelin bir bölümünü ölçekli gösterir. Pencereler seçilebilir nesnedir: taşınır, kopyalanır, esnetilir, silinir ve her değişiklik geri alınır.

## Pafta komutları

| Komut | İş |
|---|---|
| `LAYOUTNEW`, `YENIPAFTA` | Yeni pafta |
| `LAYOUT`, `LO` | Paftaları kopyalar, adlandırır, sıralar, siler |
| `ANTET` | Çerçeve ve antet ekler |

## Paftalar

| İşlem | Nasıl |
|---|---|
| Yeni | `+` sekmesi ya da `LAYOUTNEW`: ad, kâğıt, yön, antet, isteğe bağlı modeli gösteren pencere |
| Kopyala, yeniden adlandır, sırala, sil | Sekmede sağ tık. Çift tık: yeniden adlandır. Sürükle: sırala |
| Şablondan | Sekmede sağ tık › **Şablondan pafta…**: DWG, DXF ya da VCAD seçin, paftaları işaretleyin |
| Şablon yap | Sekmede sağ tık › **Şablon olarak kaydet…**: yalnız o paftayı (antet, pencereler, sayfa ayarı, stiller) boş modelli DXF dosyasına yazar |
| Komut satırı | `LAYOUT` (`LO`): `Copy Delete New Template SAveas Rename Move Set ?` |

- Şablondan alınan pafta sayfa ayarı ve ölçü stilleriyle gelir; işlem tek adımda geri alınır.
- Ad kuralı AutoCAD ile aynıdır: en çok 255 karakter; `< > / \ " : ; ? * | , = `` ` `` yasak; "Model" ayrılmıştır; büyük/küçük harf ayrımı yoktur.
- Sayfa ayarı ve sayfa özellikleri (`SAYFA`) adla birlikte taşınır; kopyada elle verilmiş sayfa numarası boş kalır. Araya giren, taşınan ya da kopyalanan paftanın sırası başka bir paftaya yazılmış numarayla çakışırsa sıradaki boş numara yazılır (çapraz başvuru iki sayfayı göstermez).
- Üretilmiş şema ya da PLC sayfasının kopyası sizin paftanızdır: `SEMAURET` ve `PLCSAYFA` onu yenilemez ve silmez.
- Sekmede sağ tık › **Sayfa…** (`SAYFA`) ile E-07 gibi bir sayfa numarası verin. Boş bırakıldığında sekme sırası kullanılır. `LAYOUT ?` sıra, ad, sayfa no ve pencere sayısını listeler. Pafta dizini için `RAPORLAR` › Sayfa listesi.
- Yeni antetlerde `SAYFANO` sayfa numarasını izler. `PAFTANO` sekme sırasını, `PAFTASAYISI` toplamı verir. Ad, numara ve ölçek alanları `UPDATEFIELD` ile veya `FIELDEVAL` ayarına göre kendiliğinden yenilenir. Şablondan alınan antetin alanları hedef paftada değerlendirilir.
- Etkin pafta silinince modele geçilir ve adım model alanının geri alma yığınına yazılır.
- Üzerinde çizim yapılmış paftanın oluşturulması modelde `U` ile geri alınmaz (içindekiler kaybolmasın); `LAYOUT` Sil kullanılır. Hemen ardından ikinci `U` bu adımı atlar, pafta kalır ve önceki adımlar geri alınır. Geri alma her sekmede kendi yığınıyladır; dönen paftanın adı arada başka paftaya verildiyse "ad (2)" olur.

## Pencereler

| Komut | Ne yapar |
|---|---|
| `MVIEW` (`MV`) | İki köşe; `ON` / `OFF`, `Fit` (kâğıda sığdır), `Lock`, `Object` (kapalı nesneden), `Polygonal`, `2` / `3` / `4` |
| `VPORTS` | Paftada 1–4 pencere düzeni; modelde ekran bölmeleri (aşağıda) |
| `VPCLIP` | Pencereyi nesneyle ya da çokgenle kırpar; `Delete` sınırı kaldırır |
| `VPSCALE` | Ölçek, model merkezi, dönüş, kilit, açık/kapalı (pencerenin kenarına çift tık da açar) |
| `VPROTATE` | Görünümü döndürür (derece) |
| `MSPACE` / `PSPACE` (`MS` / `PS`) | Pencerenin içinde modeli düzenle / kâğıda dön. Pencerenin içine çift tık girer, dışına çift tık çıkar, başka pencereye tık onu etkinleştirir |
| `VPMAX` / `VPMIN` | Açık pencereyi dönüşü ve katman ayarlarıyla modelde büyütür / paftaya döner. Model bölmeleri ve pencerenin ölçeği korunur |
| `MVSETUP` | `Align` (yatay, düşey, açılı, görünümü döndür), `Create`, `Scale viewports`, `Title block` |
| `CHSPACE` | Nesneleri kâğıt ile model alanı arasında, ekrandaki yer ve boyları değişmeden taşır; ölçülerin gösterdiği değer korunur |
| `VPLAYER` | Pencereye özgü katman ayarı. MSPACE'te `Current` (varsayılan) etkin pencereyi, `All` bu paftanın bütün pencerelerini seçer |
| `MODEL` | Model sekmesine geçer |

- Yeni pencere modeli çizimin ölçek listesindeki ilk yeterli ölçekle gösterir ve çizdirilmeyen `PENCERE` katmanına konur. Pencere çerçevesi AutoCAD'deki gibi kendi katmanına göre çizdirilir: `PENCERE` ve `Defpoints` çizdirilmez, dosyadan gelen pencerenin katmanı çizdirilebilirse çerçevesi çıktıda görünür. Kırpma sınırı olarak seçilen nesne ise sıradan nesnedir ve kendi katmanına göre çizdirilir.
- `VPCLIP Delete` ile kırpma kaldırıldığında seçilmiş sınır nesnesi korunur. Komutun oluşturduğu çokgen sınır silinir. DXF/DWG'den açılan sınırlar mevcut nesne sayılır.
- Durum çubuğunda **KÂĞIT / MODEL**, seçili ya da etkin pencerenin ölçeği ve kilidi bulunur. Ölçek listesi `SCALELISTEDIT` ile düzenlenir. Kilitli pencerede ölçeği, merkezi veya dönüşü değiştirmek için kilidi açın.
- Kilitli pencerede MSPACE içindeki yakınlaştırma pencereyi değil kâğıdı büyütür. MSPACE'te `ZOOM 1/50` yerine `0.02XP` yazılır; `1/50XP` de geçerlidir (`MS`, `Z`, `1/50XP`, `PS`). Bire elli ölçekli pencerede 50 birim kâğıtta 1 birimdir.
- ZOOM Önceki her pencerenin kendi görünüm geçmişini kullanır; kâğıt yakınlaştırması araya girse de pencerenin ölçeği döner.
- İnceleme kipinde pencereye girilebilir, ama görünüm değişikliği çizime yazılmaz.
- Köşe tutamacı, `STRETCH` ve boyut özellikleri ölçeği ve modelin kâğıttaki yerini korur.
- Dönük pencere MSPACE'te dönük görünür: çizim, yakalama, pencere seçimi ve kaydırma dönüşe göre çalışır.
- Model ve her pafta kendi görünümünü hatırlar; sekme değiştirmek yakınlaştırmayı sıfırlamaz. `.vcad` model görünümünü saklar.
- MSPACE'te yapılan kaydırma ve yakınlaştırma çıkışta tek geri alma adımıdır.
- Dönüş, kapalılık, kilit ve kırpma sınırı DXF'te (tam yazım ve yama), DWG R2000 yazımında ve PDF'te korunur.
- Pencere `Ctrl+C` / `Ctrl+V` ile başka paftaya ya da çizime geçer (sınırı, ölçeği, katman ayarlarıyla). Modele ve blok içine yapıştırılmaz. Çizimlerin birimi farklıysa kâğıttaki boylar aynı kalır, pencerenin 1:N ölçeği ve gösterdiği yer korunur.

## Model alanı bölmeleri

Model sekmesinde `VPORTS` ekranı 2, 3 ya da 4 bölmeye ayırır; her bölme aynı modeli kendi yeri ve büyütmesiyle gösterir.

- Etkin olmayan bölmeye tık ya da tekerlek onu etkinleştirir. Komut sürerken de geçilir: çizginin bir ucu bir bölmede, öbürü başka bölmede verilebilir.
- `Single` tek bölmeye döner, `Join` bölmeyi etkin bölmeyle birleştirir (sonuç dikdörtgen olmalı), `Toggle` önceki düzene geçer, `Save` / `Restore` / `Delete` adlı düzenleri yönetir.
- Bölmeler görünümdür: geri alma adımı oluşturmaz. `.vcad`, DXF ve DWG (R2000 yazımı) dosyalarında VPORT tablosuyla saklanır.
- Tam DXF ve R2000 DWG yazımı bölme yokken de geçerli model görünümünü yazar.

DWG R2000+ dosyasında pencerenin açık / kapalı durumu yalnız bayrak bitinden (0x20000) okunur; LibreDWG'nin geçerli olmayan paftalara yazdığı durum = 0 dikkate alınmaz.

Eski sürümler DWG'den açılan çizimi `.vcad` olarak kaydederken geçerli olmayan paftaların pencerelerini kapalı saklayabiliyordu: pencerede çizim görünmez ve basılmaz. Böyle bir proje açılınca program pencere sayısını ve paftaları yazıp açılsın mı diye sorar. **Pencereleri aç** hepsini tek geri alma adımıyla açar. Vazgeçerseniz pencereler kapalı kalır; projeyi kaydedince bir daha sorulmaz, tek tek açmak için `MVIEW` → **Aç** kullanılır.

## Kâğıttan modele yakalama ve ölçü

- Paftadayken imleç açık bir pencerenin içindeyse penceredeki **model noktaları** yakalanır (uç, orta, merkez, çeyrek, nokta, ekleme, kesişim, geometrik merkez). Açıksa dik, teğet, en yakın, uzantı ve paralel de pencere içindeki nesnelere göre çalışır. Pencerede donuk katman yakalanmaz.
- Bütün noktaları aynı penceredeki model geometrisinde olan doğrusal, hizalı ve açısal ölçü **model uzunluğunu** gösterir ve ona bağlanır (`DIMASSOC` = 2). Pencerenin ölçeği, yeri ya da model değişince ölçü de yenilenir; `DIMLFAC` ayrıca uygulanır.
- `DIMASSOC` 0 ya da 1 iken ve bağlanamayan noktalarda ölçü kâğıt uzunluğunu gösterir. `DIMREASSOCIATE` ile sonradan bağlanabilir.

- Şablondan alınan paftada pencere ölçeği çizimin birimine çevrilir; pencerede dondurulan katmanlar çizimde varsa donuk kalır.

## Sınırlar

- İmleç etkin pencerenin dışındayken fare tekerleği kâğıdı değil pencereyi yakınlaştırır.
- Dönük MSPACE'te yazı düzenleme önizlemesi dönmez.
- `MSPACE` ve `VPMAX` içinde kaydırma ve yakınlaştırma her karede tam çizilir; çok büyük çizimde model sekmesinden yavaştır.
- Model bölmeleri plandır: dosyadaki 3B bakışlı ya da dönük bölme düzeni alınmaz. Karşılaştırma ve sayım gibi ek işaretler yalnız etkin bölmede çizilir. Tek görünümlü dosya kayıtlı görünümüyle değil, sığdırılarak açılır.
- Açılan DXF yamayla kaydedilirken VPORT kaydı yalnız bölme düzeni ya da adlı düzen değiştiyse yenilenir; yalnız kaydırma ve yakınlaştırma yazılmaz. Açılan DWG yerinde kaydedilirse dosyanın özgün VPORT kayıtları kalır; bölmeler yazılmaz.
- 3B bakış yönlü pencereler plan olarak çizilir.
- Yarıçap, çap, koordinat ve yay uzunluğu ölçüleri pencere içindeki nesneye bağlanmaz; `MSPACE` içinde ölçülendirin.
- Pencerede bağlı ölçü DXF ve DWG'ye katsayılı (`DIMLFAC`) ölçü olarak yazılır; AutoCAD'in alanlar arası ilişkisi (DIMASSOC nesnesi) yazılmaz, bağ VoltCAD'de sürer.
- `LAYOUT SAveas` DWT değil DXF yazar; modele bağlı ölçüler şablonda bağsız kalır. Dosyadaki varsayılan adlı boş paftalar (Layout1, Layout2) gösterilmez.
- DWG yazımı VoltCAD'in kendi okuyucusuyla sınandı; AutoCAD'de açılıp denetlenmedi.

## Geliştirici

`src/layout/vp.js` matematik · `vpitems.js` pencere ↔ belge öğesi · `vpdraw.js` çizim · `mspace.js` alan geçişi · `src/vpsnap.js` kâğıttan modele yakalama · `transdim.js` alanlar arası ölçü · `list.js`, `names.js` pafta listesi · `template.js` şablon · `region.js` etkin bölge ve dönüş · `tiles.js` model bölmeleri · `spaceview.js` alan başına görünüm · `vportdxf.js` VPORT tablosu · `src/ext/paper.js`, `src/ext/layouts.js`, `src/ext/tiles.js` komutlar ve arayüz. Testler: `tests/r6-pafta*.test.js`, `tests/pafta-pencere.test.js`, `tests/birlesim-pafta.test.js`.
