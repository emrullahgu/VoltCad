# Tarama ve sınır: kesin çözücü, yazı adaları, kırpma (r6)

Kod: `src/exactbound.js` (eğri bilgili sınır parçaları, kesin bölme, yaylı köşeler) · `src/hatchgeom.js` (sınır yolu → yaylı köşe, dolu alan, yazı adaları) · `src/hatchtrim.js` (kırpma) · `src/ext/hatch4.js` (komutlar) · `src/gaptol.js` (arama) · testler `tests/r6-tarama-sinir.test.js`.

## Kullanıcı ne görür
- **İç nokta** (HATCH, BOUNDARY, ALAN, ışık): daire, yay, elips, spline ve yaylı polyline sınırları gerçek eğri üstünde kesiştirilir. Dışarıdan gelip yayın üstünde biten çizgi de sınırı kapatır. Tarama ve BO sınırı yayları yay olarak saklar.
- Odanın içindeki boşta duran çizgiler (kablo, eksen, gösterge) taramayı engellemez. Ölçü ve kılavuz çizgileri sınır sayılmaz.
- **Kalabalık çizim**: arama noktanın çevresinden başlar ve bölge sığana dek büyür. 40 000 daireli planda bir hücre ~0,2 sn'de bulunur; görünümdeki toplam nesne sayısı sınır değildir.
- **Yazılar ada olur**: bölgenin içindeki yazı, çok satırlı yazı, ölçü yazısı ve blok yazılarının kutusu (yüksekliğin %30'u kadar payla) boş kalır. Yazı taşınınca ilişkili tarama güncellenir; yazı silinince boşluk dolar, ilişki kalkmaz.
- **Ada biçimi** Normal iken adanın içindeki adalar sırayla taranır; Dış yalnız ilk adaları boş bırakır; Yok say hepsini tarar.
- **İlişki**: sınır uzun bir çizginin yalnız bir bölümünü kullansa da o çizgi taşınınca tarama güncellenir. Sınırda olmayan nesnenin silinmesi ilişkiyi kaldırmaz.
- **KIRP (TRIM)**: taramaya tıklayın; kesici kenarlarla ayrılan parça çıkarılır. Sonuç ilişkisizdir.

## Komutlar
| Komut | Ne yapar |
|---|---|
| `BHATCH` | `HATCH` ile aynı |
| `-HATCH`, `-TARA` | İletişim kutusu açmadan, istemdeki geçerli ayarlarla tarar (DE, OL, AC, AS, AD, T seçenekleri) |
| `-BOUNDARY` | `BOUNDARY` ile aynı |
| `HATCHGENERATEBOUNDARY`, `TARAMASINIRI` | Taramanın sınırını kapalı polyline / daire olarak çizer |
| `HATCHSETBOUNDARY`, `TARAMASINIRDEGISTIR` | Taramayı yeni sınıra geçirir (kapalı nesne ya da iç nokta) |
| `HATCHSETORIGIN`, `TARAMAORIJIN` | Desen başlangıç noktasını taşır |
| `HPORIGIN` | Yeni taramaların desen orijini (X,Y; varsayılan 0,0; oturumluk) |

Birden çok taramanın toplam alanı: taramaları seçip `AREA` çalıştırın.

## Hesap
1. Her çizim kirişine kaynak eğrisi iliştirilir (daire/elips parametrik, spline NURBS; blok içi ve bulge'lı yaylarda kiriş noktalarından çember).
2. Kirişler gerçek eğri kesişimlerinden bölünür: doğru–elips kapalı çözüm, daire–daire kapalı çözüm, ötekiler Newton. Eğrinin 10⁻⁶·boy yakınında biten uç eğri üstünde sayılır.
3. Düzlemsel grafta yüz bulunur (`boundtools.js`); kenarlar yeniden eğrilerine atanıp yaylı köşe olur. Elips/spline yay parçalarıyla yazılır, sapma ≤ 10⁻⁶ · eğri boyu.
4. Tarama alanı: ada biçimi uygulanmış halkaların tam yay alanı; yollar kesişiyorsa çift-tek bölge (XOR) alanı.

**Açık oda koruması**: noktayı saran kapalı halkaya bağlı olmayan çizgi grubu 72 yönün %80'inden çoğunda görünüyorsa "açıklıklı oda" sayılır ve dıştaki çerçeve taranmaz.

Doğrulama: daire dilimi, halka dilimi, elips, parabol, iki daire merceği ve daire–kare alanları analitik değerlerle; rastgele daire/yaylı dikdörtgen yerleşimleri bölge boolean sonucuyla karşılaştırıldı (bağıl fark ≤ 10⁻⁵).

## Düzeltilen dosya/düzen hataları
- DXF kaydı: kenar tipli yolları olan taramada (başka programdan gelen) ada biçimi Dış/Yok say iken yollar birbirine karışabiliyordu; artık her yol kendi yaylı köşeleriyle yazılır.
- Aynalama: elips yayı kenarı ters açıyla kalıyordu. Taşınan taramanın özel desen orijini de taşınır.

## Sınırlar
- Bölgenin çevresinde 120 000'den çok çizgi parçası varsa (ör. 25 000'den çok ada) "çok fazla nesne" denir; 10 000 adalı bölge ~1,5 sn sürer.
- Sınıra ya da adaya taşan yazı ada olmaz; desen o yazının üstünden geçer.
- Düzgün olmayan ölçekli bloktaki daireler (elips olur) kiriş çokgeniyle alınır (bağıl alan hatası ≈ 7·10⁻⁴).
- KIRP çiti taramayı kesmez, imleç önizlemesi göstermez; yalnız tıklama. Aynalanmış düzlemdeki (Z = −1) tarama kırpılamaz.
- `HATCHSETBOUNDARY` Z = −1 taramada çalışmaz.
- AutoCAD ilişki kayıtları (DXF 97/330) okunmaz ve yazılmaz; VoltCAD ilişkisi XDATA ile korunur.
- Elips/spline kenarlar DXF'e yay parçalı polyline yolu olarak yazılır.
