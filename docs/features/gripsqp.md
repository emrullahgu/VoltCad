# Çok işlevli tutamaçlar, Hızlı Özellikler ve GROUP

**Dosyalar:** `src/gripedit.js` (polyline geometrisi), `src/qprops.js` (alan modeli), `src/groups.js` (grup tablosu, DXF okuma/yazma), `src/ext/gripsqp.js` (arayüz ve kayıtlar). Çekirdekte küçük kancalar: `editor.js` (parça orta tutamacı, `onGripHover`, `pickExpand`), `document.js` (`.vcad` için `groups`), `parser.worker.js` (DWG/DXF'ten grupları aktarır), `main.js` (komut satırı otomatik tamamlaması tam yazılmış eklenti komutunu — ör. `G` — çekirdek kısaltmaya çevirmez).

## Ne yapar
- **Çok işlevli tutamaçlar (LWPOLYLINE / 2B POLYLINE):** Seçili polyline'da köşe tutamaçlarına ek olarak her parçanın ortasında dikdörtgen bir tutamaç görünür. Tutamağın üzerinde kısa süre beklenince menü açılır:
  - Köşe: **Esnet / Köşe ekle / Köşe sil**. Parça ortası: **Esnet / Köşe ekle / Yaya dönüştür** (yay parçada **Doğruya dönüştür**).
  - Tutamacı sürüklemek her zaman "Esnet"tir. Düz parçanın orta tutamacı parçayı öteler (iki uç birlikte), yay parçanınki yayı yeni noktadan geçecek biçimde büker.
  - Nokta isteyen işlemlerde önizleme çizilir; OSNAP/ORTHO/POLAR ve komut satırına koordinat (`100,-50`, `@20<45`) çalışır. Hepsi Ctrl+Z ile geri alınır.
- **Hızlı Özellikler (QPROPS):** Seçim yapılınca imlece yakın, seçimi örtmeyen yere küçük bir panel açılır (başlıktan sürüklenir, × ile o seçim için kapanır). Katman ve renk her seçimde; türe göre: çizgi uzunluk/açı, daire yarıçap/çap/çevre/alan, yay yarıçap/yay boyu, polyline uzunluk/alan/kapalı/genişlik, yazı metin/yükseklik/açı, blok açı/ölçek. Değişiklikler `modifyIds` ile tek adımda geri alınabilir. Blok açısı/ölçeği değiştirilince öznitelikler (ATTRIB) ekleme noktası çevresinde blokla birlikte döner/ölçeklenir (dizi aralıkları korunur). Karma seçimde doğrusal nesnelerin (LINE, ARC, 2B polyline) **toplam uzunluğu** (kablo/hat metrajı için) ve kapalı nesnelerin (CIRCLE, kapalı 2B polyline) toplam alanı gösterilir; mm/cm çizimde m / m² karşılığı da yazılır. Spline uydurmalı POLYLINE2D'nin çerçeve kontrol noktaları (köşe bayrağı 16) çizimde olduğu gibi uzunluk/alan/köşe sayısına katılmaz.
- **GROUP / UNGROUP:** Adlandırılmış (veya adsız `*A1…`) gruplar belge düzeyindedir. Grup seçimi açıkken (PICKSTYLE=1, durum çubuğundaki **GRUP** düğmesi) üyeye tıklamak veya pencereyle yakalamak grubun görünür ve kilitsiz tüm üyelerini seçer; "seçilebilir" bayrağı kapalı grup genişletilmez. Pencere seçiminde genişletme tek geçişte yapılır (üyelik Set ile aranır; Node ölçümü: 100 000 nesne / 50 000 grup üyesi ≈20 ms — önceki nesne başına tarama 20 000 nesnede ≈1,5 s sürüyordu).

## Komutlar
| Komut | İş |
|---|---|
| `GROUP`, `G`, `GRUP`, `GRUPLA` | Seçimi gruplar (ad, açıklama, adsız, seçilebilir) |
| `UNGROUP`, `UG`, `GRUPCOZ` | Seçili nesnelerin gruplarını çözer; seçim yoksa grup yöneticisini açar |
| `GRUPLAR`, `GROUPMANAGER`, `CLASSICGROUP` | Grup listesi: seç, yeniden adlandır, seçilebilir, çöz |
| `PICKSTYLE`, `GRUPSECIM`, **Ctrl+Shift+A** | Grup seçimini aç/kapa |
| `QPROPS`, `QP`, `QUICKPROPERTIES`, `HIZLIOZ` | Hızlı Özellikler panelini aç/kapa (durum çubuğunda **H.ÖZ** düğmesi) |
| `QPMODE`, `QPLOCATION` | Sistem değişkenleri: panel kapalı/açık (0/1); panel imlecin yanında (0) ya da son yerinde (1) |

## Bağıntılar
- Bulge (DXF LWPOLYLINE grup kodu 42): `b = tan(θ/4)`, θ parçanın işaretli kapsam açısı (+ saat yönü tersi). Kiriş `c`, sehim `s = b·c/2`, yarıçap `r = c / (2·sin(θ/2))`, yay boyu `r·|θ|`.
- Üç noktadan yay (Yaya dönüştür / yay esnet): `|b| = cot(∠APB/2) = (|u||v| + u·v) / |u×v|`, `u = A−P`, `v = B−P`; P, A→B yönünün sağındaysa `b > 0`.
- Polyline alanı: Gauss (ayakkabı bağı) toplamı + her yay parçası için daire kesmesi `r²/2·(θ − sin θ)` (işaretli) — tam değer, ayrıklaştırma yok.
- QP daire alanı → yarıçap: `r = √(A/π)`; çevre → `r = C/(2π)`. Birim dönüşümü: 1 m = 1000 mm = 100 cm; 1 m² = 10⁶ mm² = 10⁴ cm².
- DXF 2004: `OBJECTS` altındaki `ACAD_GROUP` sözlüğüne `3 ad / 350 tutamaç` girdisi; `GROUP` nesnesi `AcDbGroup`: `300` açıklama, `70` adsız (1/0), `71` seçilebilir (1/0), `340` üye tutamaçları; üyelere `{ACAD_REACTORS 330 <grup>}` kalıcı reaktörü. ezdxf `recover` denetimi 0 hata / 0 düzeltme, `doc.groups` geri okuma test edilir (`tests/gripsqp-dxf.test.js`).

## Kabuller (bu projenin seçimi)
- Yay parçaya köşe eklenince ilk alt yay özgün başlangıç teğetini, ikinci alt yay bitiş teğetini korur (`b = tan(α/2)`, α teğet–alt kiriş açısı); nokta yayın üzerindeyse geometri birebir bölünür.
- Köşe silinince iki komşu parça aynı çembere ait yaylarsa tek yay (`θ = θ₁ + θ₂`) olur, aksi halde birleşen parça düz olur. Bu kuralların AutoCAD ile birebir aynı olduğu iddia edilmez.
- Açık polyline'ın son köşesinde "Köşe ekle" polyline'ı uzatır.
- Varsayılanlar: Hızlı Özellikler açık, grup seçimi açık (AutoCAD PICKSTYLE=1 varsayılanı). Tercihler tarayıcıda saklanır.

## Sınırlamalar
- AutoCAD'deki "sürüklerken Ctrl ile seçenek değiştirme" yoktur; seçenekler menüden seçilir. Çok işlevli menü yalnız eğri/spline uydurmasız LWPOLYLINE/2B POLYLINE içindir; 3B polyline, LINE, ARC klasik tutamaçla düzenlenir.
- `PICKSTYLE` burada değer sormayan bir aç/kapa düğmesidir: AutoCAD'deki 0–3 değerlerinden yalnız 0 (grup seçimi kapalı) / 1 (açık) karşılanır; ilişkisel tarama seçimi (2, 3) yoktur.
- Gruplar yalnız model alanındadır (paftada GROUP çalışmaz; DWG'deki pafta üyeleri atlanır). DXF R12 çıktısına grup yazılmaz (R12'de OBJECTS bölümü yoktur).
- COPY/ARRAY kopyaları otomatik adsız grup oluşturmaz; EXPLODE/JOIN gibi yeni kimlik üreten işlemlerin sonucu gruptan düşer. Silinen üye listede tutulur ama sayılmaz (geri alınınca döner); `.vcad`/DXF'e yalnız var olan üyeler yazılır.
- QP'de türe özgü alanlar yalnız seçimin tamamı aynı türdeyse gösterilir; biçim kodlu MTEXT metni salt okunur gösterilir.
- QP'deki açılar (çizgi, yazı, blok) dünya koordinat sistemine (WCS) göredir — etkin UCS'ye göre değildir (Özellikler paleti UCS'yi izler). Çizgi uzunluğu XY düzlemindedir (z farkı katılmaz).
- Kayan panel imlecin yanında açıldığı için yakındaki başka bir nesnenin üzerine gelebilir; başlıktan sürüklenir ya da × ile o seçim için kapatılır.
