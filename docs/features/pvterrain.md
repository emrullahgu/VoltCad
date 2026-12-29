# Eğimli arazide GES: arazi yüzeyi, masaların araziye oturması, gölge ve verim

**Ne yapar:** Haritacıdan gelen çizimdeki ya da dosyadaki kotlardan arazi yüzeyi kurar (`GESARAZI`, `ARAZIOKU`), GES masalarını bu yüzeye oturtur (`GESYERLES`), her masanın ayak boyunu, eğimini ve sınırlara uygunluğunu denetler, gölgeyi ve yıllık verimi masa masa hesaplar (`GESVERIM`). Ayrıca iki yüzey arasındaki kazı ve dolguyu, çizgilerin arazi üzerindeki boyunu (`ARAZIBOY`) verir. Arazi seçilmeyen yerleşim eskisi gibi düz zemin kabulüyle hesaplanır.

> Ön tasarım aracıdır. **Uzaktan değerlendirme saha ölçümünün yerine geçmez:** kotların doğruluğu ve güncelliği haritaya bağlıdır, uygulamadan önce sahada ölçülmelidir. Eğim, ayak boyu ve basamak sınırları taşıyıcı üreticisinin kılavuzundan ya da statik projeden alınır; VoltCAD değer önermez. Girilmeyen sınırın denetimi "kontrol edilemedi" yazılır, "uygun" yazılmaz.

## Komutlar

| Komut | Diğer adlar | İş |
|---|---|---|
| `GESARAZI` | `GESARAZİ`, `ARAZIMODEL`, `ARAZİMODEL`, `PVTERRAIN` | Çizimdeki nokta, eşyükselti eğrisi, kırık hat ve yüzlerden arazi yüzeyi; durum, eğim, hacim karşılaştırma. Komuttan önce seçilen nesnelerden kaynak önerilir |
| `ARAZIOKU` | `ARAZİOKU`, `TERRAININ` | NCN, XYZ, CSV, TXT ya da LandXML dosyasından arazi |
| `ARAZIBOY` | `ARAZİBOY`, `TERRAINLEN` | Seçili çizgilerin plandaki ve arazi üzerindeki boyu (kablo kanalı, çit, topraklama şeridi) |
| `GESYERLES` | `FVYERLES`, `PVLAYOUT`, `GESYERLEŞ` | Pencerede "Arazi" bölümü: yüzey seçimi, sınırlar, sonuç |
| `GESVERIM` | `GESVERİM`, `FVVERIM`, `PVYIELD`, `YILLIKVERIM` | Arazili yerleşimde masa masa gölge ve yönelim |

Menüde: Elektrik → Güneş enerjisi (GES). `.ncn`, `.xyz` ve `.xml` dosyası programa bırakılınca da alma penceresi açılır. `.csv` ve `.txt` bırakılınca koordinat penceresi açılır; araziye alınacaksa `ARAZIOKU` kullanın.

## Kısa yol

1. Haritacının DXF ya da DWG dosyasını açın. Birim tanımsızsa `UNITS` ile seçin (haritacı dosyası çoğunlukla metredir).
2. Kotlu noktaları ya da eşyükselti eğrilerini seçip `GESARAZI` yazın, "Yeni yüzey" düğmesine basın. Dosyadan alınacaksa `ARAZIOKU` yazın.
3. "En uzun üçgen kenarı" ve "Kot belirsizliği" alanlarını doldurun, pencerenin sorduğu kararları verin. Durum satırı **ARAZİ HAZIR** olmalıdır.
4. `STRING` ile modülü, eviriciyi ve string düzenini seçin. Yerleşim modül ölçülerini buradan alır; yıllık verim ve DC kablo hesabı bu tasarımı ister.
5. Parsel sınırını (kapalı çizgi, ayrı katmanda) seçip `GESYERLES` yazın. "Arazi" bölümünde yüzeyi seçin, sınırları girin.
6. Sonucu okuyun, "Çizime yerleştir" düğmesine basın. `MESAJLAR` uygun olmayan ve kontrol edilemeyen masaları nedenleriyle listeler; satıra basınca masalar seçilir.
7. `GESDC` ile DC kabloyu denetleyin; "Çizimdeki en uzun string hattını al" düğmesi çıkarsa basın.
8. `IKLIMVERISI` ile iklim verisini yükleyip `GESVERIM` ile yıllık verimi hesaplayın.

## Adım adım örnek

Bu küçük örnek boş bir çizimde birkaç dakikada denenir. Arazi, ölçüler ve sınır değerleri **kurgusaldır**; sınırları gerçek projede kullanmayın. Beklenen sayılar programın kendi sonucudur ve her sürümde bu sayfayla karşılaştırılır.

1. Boş bir çizim açın. `UNITS` yazıp "Ekleme ölçeği" alanında metreyi seçin.
2. Aşağıdaki 30 satırı Not Defteri'ne yapıştırıp `ornek-arazi.ncn` adıyla kaydedin. Sütunlar: nokta no, sağa, yukarı, kot. Arazi güneye bakar, 100 m'de yaklaşık 6 m yükselir ve doğuya doğru hafif dalgalıdır.

```text
1;481980;4419980;97.62
2;482000;4419980;98.80
3;482020;4419980;99.98
4;482040;4419980;100.27
5;482060;4419980;100.15
6;482080;4419980;100.71
7;481980;4420000;98.82
8;482000;4420000;100.00
9;482020;4420000;101.18
10;482040;4420000;101.47
11;482060;4420000;101.35
12;482080;4420000;101.91
13;481980;4420020;100.02
14;482000;4420020;101.20
15;482020;4420020;102.38
16;482040;4420020;102.67
17;482060;4420020;102.55
18;482080;4420020;103.11
19;481980;4420040;101.22
20;482000;4420040;102.40
21;482020;4420040;103.58
22;482040;4420040;103.87
23;482060;4420040;103.75
24;482080;4420040;104.31
25;481980;4420060;102.42
26;482000;4420060;103.60
27;482020;4420060;104.78
28;482040;4420060;105.07
29;482060;4420060;104.95
30;482080;4420060;105.51
```

3. `ARAZIOKU` yazıp dosyayı seçin. Önizlemede sütun başlıklarını denetleyin, "Sütunları denetledim" kutusunu işaretleyip **Al** düğmesine basın. Arazi yüzeyi penceresi açılır; durum "ONAY BEKLİYOR — en uzun üçgen kenarı girilmedi" yazar.
4. "Öneriyi al" düğmesine basın. "Kot belirsizliği" alanına 0,03 yazın. Durum **ARAZİ HAZIR** olur: 30 nokta, 40 üçgen, 8.000 m², kot 97,62 … 105,51 m. Pencereyi kapatın.
5. `RECTANG` yazın, ilk köşe için `482000,4420000`, karşı köşe için `@60,40` girin. Bu 60 × 40 m'lik parseldir.
6. `STRING` yazın ve aşağıdaki değerleri girin. Kayıtlar kurgusaldır, listede "örnek" diye geçer; gerçek projede kendi modülünüzü ve eviricinizi seçin. Sonuç "Tasarım uygun", toplam satırı "32 string, 576 modül, 230,40 kWp DC / 200,00 kW AC" olur. Pencereyi kapatın.

| STRING alanı | Örnek değer |
|---|---|
| FV modülü | Jenerik örnek FV modülü 400 Wp |
| Evirici | FV eviricisi 50 kW |
| En düşük ortam sıcaklığı [°C] | −15 |
| En yüksek ortam sıcaklığı [°C] | 40 |
| Seri modül Ns | 18 |
| MPPT başına paralel string Np | 2 |
| Kullanılan MPPT (en çok 4) | 4 |
| Evirici sayısı | 4 |

7. Dikdörtgeni seçip `GESYERLES` yazın. "String tasarımı (STRING)" listesinde bu tasarım seçili gelir. "Arazi yüzeyi" listesinden "ornek-arazi" yüzeyini seçin. Sınırlar boş olduğundan sonuç "KONTROL EDİLEMEDİ — 0 masa uygun, 0 uygun değil, 30 kontrol edilemedi" olur; girilmeyen her sınır tek tek yazılır.
8. Sınırları girin:

| Alan | Örnek değer |
|---|---|
| Sıra ekseni eğimi en çok [°] | 10 |
| Sıra boyunca zemin eğimi en çok [%] | 15 |
| Arkaya doğru zemin eğimi en çok [%] | 15 |
| Alt kenar açıklığı en az [m] | 0,6 |
| Ön / arka ayak yeri, alt kenardan yatay [m] | 0,5 / 2,5 |
| Ayak üst boyu en az / en çok [m] | 0,3 / 3,5 |
| Masalar arası basamak en çok [m] | 0,5 |
| Masalar arası kırılma en çok [°] | 5 |

9. Sonuç alanında şunları görürsünüz (öteki ayarlar yeni yerleşimin varsayılanıdır):

| Satır | Beklenen |
|---|---|
| Arazi sonucu | UYGUN — 30 masa uygun, 0 uygun değil, 0 kontrol edilemedi |
| Modül, masa, sıra | 576 modül · 30 masa · 6 sıra |
| Sıra adımı | 6,12 m (aynı yerleşim düz zeminde 6,37 m) |
| Masa eğimi ve azimutu | 25 … 25,2° ve 179,3 … 187,2° |
| Ayak üst boyu | ön 0,83 … 0,96 m, arka 1,65 … 1,77 m |

Arazi arkaya doğru yükseldiği için sıralar düz zemindekinden sık durabilir.

10. "Ayak üst boyu en çok" değerini 1,7 yapın. Sonuç "UYGUN DEĞİL — 18 masa uygun, 6 uygun değil, 6 kontrol edilemedi" olur: altı masanın arka ayağı sınırı aşar, altı masanınki sınıra kot belirsizliğinden (0,03 m) yakındır. Bir sınır ancak bu payla birlikte sağlanıyorsa "uygun" yazılır. Bu hâliyle yerleştirirseniz `MESAJLAR` da aynı sonucu nedenleriyle yazar.
11. Değeri yeniden 3,5 yapıp **Çizime yerleştir** düğmesine basın. 3B görünümde (`3DORBIT`) masalar arazi kotunda durur; parsel çizgisinin kotu olmadığından o altta, 0 kotunda görünür. `Ctrl+Z` yerleşimi tek adımda geri alır.
12. `GESDC` yazın. String kablosu boyu ayarda 30 m, çizimdeki en uzun string hattı 47,4 m olduğundan sonuç "UYGUN DEĞİL" gelir. **Çizimdeki en uzun string hattını al (48 m)** düğmesine basın: otomatik kesit 6 mm², gerilim düşümü %0,92, sonuç "Uygun (uyarılarla)" olur. Uyarılar, örnekte seçilmeyen aşırı gerilim koruması (SPD) içindir. Bu adım atlanırsa GESVERIM kablo kaybını kesin saymaz.
13. `IKLIMVERISI` ile iklim verisi yükleyin. `GESVERIM` penceresinde "Düzlem" bölümünün **Kaynak** alanında "GES yerleşimi (eğim, azimut)" seçeneğini seçin, sıra gölgesini açıp yerleşimden alın ve **Hesapla** düğmesine basın. Kurulu güç 230,4 kWp / 200 kW, DC/AC 1,15 yazar ve "EKSİK VERİ" satırı çıkmaz. Yıllık üretim yüklediğiniz iklim verisine bağlıdır.
14. Bir noktayı taşıyın ya da kotunu değiştirin: `GESYERLES`, metraj ve hesap raporu yerleşimin eskidiğini yazar. Yeniden yerleştirince uyarı kalkar.

## Arazi yüzeyi (GESARAZI)

**Kaynak.** Katman ve tür seçilir: nokta, nokta bloğu (ekleme kotu), eşyükselti eğrisi, 3B çizgi ve kırık hat, 3B yüzey ve ağ, kot yazısı. Eğri ve kırık hattın kenarları üçgen kenarı olarak korunur. 3B yüz varsa üçgenler olduğu gibi alınır; aynı kayıtta yüz ile nokta birlikte kullanılamaz.

- **Kot yazısı:** yalnız seçtiğiniz katmandan, verdiğiniz uzaklık içindeki kotsuz noktaya bağlanır. Metin tek bir sayı olmalıdır. Kullanılmayan ve okunamayan yazılar sayılır. Nokta numarasını kot sanmamak için tam sayı olan yazılar ayrıca bildirilir.
- **Kot birimi:** çizim milimetre, kotlar metre ise "metre" seçin. 3B görünümde ham noktalar başka kotta görünür; bu durumda üçgen ağını çizime yazın.
- **En uzun üçgen kenarı:** bundan uzun kenarlı üçgen arazi verisi sayılmaz; girintilerin ve boşlukların üstü örtülmez. "Öneriyi al" ortanca kenarın 5 katını yazar; çizimde denetleyin.
- **Kot belirsizliği (±):** ölçüm noktasındaki hata. Büyük Ölçekli Harita ve Harita Bilgileri Üretim Yönetmeliği'nin (Resmî Gazete 26.06.2018, 30460 mükerrer) 91 ve 93. maddelerine göre hata sınırı 1/1000 haritada 29 cm, 1/5000 haritada 89 cm'dir. Ayak boyu ve alt kenar açıklığı bu payla denetlenir. Eğriler arasında kalan yerin hatası daha büyük olabilir.
- **Kotu 0 olan nesneler:** program karar vermez, sorar. Kotu gerçekten 0 mı, bilinmiyor mu?
- **Aynı yerde farklı kot, kesişen hatlar, üst üste yüzler (1 cm'den derin), aykırı noktalar:** yerleri listelenir, "Çizimde seç" ile gösterilir. Karar verilene ya da çizim düzeltilene kadar yüzey onaylı sayılmaz.

**Durum satırı**

| Durum | Anlamı |
|---|---|
| ARAZİ HAZIR | Yüzey kullanılabilir |
| ONAY BEKLİYOR | Eksik girdi ya da verilmemiş karar var. Yerleşim taslak olarak yapılabilir; hiçbir masa "uygun" yazılmaz: sınırı aşan "uygun değil", ötekiler "kontrol edilemedi" olur |
| KULLANILAMAZ | Yüzey kurulamadı. Yerleşim yapılmaz, düz zemin hesabına da geçilmez |

**Düz üçgen.** Üç köşesi aynı eğride olan üçgenin eğimi %0 görünür, ama bu ölçüm değildir. Ayağı böyle bir üçgene gelen masanın eğimi, kotu ve ayak boyu "kontrol edilemedi" yazılır. Çare: araya nokta ya da kırık hat (sırt, dere) eklemek. Verinin kenarında, neredeyse aynı doğrudaki noktalar arasında kalan ince üçgenlerin eğimi de ölçüm sayılmaz: eğim özetine ve aykırı nokta aramasına girmez, ağda gri çizilir.

**Üçgen ağı ve hacim.** "Üçgen ağını çizime yaz" ağı eğim sınıfına göre renkli yazar (`ARAZI-UCGEN` katmanı); kaynak değişince pencere ağın eskidiğini söyler. "Hacim karşılaştır…" iki yüzey arasındaki kazı ve dolguyu verir. Yüzeylerin örtüşmediği alan ayrıca yazılır; o zaman hacim kısmidir.

Bir yüzeyi birden çok yerleşim kullanabilir. Yüzeyin adını değiştirmek sonuçları eskitmez; noktaları ve ayarları değiştirmek eskitir. Yüzey silinirse onu kullanan yerleşim hesaplanamaz.

## Dosyadan arazi (ARAZIOKU)

- **Nokta dosyası (NCN, XYZ, CSV, TXT):** ayraç ve sütun sırası tahmin edilir, tahminin nedeni yazılır. Sütun sırası dosyada yazılı olmadığından önizlemeyi denetleyip "Sütunları denetledim" kutusunu işaretlemeden alma yapılmaz. Haritacı dilinde sağa değer Y, yukarı değer X'tir.
- Kotu olmayan satır 0 sayılmaz; alınmaz ve sayılır. Okunamayan satırlar numarasıyla ve nedeniyle listelenir. Binlik ayraçlı sayı (482.000,92) okunmaz: Excel'de sütunların sayı biçiminden binlik ayracını kaldırıp dosyayı yeniden kaydedin. Ondalık virgüllü dosyada `1.100` de binliktir ve alınmaz. Binlik mi ondalık mı olduğu dosyadan anlaşılamayan sayı da alınmaz, nedeni yazılır; bütün koordinatları noktalı dosya ondalık okunur.
- **LandXML:** üçgenli yüzeyler olduğu gibi alınır; gizli yüzler alınmaz ve sayılır. Yüzey yoksa noktalar alınır. Dosyada birim yazmıyorsa sorulur. Bozuk ya da eksik dosya reddedilir.
- Alma işlemi, nesneler ve yüzey kaydıyla birlikte tek geri alma adımıdır.
- Bir yüzeyde en çok 300.000 nokta kullanılır; fazlası sessizce seyreltilmez, uyarı verilir.
- Civil 3D ve Netcad'in özel yüzey nesneleri okunmaz: haritacıdan yüzeyi LandXML ya da 3DFACE olarak isteyin.

## Yerleşim (GESYERLES, "Arazi" bölümü)

**Masa nasıl oturur.** Her masa düz bir düzlemdir; yataya göre eğimi sabittir. "Sıra boyunca eğilir" modunda masa zemini doğu-batı yönünde izler, "Basamaklı" modunda sıra ekseni yatay kalır ve kot farkını ayaklar alır. Arkaya doğru zemin farkını her iki modda ayak boyu karşılar. Sıralar düz çizgidir, sıra adımı araziye göre sıradan sıraya değişir.

**Ayak üst boyu**, zeminden modül düzlemine düşey uzaklıktır; ray ve aşık yüksekliği düşülmez, çakma derinliği içinde değildir.

| Denetim | Neye bakar |
|---|---|
| Sıra boyunca ve arkaya zemin eğimi | ayakların altındaki zemin |
| Sıra ekseni eğimi | masa bu sınırda tutulur, kalan farkı ayaklar alır |
| Ayak boyu | her ayak, en az ve en çok; kot belirsizliği payıyla |
| Alt kenar açıklığı | masanın altındaki en yüksek zemin |
| Basamak ve kırılma | yan yana iki masa arasında; sınırı boşsa tek duran masa da kontrol edilemedi olur; istenirse kapatılır ve raporda denetimin yapılmadığı yazılır |
| Arazi yüzeyi | onay bekliyorsa hiçbir masa uygun yazılmaz; sınırı aşmayanlar kontrol edilemedi olur |

Bir masanın tek denetimi bile sağlanmıyorsa masa **uygun değil**, bilinmeyeni varsa **kontrol edilemedi**, hepsi sağlanıyorsa **uygun** olur. Çizimde uygun olmayan masanın çerçevesi ve modülleri kırmızı, kontrol edilemeyenin çerçevesi turuncudur. Öteki modüllerin rengi bağlı oldukları eviriciyi gösterir; kırmızı ve turuncu evirici rengi olarak kullanılmaz. Nedenin yanındaki "Çizimde göster" o masaları seçer.

**Boş bırakılan yerler.** Altında arazi verisi olmayan yere masa konmaz; yer `FV-MASA-ARAZIYOK` katmanında çizilir, sayılır ve genel sonuç "kontrol edilemedi" olur. Yüzey verinin dışına uzatılmaz. "Uygun olmayan masaları yerleştirme" açıksa o yerler de boş bırakılıp `FV-MASA-BOS` katmanında gösterilir.

**Sıra adımı.** Gölgesiz ölçüt, seçilen saatlerde öndeki bütün sıraların gerçek kotlarıyla aranır. Arkaya doğru alçalan dik yamaçta gölgesiz konum bulunmayabilir; bu yazılır. "Sıra adımı en çok" girilirse o adımda gölgede kalan masa yerleri boş bırakılır. GCR ve elle adımda gölge alan masa sayısı bilgi olarak verilir: öndeki masadan, yandaki masadan, yakın araziden.

**Kablo.** Hatlar arazi yüzeyini izler. Hattın bir bölümü arazi verisi dışındaysa o bölüm planda ölçülür; en uzun hat bilinmez ve `GESDC` gerilim düşümünü "kontrol edilemedi" yazar; arazi yüzeyi onay beklerken de böyledir; `GESVERIM` kaybı GESDC'den alıyorsa sonuç EKSİK VERİ olur. Yerleştirmeden sonra arazi, sınır ya da tasarım değiştiyse eski hat boyları da kullanılmaz: `GESYERLES` ile yeniden yerleştirin.

**Metraj.** "Ayak boyu sınıfı" doluysa dikmeler boy sınıfına göre sayılır. "Çakma derinliği" boşsa yalnız üst boy yazılır ve bu belirtilir.

**Kazı ve dolgu.** "Mevcut zemin" seçilirse yerleşim sınırı içinde mevcut zeminden yerleşim yüzeyine kazı, dolgu ve denge verilir. Denge = kazı × sıkışma çarpanı − dolgu; çarpan girilmezse "kontrol edilemedi". Ayak boyu tutmayan masalar için kaba bir kazı-dolgu ipucu yazılır; bu bir tesviye projesi değildir ve hiçbir masayı uygun yapmaz.

**Seçim.** Arazi kaynağı olan nesneler sınır, engel ya da yol sayılmaz ve sayısı bildirilir. Parsel sınırını ayrı katmanda tutun. Çatı düzleminde montaj arazi yüzeyiyle kullanılamaz.

## Arazi üzerinde boy (ARAZIBOY)

Kablo kanalı, çit ya da topraklama şeridi gibi çizgileri seçip `ARAZIBOY` yazın. Her çizginin plandaki boyu, arazi üzerindeki boyu ve farkı listelenir. Çizgi arazi verisinin dışına taşıyorsa o bölüm planda ölçülür ve kaç metre olduğu yazılır. Yüzey onaylı değilse boylar taslaktır. Sarkma, kesişim ve iniş payı eklenmez.

## Gölge ve yıllık verim (GESVERIM)

Tasarıma bağlı yerleşim arazideyse gölge üç parçada hesaplanır ve ayrı yazılır: **yakın arazi** (önündeki sırt ya da tepe), **masalar** (öndeki ve yandaki masaların gölgesi) ve **gök yaygını** (öndeki sıranın kapattığı gökyüzü). Farklı eğimdeki masalar aynı stringe bağlıysa **yönelim farkı** kaybı ayrıca yazılır; "Uyumsuzluk" alanına yalnız modül farkını girin. Sonuçta aynı yerleşimin düz zemindeki verimi karşılaştırma olarak verilir.

- **Taşıyıcı sonucu verimi durdurmaz.** Uygun olmayan ya da kontrol edilemeyen masa varsa verim hesaplanır, sonucun hemen altına ve rapora şu çekince yazılır: verim, yerleşimin bu hâliyle kurulacağı kabulüyle hesaplandı.
- **EKSİK VERİ** yazılan durumlar: yüzey onay bekliyor ya da kullanılamıyor; arazi verisi olmadığı için boş kalan masa yeri var; düzlem yerleşimden alınmıyor; string düzeni yok; sıra gölgesi elle adımla girilmiş.
- **Elle sıra adımı** arazili yerleşimde kullanılamaz: arazide tek bir adım yoktur. Gölgeyi yerleşimden alın.
- Büyük sahada ilerleme yüzdesi görünür. **Durdur** düğmesi hesabı keser; yeni sonuç yazılmaz, önceki sonuç kalır. Aynı girdilerle yeniden başlatınca hesap kaldığı yerden sürer.
- Çizilmiş masalar tasarımdaki modül sayısından farklıysa uyarı verilir. Bir tasarıma birden çok yerleşim bağlıysa gölge tek yerleşimden alınır ve adı yazılır.
- Arazi noktası, yüzey ayarı, yerleşim ya da tasarım değişince kayıtlı verim BAYAT yazılır.

## Sonuç yanlış görünüyorsa

| Belirti | Bakılacak yer |
|---|---|
| "Eğim olağandışı" | Kot ve yatay birim aynı mı? Çizim birimi doğru mu? |
| Hiç nokta bulunmuyor | Noktalar blok içinde olabilir: `EXPLODE`. Kotları 0 olabilir: kot yalnız yazıda duruyordur |
| Masaların çoğu "kontrol edilemedi" | Neden satırlarını okuyun: girilmemiş sınır, düz üçgen ya da onay bekleyen yüzey |
| "Yerleşim sınırı … km²" iletisi | Çizim birimi ya da sınırın bir köşesi yanlış: en çok 10 km²'lik sınır hesaplanır |
| Parselin bir bölümü boş | Orada arazi verisi yok ya da "En uzun üçgen kenarı" küçük |
| "hepsi arazi kaynağı" iletisi | Parsel sınırı kot katmanında: ayrı katmana alın |
| Bütün ayaklar çok uzun | Aykırı bir nokta masaları kaldırıyor olabilir: `GESARAZI` listesine bakın |

## Sınırlar

**Hesaba girmeyenler:** statik, rüzgâr ve kar yükü, zemin emniyeti ve kazık çekme deneyi, şev duyarlılığı, drenaj ve taşkın, tesviye projesi, güneş izleyici, doğu-batı sırt sırta masa, çift yüzlü modül, tek sıra ayaklı taşıyıcı, bina ve ağaç gölgesi, arazi verisi dışındaki yükseltiler. Masa zemine paralel olarak enine döndürülmez. Topraklama direnci ve adım gerilimi eğime göre yeniden hesaplanmaz.

**Gölge hesabının sınırları:**

- Gök yaygını sıraya dik düşey kesitte (2B) hesaplanır; öndeki arazi yaygın ışınımı azaltmaz.
- Masaya bir masa derinliğinden yakın arazi ufuk sayılmaz.
- Ufuk 5° adımla taranır; bundan dar bir sırt kaçabilir.
- Arazi verisinin dışındaki tepeler bilinmez. Uzak ufuk verisi de kullanılıyorsa sahadaki tepe iki kez sayılmış olabilir.
- Gölge, güneş konumu ızgarasından okunur: yıllık toplam için yeterlidir, tek saatin değeri yaklaşıktır. Güneşin arazi ufkunu geçtiği anlar doğrudan hesaplanır; masa sayısı çok ya da veri saatten sık adımlıysa bunların en çok masayı etkileyenleri doğrudan hesaplanır, kalanı ızgaradan okunur.
- Gölge ve yönelim yerleşimin bütün masalarının ortalamasıdır.
- Masa kalınlığı ve zeminden yansıyan ışınımın gölgesi hesaplanmaz.

**Kaynak veri:** blok içindeki arazi nesneleri ve kotsuz eğrinin üstündeki kot yazıları okunmaz, sayılır. Harita kuzeyi gerçek kuzey değildir; 3 derecelik dilimde fark en çok yaklaşık 1 derecedir. Gerçek bir Netcad dosyasıyla denenmemiştir: sütunları önizlemede mutlaka denetleyin. Dışa verilen DWG AutoCAD'de açılarak denenmemiştir.

Yıllık verimin öteki kabulleri [GES yıllık verim](pvyield.md), düz zeminde yerleşim [GES yerleşimi](pvlayout.md) sayfasındadır.

## Yöntem

- **Yüzey:** noktalar Delaunay ölçütüyle üçgenlenir, eğri ve kırık hatlar üçgen kenarı olur. Üçgen içinde kot doğrusaldır.
- **Oturtma:** sıra yönündeki eğim, ayakların altındaki kotlardan en büyük sapmayı en küçük yapan doğrudur. Masa, alt kenar açıklığı ve en kısa ayak kot belirsizliğiyle birlikte sağlanacak kadar yükseltilir.
- **Eğimli zeminde gölgesiz adım:** tek düze α eğiminde d = L·sin(αp + β)·cos α / sin(αp + α); L masa derinliği, β masa eğimi, αp güneşin profil açısı, α arkaya doğru yükselen zeminde artı. α ≤ −αp ise gölgesiz adım yoktur.
- **Masa gölgesi:** öndeki masanın köşeleri güneş doğrultusunda arkadaki masanın düzlemine düşürülür; birden çok masanın gölgesi birleşim alanıyla alınır.
- **Hacim:** iki yüzeyin üçgenleri kesiştirilir, her parçanın prizma hacmi toplanır.

## Dosyalar

- `src/ext/pvterrain.js`: pencereler, kayıt, durum; `src/pv/terrainsrc.js` toplama, `src/pv/terrainio.js` dosya okuma, `src/pv/terrain.js` üçgenleme ve sorgular
- `src/pv/terrainlayout.js`, `src/pv/tableplane.js`: masa düzlemi, oturtma, sıra adımı, denetimler; pencere `src/ext/pvlayout.js`
- `src/pv/terrainshade.js`, `src/pv/terrainyield.js`: gölge yüzeyi, yönelim grupları; pencere `src/ext/pvyield.js`
- `tests/rc8-arazi-*.test.js`; uçtan uca kabul ve bu sayfadaki örnek: `tests/rc8-arazi-uctan-uca.test.js`
