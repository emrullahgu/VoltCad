# Görünüm küpü (ViewCube)

**Dosyalar:** `src/viewcube.js` (saf hesap: hedef → kamera yönü, kamera tabanı, küp izdüşümü, isabet testi, pusula, yörünge ara değerlemesi, tema renkleri), `src/ext/viewcube.js` (çizim, fare/dokunmatik, menü, `NAVVCUBE` komutu), `tests/viewcube.test.js`, `tests/viewcube-ext.test.js` (eklenti regresyonları: sahte DOM). <!-- geliştirici -->Çekirdekte küçük kanca: `src/ext-api.js` → `registerView3DAddon` (3B görüntüleyiciye genel eklenti noktası) ve `src/view3d.js` içinde bu eklentilerin `onBuild / afterRender / sync / dispose` çağrıları. 2B görünüm değişmez.<!-- /geliştirici -->

## Ne yapar
3B görünümün (3B düğmesi, `VSCURRENT`) sağ üst köşesinde, kameraya göre dönen bir küp gösterilir. Yüzlerde Türkçe etiketler vardır: **ÜST, ALT, ÖN, ARKA, SAĞ, SOL**.

- **Yüze tıklama:** o yönden dik bakış (ÜST: kuzey yukarıda; ALT: önden aşağı devrilmiş, −Y yukarıda).
- **Kenara tıklama** (12 kenar, ör. ÜST-ÖN, ÖN-SAĞ): iki yüzün ortasından 45° bakış.
- **Köşeye tıklama** (8 köşe): izometrik bakış — ÜST-ÖN-SOL = GB izometrik, ÜST-ÖN-SAĞ = GD, ÜST-ARKA-SAĞ = KD, ÜST-ARKA-SOL = KB; alt köşeler alttan izometrik.
- **Oklar:** küp bir yüzden tam karşıdan görülürken dört kenarda üçgen ok çıkar; tıklanan ok o yöndeki komşu yüze döndürür (ör. ÖN görünümünde yukarı ok → ÜST).
- **Sürükleme:** küp üzerinde sol tuşla sürüklemek görünümü serbest döndürür (sağa sürükleme modeli sağa çevirir; yükseklik açısı ±89,94° ile sınırlı).
- **Pusula:** küp tabanının altındaki halka ve **K / D / G / B** (Kuzey +Y, Doğu +X, Güney −Y, Batı −X). Harfe tıklamak o yönden bakar, mevcut yükseklik açısını korur (üstten bakışta görünümü kuzeye/doğuya… çevirir).
- **Ana görünüm (⌂ düğmesi):** varsayılan GB izometrik + tüm modeli sığdırma (araç çubuğundaki "İzometrik" ile aynı). Menüden **Geçerli görünümü ana görünüm yap** ile o anki yön, hedef ve görünen yükseklik ana görünüm olur; **Ana görünümü sıfırla** varsayılana döner.
- **Menü (▾ düğmesi veya küpe sağ tık):** Ana görünüme git / Geçerli görünümü ana görünüm yap / Ana görünümü sıfırla; Perspektif ↔ Dik (paralel) izdüşüm; Pusulayı göster; Boyut: Küçük (96 px) / Orta (120 px) / Büyük (150 px); Görünüm küpünü gizle. Esc veya dışarı tıklama menüyü kapatır. Menü açılınca odak ilk öğeye geçer; küp düğmelerinde Enter/Boşluk yalnız o düğmeyi tetikler (2B çizimde son komut yinelenmez), menü kapanınca odak önceki öğeye (ör. komut satırı) döner. ⌂ ve ▾ fareyle tıklanınca odak almaz.
- **Vurgu:** fareyle üzerine gelinen yüz/kenar/köşe mavi vurgulanır (köşe/kenar komşu yüzlerin hepsinde), ipucunda adı yazar (ör. "ÜST-ÖN-SOL köşe — GB izometrik"). Kamera bir hedefe tam bakıyorsa o yüzün etiketi vurgu renginde görünür.
- **Tema:** küp renkleri 3B görünümün arka planına göre (koyu #1b1f24 / açık #f4f6f8, göreli parlaklık < 0,5 ise koyu) seçilir; menü de aynı temayı kullanır. Etiketler yüksek DPI ekranlarda `devicePixelRatio` ile keskin çizilir.

## Komutlar
| Komut | İş |
|---|---|
| `NAVVCUBE`, `VIEWCUBE`, `GORUNUMKUPU`, `GÖRÜNÜMKÜPÜ`, `GKUP` | Görünüm küpü ayarları |
| `A` (`AÇ`, `ON`) | Küpü göster |
| `K` (`KAPAT`, `OFF`) | Küpü gizle |
| `P` | Pusulayı aç/kapa |
| `B` (veya `KÜÇÜK` / `ORTA` / `BÜYÜK`, `B1`–`B3`) | Boyut (B: sıradakine geç) |
| `H` | Ana görünüme git (3B görünüm kapalıysa açar) |
| `G` | Geçerli görünümü ana görünüm yap (3B görünüm kapalıysa açar; açıksa model yeniden kurulmaz, kamera korunur) |

**Görünüm → 3B görünüm** menüsünde "3B: Görünüm küpü" girdisi vardır. Açık/kapalı, pusula ve boyut tercihleri tarayıcıda (`localStorage`, anahtar `voltcad.viewcube`) saklanır (AutoCAD `NAVVCUBEDISPLAY` / `NAVVCUBESIZE` karşılığı).

## Bağıntılar ve algoritma
- **Yönler (dünya Z yukarı, AutoCAD ile aynı):** hedef işaret üçlüsü `s = (sx, sy, sz)`, her biri −1/0/1 (26 hedef: 6 yüz, 12 kenar, 8 köşe). Kamera yönü (hedef noktadan kameraya) `d = s / |s|`. <!-- geliştirici -->Tam üst/alt görünümde `d = normalize(0, −10⁻⁴, ±1)`: OrbitControls kutupta azimutu kaybetmez, `view3d.js` "Üst" düğmesiyle aynı sonucu verir.<!-- /geliştirici -->
- **Kamera tabanı** (three.js `lookAt` ile aynı, testte karşılaştırılır): `z = d`, `x = normalize(up × z)`, `y = z × x`, `up = +Z`.
- **Küp izdüşümü (dik):** küp yarı kenarı `h = 0,24·boyut`; dünya noktası `p` → ekran `(cx + h·p·x, cy − h·p·y)`. Yüz görünür ⇔ `n·z > 10⁻³`. Her yüz `[−1, −0,6, 0,6, 1]` bantlarıyla 3×3 hücreye bölünür; hücre (i, j) hedefi `s = n + (i−1)·r + (j−1)·d_yazı`. Böylece bir köşe hücresi hangi yüzde tıklanırsa tıklansın aynı köşe hedefini verir. Görünür yüzler dışbükey küpte örtüşmediğinden isabet testi tek çokgen-içi-nokta (çift-tek kuralı) sınamasıdır.
- **Etiket yönü:** her yüz için yazı sağı `r` ve yazı aşağısı `d_yazı`, `r × d_yazı = −n` olacak biçimde seçilir; dik izdüşümde düzlemsel yüzün görüntüsü afin olduğundan etiket `setTransform(r·x, −r·y, d·x, −d·y, merkez)` ile yüz düzlemine tam oturur ve hiçbir bakışta ayna görüntüsü olmaz (determinant `= n·z > 0`).
- **Yumuşak geçiş:** yön, OrbitControls'ün modeliyle (Z yukarı, yuvarlanma yok) uyumlu olarak azimut/yükseklik uzayında ara değerlenir: `az = atan2(dy, dx)` en kısa yoldan (±π sarması), `el = asin(dz)` doğrusal; kutuptaki uçta azimut karşı uçtan alınır. Hedef noktası doğrusal, uzaklık ve dik izdüşüm zoom'u geometrik (`a·(b/a)^t`) ara değerlenir. Zaman eğrisi kübik giriş-çıkış; süre `220 + 380·θ/π` ms (θ dönme açısı, 220–600 ms). İşletim sisteminde "hareketi azalt" açıksa geçiş anında yapılır.
- **Geçişin kesilmesi:** kullanıcı ana görünümde sürüklemeye/tekerle yakınlaştırmaya başlarsa (OrbitControls `start`), araç çubuğundan hazır görünüm seçilirse ya da izdüşüm değişirse (kamera konumu son karede yazılandan farklıysa) geçiş bırakılır; kamera hiçbir zaman "geri çekilmez".
- <!-- geliştirici -->**Ana görünüm:** `view3d.js` `view('iso')` bağıntısı: sığdırma kutusu (aykırı değer dışlamalı XY sınırları + tüm Z) merkezi hedef, uzaklık = köşegen × 1,1, yön `normalize(−1, −1, 0,9)`, dik izdüşüm yüksekliği = uzaklık · 2·tan(22,5°).<!-- /geliştirici --> Geçiş sonunda `view('iso')` çağrılarak yakın/uzak kırpma düzlemleri de kesinleştirilir. Kullanıcı ana görünümü "görünen yükseklik" olarak saklanır (perspektifte `uzaklık·2·tan(FOV/2)`, dikte `orthoH/zoom`), bu yüzden kaydedildiği izdüşümden farklı izdüşümde de aynı ölçekle açılır.

## Kaynak
<!-- geliştirici -->three.js `examples/jsm/helpers/ViewHelper.js` (MIT) fikrinden esinlenilmiştir; kod bağımsız yazılmıştır.<!-- /geliştirici --> ViewHelper Y-yukarı eksen küreleri ve kuaterniyon slerp kullanır; VoltCAD Z-yukarı çalıştığından ve OrbitControls kamera yuvarlanmasına izin vermediğinden küp, 2B canvas üzerinde dik izdüşümle çizilir ve geçiş azimut/yükseklik uzayında yapılır (ek WebGL bağlamı gerekmez, kesit düzlemi küpü etkilemez).

## Sınırlamalar
- Kamera yuvarlanması (roll) yoktur: AutoCAD ViewCube'un yüz görünümündeki 90° döndürme okları bulunmaz; yukarı yön her zaman +Z'dir (ÜST/ALT görünümde kuzey/güney yukarıda).
- Küp WCS'ye göre yönlenir; UCS'ye göre yönlendirme yoktur (VoltCAD'de 3B UCS yok).
- Kullanıcı ana görünümü yalnız oturum boyunca ve çizim adına göre saklanır (çizim dosyasına yazılmaz). Yüz/kenar/köşe tıklaması hedef noktayı ve uzaklığı korur; tümünü sığdırmak için ⌂ veya araç çubuğu kullanılır (AutoCAD "görünüm değişince sığdır" seçeneği yoktur).
- Pusula halkası küp tabanının altında sabit bir düzlemdedir; yatay bakışta düz bir çizgiye dönüşür (harfler yine tıklanabilir). Harf merkezleri pencereye kırpılır (`[r, boyut − r]`, r = isabet yarıçapı): alttan bakışta harfler kenara yaslanır ama kesilmez; bu bakışlarda halkadaki gerçek konumlarından birkaç piksel içeride görünebilir.
