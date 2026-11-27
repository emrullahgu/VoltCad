# Çok işlevli tutamaçlar, Hızlı Özellikler ve GROUP

**Dosyalar:** `src/gripedit.js` (polyline geometrisi), `src/qprops.js` (alan modeli), `src/groups.js` (grup tablosu, DXF okuma/yazma), `src/ext/gripsqp.js` (arayüz ve kayıtlar). Çekirdekte küçük kancalar: `editor.js` (parça orta tutamacı, `onGripHover`, `pickExpand`), `document.js` (`.vcad` için `groups`), `parser.worker.js` (DWG/DXF'ten grupları aktarır).

## Ne yapar
- **Çok işlevli tutamaçlar (LWPOLYLINE / 2B POLYLINE):** Seçili polyline'da köşe tutamaçlarına ek olarak her parçanın ortasında dikdörtgen bir tutamaç görünür. Tutamağın üzerinde kısa süre beklenince menü açılır:
  - Köşe: **Esnet / Köşe ekle / Köşe sil**. Parça ortası: **Esnet / Köşe ekle / Yaya dönüştür** (yay parçada **Doğruya dönüştür**).
  - Tutamacı sürüklemek her zaman "Esnet"tir. Düz parçanın orta tutamacı parçayı öteler (iki uç birlikte), yay parçanınki yayı yeni noktadan geçecek biçimde büker.
  - Nokta isteyen işlemlerde önizleme çizilir; OSNAP/ORTHO/POLAR ve komut satırına koordinat (`100,-50`, `@20<45`) çalışır. Hepsi Ctrl+Z ile geri alınır.
- **Hızlı Özellikler (QPROPS):** Seçim yapılınca imlece yakın, seçimi örtmeyen yere küçük bir panel açılır (başlıktan sürüklenir, × ile o seçim için kapanır). Katman ve renk her seçimde; türe göre: çizgi uzunluk/açı, daire yarıçap/çap/çevre/alan, yay yarıçap/yay boyu, polyline uzunluk/alan/kapalı/genişlik, yazı metin/yükseklik/açı, blok açı/ölçek. Değişiklikler `modifyIds` ile tek adımda geri alınabilir. Karma seçimde doğrusal nesnelerin **toplam uzunluğu** (kablo/hat metrajı için) ve kapalı nesnelerin toplam alanı gösterilir; mm/cm çizimde m / m² karşılığı da yazılır.
- **GROUP / UNGROUP:** Adlandırılmış (veya adsız `*A1…`) gruplar belge düzeyindedir. Grup seçimi açıkken (PICKSTYLE=1, durum çubuğunda **GRUP**) üyeye tıklamak veya pencereyle yakalamak grubun görünür ve kilitsiz tüm üyelerini seçer; "seçilebilir" bayrağı kapalı grup genişletilmez.

## Komutlar
| Komut | İş |
|---|---|
| `GROUP`, `GRUP`, `GRUPLA` | Seçimi gruplar (ad, açıklama, adsız, seçilebilir) |
| `UNGROUP`, `UG`, `GRUPCOZ` | Seçili nesnelerin gruplarını çözer; seçim yoksa grup yöneticisini açar |
| `GRUPLAR`, `GROUPMANAGER`, `CLASSICGROUP` | Grup listesi: seç, yeniden adlandır, seçilebilir, çöz |
| `PICKSTYLE`, `GRUPSECIM`, **Ctrl+Shift+A** | Grup seçimini aç/kapa |
| `QPROPS`, `QP`, `QPMODE`, `HIZLIOZ` | Hızlı Özellikler panelini aç/kapa (durum çubuğunda **H.ÖZ**) |

## Bağıntılar
- Bulge (DXF LWPOLYLINE grup kodu 42): `b = tan(θ/4)`, θ parçanın işaretli kapsam açısı (+ saat yönü tersi). Kiriş `c`, sehim `s = b·c/2`, yarıçap `r = c / (2·sin(θ/2))`, yay boyu `r·|θ|`.
- Üç noktadan yay (Yaya dönüştür / yay esnet): `|b| = cot(∠APB/2) = (|u||v| + u·v) / |u×v|`, `u = A−P`, `v = B−P`; P, A→B yönünün sağındaysa `b > 0`.
- Polyline alanı: Gauss (ayakkabı bağı) toplamı + her yay parçası için daire kesmesi `r²/2·(θ − sin θ)` (işaretli) — tam değer, ayrıklaştırma yok.
- QP daire alanı → yarıçap: `r = √(A/π)`; çevre → `r = C/(2π)`.
- DXF 2004: `OBJECTS` altındaki `ACAD_GROUP` sözlüğüne `3 ad / 350 tutamaç` girdisi; `GROUP` nesnesi `AcDbGroup`: `300` açıklama, `70` adsız (1/0), `71` seçilebilir (1/0), `340` üye tutamaçları; üyelere `{ACAD_REACTORS 330 <grup>}` kalıcı reaktörü. ezdxf `recover` denetimi 0 hata / 0 düzeltme, `doc.groups` geri okuma test edilir (`tests/gripsqp-dxf.test.js`).

## Kabuller (bu projenin seçimi)
- Yay parçaya köşe eklenince ilk alt yay özgün başlangıç teğetini, ikinci alt yay bitiş teğetini korur (`b = tan(α/2)`, α teğet–alt kiriş açısı); nokta yayın üzerindeyse geometri birebir bölünür.
- Köşe silinince iki komşu parça aynı çembere ait yaylarsa tek yay (`θ = θ₁ + θ₂`) olur, aksi halde birleşen parça düz olur. Bu kuralların AutoCAD ile birebir aynı olduğu iddia edilmez.
- Açık polyline'ın son köşesinde "Köşe ekle" polyline'ı uzatır.
- Varsayılanlar: Hızlı Özellikler açık, grup seçimi açık (AutoCAD PICKSTYLE=1 varsayılanı). Tercihler tarayıcıda saklanır.

## Sınırlamalar
- AutoCAD'deki "sürüklerken Ctrl ile seçenek değiştirme" yoktur; seçenekler menüden seçilir. Çok işlevli menü yalnız eğri/spline uydurmasız LWPOLYLINE/2B POLYLINE içindir; 3B polyline, LINE, ARC klasik tutamaçla düzenlenir.
- Gruplar yalnız model alanındadır (paftada GROUP çalışmaz; DWG'deki pafta üyeleri atlanır). DXF R12 çıktısına grup yazılmaz (R12'de OBJECTS bölümü yoktur).
- COPY/ARRAY kopyaları otomatik adsız grup oluşturmaz; EXPLODE/JOIN gibi yeni kimlik üreten işlemlerin sonucu gruptan düşer. Silinen üye listede tutulur ama sayılmaz (geri alınınca döner); `.vcad`/DXF'e yalnız var olan üyeler yazılır.
- QP'de türe özgü alanlar yalnız seçimin tamamı aynı türdeyse gösterilir; biçim kodlu MTEXT metni salt okunur gösterilir.
