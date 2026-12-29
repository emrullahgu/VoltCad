# Tutamaçlar (grips) — Ü3.3

Seçili nesnelerin tutamaçları ve sıcak tutamaç kipleri AutoCAD'deki gibi çalışır.

**Dosyalar:** `src/grips.js` (saf: tutamaç yerleri, esnetme kuralları, çok işlevli seçenekler) · `src/griptool.js` (sıcak tutamaç aracı, sistem değişkenleri, çizim) · `src/splinefit.js` (uydurma noktalı spline'ı yeniden kurma) · `src/gripedit.js` (polyline ve MLEADER geometrisi, kip matrisleri) · `src/ext/gripsqp.js` (üzerinde bekleme menüsü, Ctrl tuşu) · `src/ext-api.js` `registerGripProvider`. Testler: `tests/u3-tutamac.test.js`.

## Kullanım
- **Tık – tık:** tutamaca tıklayın (sıcak olur), sonra yeni yerine tıklayın ya da koordinat / uzaklık yazın. **Sürükleyip bırakmak** da aynı işi yapar.
- **Boşluk / Enter:** `ESNET → TAŞI → DÖNDÜR → ÖLÇEKLE → AYNALA → ESNET`. Kip adı da yazılabilir: `ST`, `MO`, `RO`, `SC`, `MI` (`ESNET`, `TASI`, `DONDUR`, `OLCEKLE`, `AYNALA`). Sağ tık menüsünde de kipler vardır.
- ESNET yalnız sıcak tutamaçları, öteki kipler seçimin tamamını (kilitli katman dışında) değiştirir.
- **Birden çok sıcak tutamaç:** Shift basılıyken tutamaçlara tıklayın, sonra Shift'siz birine tıklayıp esnetin. Aynı noktadaki tutamaçlar (iki çizginin ortak ucu) kendiliğinden birlikte esner.
- **Yerinde tık:** imleç sıcak tutamacın kutusu içindeyken tık tam tutamaca oturur; ikinci tık (ya da çift tık) nesneyi kaydırmaz. Kutudan küçük kaydırma için yakınlaşın ya da uzaklık yazın. Fare kıpırdadıysa OSNAP noktası üstündür.
- **Kilitli katman:** nesne seçilebilir ama tutamacı gösterilmez ve tutamaçla değiştirilemez.
- **Esc:** önce tutamaç kipini, sonra sıcak tutamaçları bırakır; seçim kalır. Bir Esc daha seçimi temizler.

| Seçenek | İş |
|---|---|
| Baz nokta (`B`) | Ölçünün alındığı noktayı değiştirir |
| Kopya (`C`, `K`) | Çoklu kopya: her nokta bir kopya bırakır, özgün nesne değişmez; Enter bitirir |
| Geri al (`U`, `G`) | Son kopyayı ya da son baz nokta değişikliğini geri alır |
| Referans (`R`) | DÖNDÜR: referans açısı → yeni açı. ÖLÇEKLE: referans uzunluk → yeni uzunluk. İki noktayla da verilir |
| Çıkış (`X`, `Ç`) | Bitirir, seçim kalır |

**Ctrl:** basılı tutup tıklamak çoklu kopyayı açar. Basıp bırakmak, çok işlevli tutamaçta sıradaki seçeneğe geçer (ör. Esnet → Köşe ekle → Köşe sil), ötekilerde kopyayı açar/kapar.

## Tutamaçlar
| Nesne | Tutamaçlar | Çok işlevli seçenekler |
|---|---|---|
| Çizgi | iki uç, orta (taşır) | uç: Esnet / Uzunluğu değiştir |
| Yay | iki uç, orta, merkez (taşır) | uç: Esnet / Uzunluğu değiştir; orta: Esnet / Yarıçap |
| Daire, elips | merkez (taşır), dört çeyrek; elips yayında uçlar | — (yazılan sayı merkezden ölçülür) |
| LWPOLYLINE, 2B polyline | köşeler, parça ortaları | köşe: Esnet / Köşe ekle / Köşe sil; orta: Esnet / Köşe ekle / Yaya ya da Doğruya dönüştür |
| 3B polyline, LEADER | köşeler | — |
| Spline | uydurma noktaları ya da denetim noktaları (kesikli çokgenle) | Esnet / Uydurma noktası ekle / sil / Denetim noktalarını göster; Esnet / Köşeyi böl / Köşe sil / Uydurma noktalarını göster |
| Yazı, öznitelik tanımı | ekleme (hizalama) noktası | — |
| MTEXT | ekleme noktası, genişlik | — |
| Blok | ekleme noktası, görünür özniteliklerin yeri | — |
| Yapı çizgisi, ışın | taban (taşır), yön | — |
| SOLID, TRACE, 3DFACE, maske | köşeler | — |
| Resim | orta (taşır), dört köşe (oran korunur, karşı köşe sabit) | — |
| MLEADER | kılavuz köşeleri, iniş, içerik | — |
| Diğerleri (ölçü, tarama…) | sınır kutusunun ortası (taşır) | sağlayıcı bağlanınca |

## Sistem değişkenleri
| Ad | Varsayılan | Anlam |
|---|---|---|
| `GRIPS` | 2 | 0 gizli, 1 açık, 2 polyline parça ortaları da |
| `GRIPSIZE` | 5 | Kutunun merkezden kenara boyu, piksel (1–255); tıklama payı da büyür |
| `GRIPOBJLIMIT` | 100 | Seçimde daha çok nesne varsa tutamaç gösterilmez; 0 sınırsız (en çok 32767) |
| `GRIPCOLOR`, `GRIPHOT`, `GRIPHOVER`, `GRIPCONTOUR` | 150, 12, 11, 251 | Renkler (ACI) |
| `GRIPMULTIFUNCTIONAL` | 3 | 1: Ctrl ile seçenek, 2: üzerinde bekleyince menü |

## Bağıntılar
- **Yay esnetme:** ucu ya da ortası taşınan yay, üç noktasından (başlangıç, orta, bitiş) geçen çemberdir; üç nokta doğrusalsa işlem yapılmaz.
- **Elips:** çeyrek tutamacı ekseninin yarı uzunluğunu merkez–nokta uzaklığına eşitler. Küçük eksen büyük ekseni geçerse eksenler yer değiştirir (DXF oranı ≤ 1), elips yayında parametreler 90° kaydırılır.
- **Uydurma noktalı spline:** DXF/DWG'den iki tanımla gelen eğride önce uydurma noktaları gösterilir; geçiş üzerinde bekleme ve sağ tık menüsündedir, yalnız görünümü değiştirir. Uydurma noktası düzenlenince noktalardan geçen C² kübik yeniden çözülür; uç teğeti (ya da doğal uç), kapalılık ve düğüm parametrelemesi (kiriş, kök kiriş, eşit) eldeki eğriden okunur. Denetim noktası düzenlenince uydurma noktaları bırakılır.
- **Spline böl:** denetim noktasının Greville parametresine düğüm eklenir (Boehm); eğrinin biçimi değişmez. Köşe silmek bir iç düğümü de düşürür; biçim değişir.
- **Kipler:** döndürme `T(b)·R(θ−θ_ref)·T(−b)`, ölçek çarpanı `uzunluk / referans`, açılar etkin UCS'nin X ekseninden.

## Eklenti kancası (ölçü tutamaçları)
```js
registerGripProvider(['DIMENSION'], {
  grips: (e, { bbox, mid, px, id, doc }) => [{ k: 'def', x, y }],   // null: yerleşik kural
  stretch: (e, grips, dx, dy) => true,                             // e kopyadır; null: yerleşik kural
  options: (e, k) => [{ id: 'stretch', label }, { id: 'flip', label, now: true }],
  apply: (e, k, id, p) => true,
});
```
`k` `move` ile başlıyorsa tutamaç nesneyi taşır.

## Sınırlamalar
- Ölçülerde uzatma çizgisi başları, ölçü çizgisi (yarıçap ve çapta merkez ile uç) ve yazı tutamaçla taşınır. Yazı tutamacının menüsünde yalnız yazıyı taşıma, kılavuzla taşıma ve ilk yerine döndürme vardır ([dimedit.md](dimedit.md)). Tarama yalnız ortasından taşınır.
- Pafta penceresinin (VIEWPORT) tutamaçları: `pafta.md`. `GRIPBLOCK`, `GRIPTIPS` ve `GRIPSUBOBJMODE` yoktur, `DYNDIGRIP` yalnız saklanır; dinamik blok parametre tutamaçları gösterilmez.
- Çoklu kopyada Ctrl ile eşit aralığa oturtma (offset snap) yoktur.
- Bir nesnede en çok 500 köşe tutamacı gösterilir. Bileşik polyline (spline/eğri uydurmalı) yalnız çerçeve noktalarından esner.
- Denetim noktası sayısı uydurma noktalarının belirleyebileceğinden çoksa (ya da derece 3 değilse) önce denetim noktaları gösterilir. Uydurma toleransı kullanılmaz: düzenlenen eğri noktalardan tam geçer. Yalnız uydurma noktalı spline denetim noktalarına çevrilemez.
- Kapalı ya da periyodik spline'da denetim noktası bölme / silme yoktur.
