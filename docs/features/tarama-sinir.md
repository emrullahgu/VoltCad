# Tarama ve sınır: kesin çözücü, yazı adaları, kırpma (r6)

Kod: `src/exactbound.js` (eğri bilgili sınır parçaları, kesin bölme, yaylı köşeler) · `src/hatchgeom.js` (sınır yolu → yaylı köşe, dolu alan, yazı adaları) · `src/hatchtrim.js` (kırpma) · `src/ext/hatch4.js` (komutlar) · `src/gaptol.js` (arama) · `src/dwg/hatchread.js`, `src/hatchsource.js` (AutoCAD ilişkisi) · `src/hatchplot.js` (çıktı parçaları) · `src/hatchregen.js` (ilişkili taramanın yalnız kendi kaynaklarından kurulması) · `src/hatchselect.js` (nesne seçerek tarama) · testler `tests/r6-tarama-sinir.test.js`, `tests/r6-tarama-iliski.test.js`, `tests/r6-tarama-cikti.test.js`, `tests/r6-tarama-kaynak.test.js`.

## Kullanıcı ne görür
- **İç nokta** (HATCH, BOUNDARY, ALAN, ışık): daire, yay, elips, spline ve yaylı polyline sınırları gerçek eğri üstünde kesiştirilir. Dışarıdan gelip yayın üstünde biten çizgi de sınırı kapatır. Tarama ve BO sınırı yayları yay olarak saklar.
- Odanın içindeki boşta duran çizgiler (kablo, eksen, gösterge) taramayı engellemez. Ölçü ve kılavuz çizgileri sınır sayılmaz.
- **Kalabalık çizim**: arama noktanın çevresinden başlar ve bölge sığana dek büyür. 40 000 daireli planda bir hücre ~0,2 sn'de bulunur; görünümdeki toplam nesne sayısı sınır değildir.
- **Yazılar ada olur**: bölgenin içindeki yazı, çok satırlı yazı, ölçü yazısı ve blok yazılarının kutusu (yüksekliğin %30'u kadar payla) boş kalır. Yazı taşınınca ilişkili tarama güncellenir; yazı silinince boşluk dolar, ilişki kalkmaz.
- **Ada biçimi** Normal iken adanın içindeki adalar sırayla taranır; Dış yalnız ilk adaları boş bırakır; Yok say hepsini tarar.
- **İç nokta seçimi** Aynı yüzü ikinci kez seçmek dolguyu iptal etmez. Adanın içindeki ayrı bir yüz de seçilebilir. Aynı sınır hem nesne hem iç nokta olarak seçilirse (ya da üst üste iki eş nesne varsa) bir kez sayılır; iç noktanın bulduğu adalar korunur. İlişkili iç nokta taramasında HATCHEDIT ile Yok say veya Dış kipinden Normal'e geçince eksik adalar yeniden aranır.
- **Ayrı taramalar** HPSEPARATE ile ilişkili taramalar kendi sınırlarının önüne veya arkasına yerleşir (HPDRAWORDER 4 veya 3). HATCHEDIT ile ayırmada ilk parça kimliğini ve çizim sırasını korur. Dış ve Yok say kiplerinde gizli halkalar bağımsız dolguya dönüşmez.
- **HPSEPARATE ve seçilen çizgiler**: çizgi ve yayların çevirdiği alanın içinde seçilen kapalı nesne ada kalır. Yalnız kapalı nesneler seçilirse her nesne kendi taramasını alır.
- **İlişki**: sınır uzun bir çizginin yalnız bir bölümünü kullansa da o çizgi taşınınca tarama güncellenir. Sınırda olmayan nesnenin silinmesi ilişkiyi kaldırmaz.
- **Yalnız kendi sınırı**: ilişkili tarama kendi kaynak nesnelerinden yeniden kurulur. Sonradan çizilen çizgi ya da nesne, duvar esnetilince taramayı bölmez. Ada iç noktanın üstüne gelirse ya da ara duvar iç noktayı geçerse tarama kendi yüzünde kalır. Odadan çıkarılıp geri getirilen ada yeniden boş bırakılır. Sınırın katmanı kapatılınca ilişki bozulmaz.
- **Bitişik odalar**: komşu odanın dolu taraması ortak duvarla aynı kenarda olsa da kaynak duvardır; duvar taşınınca iki tarama da güncellenir. Üst üste çizilmiş sınırların hepsi kaynaktır: biri silinince öbürü bölgeyi kapalı tutuyorsa ilişki sürer.
- **Toplu taşıma**: sınırlarıyla birlikte taşınan taramalar yeniden aranmaz, kaydırılır (1000 ilişkili tarama ~1,2 sn; eskiden ~48 sn).
- **Döndürme, ölçek, aynalama**: sınırın tümü tarama seçilmeden döndürülür, ölçeklenir ya da aynalanırsa tarama aynı odada kalır.
- **Nesne seç**: HATCH'ten önce ya da komut içinde `S` ile seçilen çizgi, yay, bölge ve blokların kapattığı alanlar taranır; seçilmeyen nesneler yok sayılır, içteki seçili nesneler ve yazılar adadır. Alan oluşmuyorsa bildirilir. En çok 2000 ayrı yüz. `-HATCH` ve betikteki (command "-HATCH") Nesne seç de aynı kuralı kullanır; betik HPASSOC, HPISLANDDETECTION, HPSEPARATE, HPDRAWORDER ayarlarıyla başlar. Kapalı nesnenin yanında seçilip alan oluşturmayan nesnelerin sayısı bildirilir.
- **Kilitli katman**: HATCHEDIT, HATCHSETORIGIN, HATCHSETBOUNDARY ve desen paleti kilitli taramayı değiştirmez, atlanan sayıyı bildirir. HATCHSETBOUNDARY tek tarama değiştirir; birden çok tarama önceden seçiliyse hangisi olduğunu sorar.
- **Birden çok taramada HATCHEDIT**: yalnız iletişim kutusunda değiştirilen ayar hepsine geçer; desen, ölçek, açı, renkleri farklı taramalar kendi değerlerini korur. Orijin seçimi ve Ayrı taramalar hepsine uygulanır.
- **Toplam alan**: birden çok tarama seçilince Özellikler paletinde (daire, polyline ve bölgede de) ve Hızlı Özellikler'de görünür. Hızlı Özellikler'de sınır nesnesi de seçiliyse tarama toplama girmez.
- **Özellikler paletinde desen adı** kütüphane desenlerini de (BRICK, ANSI33, ISO…) listeler.
- **KIRP (TRIM)**: taramaya tıklayın; kesici kenarlarla ayrılan parça çıkarılır. Sonuç ilişkisizdir.
- **AutoCAD'den gelen ilişkili tarama** (DWG ve DXF): sınır nesnesi düzenlenince tarama aynı geri alma adımında güncellenir. Kaydederken ilişki AutoCAD'in kendi kodlarıyla yazılır (71 = 1, 97/330 ve sınır nesnesinde tepki kaydı). Dosyadaki sınır, taramanın alanıyla uyuşmuyorsa ilişki kurulmaz ve mesajla bildirilir.
- **Çıktı** (PDF, SVG, R12 DXF): tarama yarım kalmaz ve kaybolmaz. PDF'te kâğıtta 0,05 mm'den sık desen dolu alan basılır, SVG'de çizgiler seyreltilir; parça bütçesi aşılırsa önce kesikler düz çizgi olur, sonra çizgiler seyrelir. Pafta penceresinde yalnız görünen bölüm hesaplanır. SVG'de desen çizgileri ve gradyan yazılır.
- **Çok büyük taramada ince desen**: yakınlaşınca desen görünen bölgede çizilir (eskiden saydam dolgu kalırdı).
- **PATLAT (EXPLODE)**: desen çizgilere, desendeki noktalar nokta nesnesine ayrılır; dolu ve gradyan tarama sınırına ayrılır. 200 000'den çok parça çıkaracak tarama patlatılmaz, olduğu gibi kalır; neden ve çözüm (ölçeği büyütme) bildirilir.

## Komutlar
| Komut | Ne yapar |
|---|---|
| `BHATCH` | `HATCH` ile aynı |
| `-HATCH`, `-TARA` | İletişim kutusu açmadan, AutoCAD istem sırasıyla tarar ([hatch3.md](hatch3.md)) |
| `-BOUNDARY` | `BOUNDARY` ile aynı |
| `HATCHGENERATEBOUNDARY`, `TARAMASINIRI` | Taramanın sınırını kapalı polyline / daire olarak çizer |
| `HATCHSETBOUNDARY`, `TARAMASINIRDEGISTIR` | Taramayı yeni sınıra geçirir (kapalı nesne ya da iç nokta) |
| `HATCHSETORIGIN`, `TARAMAORIJIN` | Desen başlangıç noktasını taşır |
| `HPORIGIN` | Yeni taramaların desen orijini (X,Y; varsayılan 0,0; oturumluk) |

Birden çok taramanın toplam alanı için taramaları seçip Özellikler paletine bakın ya da `AREA` çalıştırın. `MEASUREGEOM` → Alan → Ekle/Çıkar → Nesne ile tek tek ölçün. Kaplama, delikleri ve ayrı dış halkaları çift-tek kuralıyla gösterir.

## Hesap
1. Her çizim kirişine kaynak eğrisi iliştirilir (daire/elips parametrik, spline NURBS; blok içi ve bulge'lı yaylarda kiriş noktalarından çember).
2. Kirişler gerçek eğri kesişimlerinden bölünür: doğru–elips kapalı çözüm, daire–daire kapalı çözüm, ötekiler Newton. Eğrinin 10⁻⁶·boy yakınında biten uç eğri üstünde sayılır.
3. Düzlemsel grafta yüz bulunur (`boundtools.js`); kenarlar yeniden eğrilerine atanıp yaylı köşe olur. Elips/spline yay parçalarıyla yazılır, sapma ≤ 10⁻⁶ · eğri boyu.
4. Tarama alanında yayların gerçek kutuları, kesişimleri ve sarım sayıları kullanılır. Kesişen yolların ortak alanı çift-tek kuralıyla çıkarılır. İç içelik hesabında 6000 halka sınırı kaldırıldı.
5. İç nokta taramasının kaynakları, sınır sadeleştirilmeden önce her yüzün kenarlarından alınır. Kalabalık çizimde ilişki kaydı için ilk 4000 nesneyle sınırlı geometrik arama gerekmez.

**Açık oda koruması**: noktayı saran kapalı halkaya bağlı olmayan çizgi grubu 72 yönün %80'inden çoğunda görünüyorsa "açıklıklı oda" sayılır ve dıştaki çerçeve taranmaz.

Doğrulama: daire dilimi, halka dilimi, elips, parabol, iki daire merceği ve daire–kare alanları analitik değerlerle; rastgele daire/yaylı dikdörtgen yerleşimleri bölge boolean sonucuyla karşılaştırıldı (bağıl fark ≤ 10⁻⁵).

## Düzeltilen dosya/düzen hataları
- DXF kaydı: kenar tipli yolları olan taramada (başka programdan gelen) ada biçimi Dış/Yok say iken yollar birbirine karışabiliyordu; artık her yol kendi yaylı köşeleriyle yazılır.
- Aynalama: elips yayı kenarı ters açıyla kalıyordu. Taşınan taramanın özel desen orijini de taşınır.
- AutoCAD'in kenar tipli sınırları (DXF ve DWG): saat yönündeki yaylar ters yönde, elipsler küçük eksen oranı uzunluk sanıldığından yassı okunuyordu; rasyonel spline ağırlıkları da okunur. Eski .vcad dosyasındaki ham kenarlar açılışta düzelir.
- Döndürme, ölçekleme ve aynalama: kesik boyları, desen açısı (DXF 52) ve gradyan açısı da dönüşür; sonraki HATCHEDIT deseni eski yönüne çevirmez. Aynalanmış düzlemdeki (Z = −1) tarama HATCHEDIT ile yer değiştirmez.
- Çok uzak orijin veya büyük boyuna kayma yüzünden çizgi ya da kesik sayacı ilerleyemezse hesap durur. Çıktıda desen seyreltilir veya kesikler düz çizgiye çevrilir. Bu durumda EXPLODE taramayı korur.

## Sınırlar
- Eğriye ekran kirişi sapmasından (boyunun ~10⁻⁴'ü) yakın iç nokta komşu yüzü seçebilir.
- 1000 adalı bölgede bütün adaların birden düzenlenmesi ~8 sn sürer.
- Bölgenin çevresinde 120 000'den çok çizgi parçası varsa (ör. 25 000'den çok ada) "çok fazla nesne" denir; 10 000 adalı bölge ~1,5 sn sürer.
- Sınıra ya da adaya taşan yazı ada olmaz; desen o yazının üstünden geçer.
- Düzgün olmayan ölçekli bloktaki daireler (elips olur) kiriş çokgeniyle alınır (bağıl alan hatası ≈ 7·10⁻⁴).
- KIRP çiti taramayı kesmez, imleç önizlemesi göstermez; yalnız tıklama. Aynalanmış düzlemdeki (Z = −1) tarama kırpılamaz.
- `HATCHSETBOUNDARY` Z = −1 taramada çalışmaz.
- AutoCAD ilişkisi yalnız model uzayındaki taramada okunur ve yazılır; pafta ve blok içindekiler ilişkisizdir. Yol boyunca şerit ve Z = −1 düzlemindeki tarama da AutoCAD'e ilişkisiz gider.
- Dosyadan gelip henüz sınırı düzenlenmemiş ilişkili taramanın kopyası ilişkisizdir.
- Kaynak dosyayı koruyan DXF kaydında, değişmemiş eski bir nesneye bağlanan yeni taramada o nesneye tepki kaydı eklenmez.
- İlişki ve çıktı gerçek AutoCAD'de denenmedi; örnek dosyalar ve libredwg ile doğrulandı.
- Aralık toleransı iki ucu da eksik köşeyi düz çizgiyle kapatır (100 × 50 odada 1 birimlik eksik köşe başına alan 0,5 küçük çıkar).
- Görünümün yaklaşık 10⁻⁶'sından küçük ada boş bırakılmaz, o kadar küçük oda bulunmaz; yakınlaştırıp seçin.
- Elips/spline kenarlar DXF'e yay parçalı polyline yolu olarak yazılır.
