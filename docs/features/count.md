# Blok sayımı: COUNT / SAY ve canlı sayım tablosu (COUNTTABLE)

Çizimdeki blok eklemelerini (semboller dahil) sayar, sonuçları **Sayım** paletinde listeler, örnekleri çizimde vurgular ve olası çizim hatalarını (üst üste binen kopya, patlatılmış sembol, tanımsız blok) işaretler. `COUNTTABLE` çizime, çizim değiştikçe kendiliğinden güncellenen bir sayım tablosu ekler. Kod: `src/count.js` (saf sayım, hata arama, tablo üretimi ve kalıcılık), `src/ext/count.js` (komutlar, palet, vurgulama, canlı güncelleme). Testler: `tests/count.test.js`, `tests/count-dxf.test.js`.

## Komutlar
- `COUNT` / `SAY` / `BLOKSAYIM`
  - Önceden seçim varsa seçimi sayar (iç içe bloklar dahil) ve paleti açar.
  - Seçim yoksa: `Sayılacak bloğa tıklayın veya [Liste(L)/Pencere(P)/Sınır(S)/Tümü(T)/Tablo(TB)] <Liste>`. Bir bloğa tıklayınca o bloğun geçerli kapsamdaki tüm örnekleri turuncu kareyle vurgulanır ve seçilir; adet komut satırında yazılır. Başka bloklara tıklanabilir. Enter ya da `L` paleti açar (son tıklanan blokla süzülmüş olarak).
  - `P` pencere kapsamı (`COUNTAREA`), `S` kapalı sınır kapsamı (`COUNTBOUNDARY`), `T` tüm çizim, `TB` sayım tablosu (`COUNTTABLE`). Seçenekler İngilizce (`AREA`, `BOUNDARY`, `WHOLE`, `TABLE`) ve Türkçe karakterli yazımla da kabul edilir.
- `COUNTAREA` / `SAYALAN`: iki köşe ile dikdörtgen kapsam (AutoCAD COUNTAREA karşılığı) → palet.
- `COUNTBOUNDARY` / `SAYSINIR`: kapalı nesneye tıklayın (kapalı polyline, daire, elips, kapalı spline, tarama). Sınır, nesnenin çizim ilkellerinden alınır (yaylar ve eğriler noktalara açılmış olarak) → palet.
- `COUNTTABLE` / `SAYTABLO`: tablonun sol üst köşesini sorar; paletteki ayar ve kapsamla canlı sayım tablosu ekler.
- `COUNTUPDATE` / `SAYGUNCELLE`: tüm sayım tablolarını zorla yeniden kurar (normalde gerekmez).
- `COUNTCLOSE` / `SAYKAPAT`: vurguyu kaldırır. `COUNTLIST` / `SAYLISTE`: paleti açar.
- "Araçlar ▾" menüsünde: **Blok sayımı — COUNT / SAY**, **Canlı sayım tablosu ekle — COUNTTABLE**.

## Sayım paleti (sağ panel → Sayım)
- **Kapsam**: Tüm çizim · Pencere · Sınır · Seçim. Pencere/sınır kapsamı tuvalde kesikli mavi çizgiyle gösterilir.
- **Ayarlar** (tarayıcıda hatırlanır):
  - *İç içe blokları say* (varsayılan açık): blok tanımlarının içindeki bloklar da sayılır. Adet sütununda iç içe pay `(… iç)` olarak gösterilir. Satır ipucunda üst düzey / iç içe ayrımı vardır.
  - *Dinamik blok durumları ayrı satır* (varsayılan açık): görünürlük durumlu bloklarda (ör. VoltCAD dinamik prizi: Topraklı/Çift/Etanj/Trifaze) her durum ayrı satırdır: `Priz — Çift`. Kapalıyken durumlar birleşik sayılır.
  - *Katmana göre ayır*: aynı blok farklı katmanlarda ayrı satırdadır.
  - *Öznitelikle grupla*: virgülle etiket listesi (ör. `PANO,DEVRE`). Her etiket tabloya sütun olur ve değer kombinasyonları ayrı satırdır. Etiketler büyük/küçük harf duyarsızdır. Değeri olmayan örnek `—` satırına düşer. Çizimde en çok kullanılan öznitelik etiketleri düğme olarak önerilir.
  - *Üst üste binen kopyaları işaretle*, *Patlatılmış sembolleri ara* (varsayılan açık).
- **Tablo**: satıra tıklayınca örnekler vurgulanır ve seçilir; çift tıklayınca örneklere yakınlaşılır. İç içe örneklerde seçime bunları içeren üst düzey bloklar girer (iç blok tek başına seçilemez). `⚠` işaretli satırda olası hata vardır. **Süz…** alanı ad, açıklama, öznitelik ve katmanda arar; süzülen toplam yanında yazılır.
- **Toplam**: tüm satırların toplamı (üst düzey ve iç içe ayrı).
- Düğmeler: **Yakınlaş**, **Tablo ekle** (COUNTTABLE), **CSV** (Excel, `;` ayraçlı, UTF-8 BOM), **Vurguyu kaldır**.
- **Olası hatalar** bölümü:
  - *Üst üste kopya*: `Fazlayı seç` ilk örnek dışındakileri seçer (Del ile silinir).
  - *Patlatılmış olabilir*: `Bloğa çevir`, eşleşen nesneleri silip yerine aynı konum, açı, ölçek ve aynada bloğu ekler. Bu tek geri al adımıdır; dinamik blokta bulunan durum da korunur.
  - *Tanımsız blok*: blok tanımı olmayan başvuruları seçer.
- Çizim değiştikçe (ekle, sil, geri al…) palet ~0,25 s içinde kendiliğinden yenilenir.

## Sayım modeli ve bağıntılar
- **Örnek**: her INSERT, MINSERT'te her hücre için ayrı örnek verir. Hücre dönüşümü çizimle (`geometry.js` tess) aynıdır: `M = T(ip)·R(rot)·T(c·Δsütun, r·Δsatır)·S(sx, sy)·T(−taban)`. Örnek konumu `M·taban` (= hücrenin ekleme noktası), dünya açısı `atan2(M₁, M₀)`, ölçeği `√|det M|`, aynası `det M < 0`. OCS normali −Z olan eklemelerde önce `FLIP_OCS` uygulanır.
- **İç içe**: iç blok dönüşümü `M_iç = M_üst·M_yerel`. Katman mirası: `0` katmanındaki iç blok üst eklemenin katmanını alır (AutoCAD kuralı). Dinamik bloklarda yalnız etkin durumun nesneleri açılır. Derinlik en çok 16'dır; döngüsel blok başvurusu yeniden sayılmaz.
- **Adet**: `sütun × satır` (`insertCount`, `src/count.js`). Metraj (`src/boq.js`) aynı ortak işlevi kullanır.
- **Kapsam**: örneğin ekleme noktası alanda ise sayılır (kenar üstü içeride). MINSERT hücre hücre, iç içe örnekler kendi dünya konumuyla değerlendirilir. Pencere için `x₀ ≤ x ≤ x₁, y₀ ≤ y ≤ y₁`, sınır için ışın atma (çift-tek kuralı) kullanılır. Seçim kapsamında seçili üst düzey INSERT'lerin tüm örnekleri sayılır.
- **Gruplama anahtarı**: `ad + (durum) + (öznitelik değerleri) + (katman)`. Satır etiketi VoltCAD sembollerinde açıklamadır (ör. `VC_SPOT` → "Spot / tavan armatürü"), diğer bloklarda blok adıdır. Sıralama Türkçe doğal sıralamadır.
- **Sayılmayanlar**: anonim bloklar (`*U`, `*D`, `*T`…; içlerindeki adlı bloklar iç içe olarak sayılır) ve sayım tablolarının kendisi.
- **Tolerans**: `t = max(10⁻⁹, 10⁻⁷ × çizim kapsamı köşegeni)`.
- **Üst üste kopya**: aynı ad ve durum, aynı ayna, `|Δölçek| ≤ 10⁻⁹·ölçek`, açı farkı `≤ 10⁻⁷ rad` (2π modunda) ve konum farkı `≤ t` olan üst düzey örnekler (MINSERT hücreleri dahil) birleşim-bul ile gruplanır. Fazla adet `n − 1`'dir. Aynı noktada farklı açılı ekler kopya sayılmaz (ör. duvarın iki yüzündeki sırt sırta prizler).
- **Patlatılmış sembol arama**:
  1. Blok tanımı karşılaştırma öğelerine ayrılır: doğru parçası (LINE, polyline düz kenarı, SOLID/TRACE kenarı), daire, yay (ARC ve polyline yaylı kenarı: `θ = 4·atan(bulge)`, `r = |c / (2·sin(θ/2))|`), yazı (TEXT/MTEXT konumu + metni). ATTDEF ve tarama yok sayılır.
  2. Çapa, bloğun en uzun doğru parçasıdır (a→b). Çizimdeki üst düzey (INSERT olmayan) nesnelerin parçalarından boyu `s·|ab|` (± 2t) olanlar aday seçilir; `s` bu bloğun çizimde kullanılan ekleme ölçekleri ile 1 kümesidir.
  3. Her aday (p, q) için 2 yön × (aynasız / aynalı) benzerlik dönüşümü kurulur: `H = T(p)·R(θ)·S(s, ±s)·T(−a)`, `θ = atan2(q − p) − atan2(±(b_y − a_y), b_x − a_x)`.
  4. Bloğun diğer tüm öğeleri `H` ile taşınıp uzamsal karma tablosunda `t` toleransıyla aranır. Parçalarda uçlar sırasız, yaylarda merkez, yarıçap ve uçlar sırasız, yazılarda metin ve konum karşılaştırılır. Hepsi bulunursa örnek kaydedilir: ekleme noktası `H·taban`, açı `θ`, ölçek `s`, ayna.
  5. Aynı nesne kümesi bir kez sayılır. Nesneleri daha büyük bir eşleşmenin içinde kalan eşleşme atılır (ör. "Çift priz" geometrisindeki "Topraklı priz", "Vavien" içindeki "Adi anahtar").
  Dinamik bloklarda her görünürlük durumu ayrı aranır. En çok 400 000 varsayım denenir; aşılırsa palet uyarır.
- **Tanımsız blok**: tanımı olmayan INSERT adı. Adedi yine sayılır ve ayrıca işaretlenir.

## Canlı sayım tablosu (COUNTTABLE)
- Tablo, `VC_SAYIM_TABLO_n` adlı bir blok ve ona başvuran INSERT'ten oluşur. Blok içeriği katman 0'dadır, rengi ByBlock'tur (INSERT'in katman ve rengini alır).
- Sütunlar: `No | Blok / sembol | [öznitelik sütunları] | [Katman] | Adet`. Altta `TOPLAM` satırı ve kapsam notu vardır. Yazı yüksekliği geçerli yazı yüksekliğidir. Sütun genişlikleri içeriğe göre hesaplanır. Tablo SCALE/MOVE/ROTATE ile taşınabilir; içerik yine güncellenir.
- **Canlı güncelleme**: model alanında her değişiklikten (ekle, sil, değiştir, geri al, yinele, dosya açma) sonra tablolar yeniden sayılır. İçerik değiştiyse (imza karşılaştırması) blok yeniden kurulur ve ona başvuran INSERT'ler (model ve açık paftalar) yeniden çizilir. Bu güncelleme geri al yığınına girmez: tablo, çizimin o anki durumunun bir fonksiyonudur (AutoCAD alan/FIELD mantığı). Geri al sonrası tablo eski sayıma döner.
- **Kapsam**: tüm çizim, pencere ya da sınır tabloda saklanır. Seçim kapsamı kalıcı tutulamaz (nesne kimlikleri dosyalar arasında değişir); bu durumda tablo tüm çizimi sayar ve uyarı verilir. Tablo **her zaman model alanını** sayar, paftaya konsa da.
- **Kalıcılık**:
  - `.vcad`: ayarlar blok kaydında `_countTable` alanında saklanır.
  - DXF 2004: ayarlar tablo başlık yazısında `VOLTCAD` APPID'li XDATA olarak yazılır (`1001 VOLTCAD`, `1000 _countTable`, `1000 <ayarlar>`). Ayar dizgisi ASCII'dir (`encodeURIComponent`). 240 karakteri aşarsa `_countTable1`, `_countTable2`… anahtarlarına bölünür (DXF 1000 dizgisi en çok 255 bayt).
  - DXF açılırken yükleme kancası bu XDATA'dan ayarları geri kurar ve tablo ilk güncellemede yeniden canlanır.
  - AutoCAD ve diğer CAD'ler tabloyu sıradan blok (çizgi + yazı) olarak görür. XDATA'yı korurlar ama güncellemezler.
- Biçim: `v=1;sc=all|window|polygon;n=0|1;s=0|1;l=0|1;h=<yükseklik>;t=<başlık>;a=<etiketler>;w=x0,y0,x1,y1;p=x,y,…`.

## Kabuller
- Kapsam testi ekleme noktasına göredir (AutoCAD COUNTAREA ile aynı yaklaşım). Sembolün bir kısmı alanın dışında olabilir.
- MINSERT 10 000 hücreyi aşarsa hücreler tek tek açılmaz. Ekleme noktasında ağırlıklı tek örnek kullanılır (adet yine doğrudur, kapsam testi ekleme noktasına göredir).
- Palet geçerli alanı sayar: Model sekmesinde model, pafta sekmesinde kâğıt alanı.
- Vurgulama en çok 20 000 işaret çizer. Satır başına en çok 20 000 konum saklanır (yakınlaştırma ve vurgulama için).

## Sınırlamalar
- Patlatılmış sembol araması yalnız bloğun çizimde **zaten kullanılan bir ölçeğinde** (ya da ölçek 1'de) ve eşit X/Y ölçekte arar. Bloğun en az bir doğru parçası ve en az iki geometrik öğesi olmalıdır. Yalnız daire, yay ve yazıdan oluşan semboller aranmaz. Yerleşik 36 VoltCAD sembolünden 6'sı bu yüzden patlatılmış hâlde bulunamaz: `VC_BUAT` (buat), `VC_BUTON` (buton), `VC_DUMAN` (duman dedektörü), `VC_ISI` (ısı dedektörü), `VC_MOTOR` (motor), `VC_TV` (TV prizi). Diğer 30 sembol bulunur.
- Patlatıldıktan sonra kısmen değiştirilen (silinen, uzatılan) semboller bulunmaz. Patlatılmış bloğun içindeki iç içe bloklar karşılaştırmaya girmez.
- Başka CAD'de oluşturulmuş anonim dinamik blok örnekleri (`*U…`) asıl blok adıyla eşleştirilmez. Anonim blok sayılmaz, içindeki adlı bloklar sayılır. VoltCAD'in kendi dinamik blokları (ve DXF'ten geri kurulan dinamik bloklar) adıyla ve durumuyla sayılır.
- Sınır kapsamı tabloya nokta listesi olarak kaydedilir. Sınır nesnesi sonradan değişirse tablo eski sınırla saymaya devam eder (yeni tablo ekleyin).
- Komut adları komut satırı otomatik tamamlamasında listelenmez (otomatik tamamlama yalnız çekirdek komut tablosunu okur). Yazılınca çalışırlar.

## Kaynak
- Sorgu → tablo modeli fikri: FreeCAD BIM ArchSchedule (LGPL). Kod alınmamıştır, yalnız fikir kullanılmıştır.
- Komut adları ve davranışı AutoCAD COUNT / COUNTAREA / COUNTTABLE / COUNTCLOSE ile uyumludur. Kod VoltCAD'e özgüdür.
