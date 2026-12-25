# Nesne seçimi: PICKADD, pencere, kement, seçim seçenekleri, seçim döngüsü (Ü3.1, Ü3.2)

**Dosyalar:** `src/selection.js` (tık, pencere, kement ve sistem değişkenleri), `src/selectobj.js` (`Nesneleri seçin` oturumu ve seçenekleri), `src/selectgeom.js` (çokgen ve çit geometrisi), `src/editor.js` (işaretçi olayları, `run`, `cancel`, `enter`), `src/ext/selection.js` (liste kutusu, durum düğmesi, kısayollar). Testler: `tests/u3-secim.test.js`, `tests/u3-nesnesec.test.js`, `tests/u3-nesnesec-fix.test.js`.

## Ne yapar
Nesneler AutoCAD'deki gibi seçilir. Aynı kurallar komuttan önce (isim-fiil) ve komutun `Nesneleri seçin` isteminde (fiil-isim) geçerlidir.

| İşlem | Sonuç |
|---|---|
| Nesneye tık | Seçime **eklenir**; önceki seçim kalır |
| Shift + tık | Seçimden çıkarılır |
| Boş yere tık, sonra ikinci tık | Seçim penceresi (basılı tutmak gerekmez) |
| Boş yerden basılı sürükleme | **Kement**: serbest çizilen alan (aşağıda) |
| Soldan sağa pencere (mavi, düz çizgi) | Yalnız **tümü içeride** kalan nesneler |
| Sağdan sola pencere (yeşil, kesikli) | İçerideki ve **değen** nesneler |
| Shift + pencere | Penceredekiler seçimden çıkarılır |
| Ctrl+A | Görünen ve kilitli olmayan bütün nesneler |
| Esc | Açık pencereyi bırakır; pencere yoksa seçimi temizler. Komut sırasında komutu iptal eder |

Pencerenin ilk köşesi çizim koordinatındadır: pencere açıkken yakınlaştırmak ve kaydırmak onu bozmaz; şeffaf `'ZOOM` ve `'PAN` bitince de pencere kaldığı yerden sürer. Karşı köşe komut satırına da yazılabilir (`100,50` ya da ilk köşeye göre `@200,100`). Enter ve sağ tık açık pencereyi seçim yapmadan bırakır.

`Nesneleri seçin` isteminde tutamaçlar gizlenir; tutamacın üzerine tıklamak nesneyi seçer. Resim (altlık) yalnız **çerçevesinden** seçilir; resmin içine tıklamak pencere başlatır. Çift tık resmi yine açar.

### Kement
Boş yerde sol tuşa basıp sürükleyince imlecin izlediği yol bir kement çizer. Tuş bırakılınca seçim yapılır.

- **Sağa** başlarsa pencere kementi: yalnız tümü içeride kalanlar. **Sola** başlarsa kesişen kement: içeridekiler ve değenler. Yön, imleç 12 piksel uzaklaşınca kesinleşir.
- Sürüklerken **Boşluk** türü değiştirir: Pencere → Kesişen → Çit. Çit, çizilen yolun kestiği nesneleri seçer.
- Shift ile çizilen kement seçimden çıkarır. Esc kementi bırakır.
- Dikdörtgeni sürükleyerek çizmek için `PICKAUTO` 1 ya da `PICKDRAG` 1 yapın.

### Nesneleri seçin isteminin seçenekleri
Nesne isteyen her komut (TAŞI, KOPYALA, SİL…), LISP `(ssget)` ve `YAKINLAŞTIR` Nesne aynı istemi kullanır. Seçenekler istemde yazmaz; `?` ya da geçersiz bir girdi listeyi gösterir. Dokunmatik ekranda çip olarak görünürler. AutoCAD harfleri her dilde geçerlidir: `P` Önceki'dir, Pencere için `W` ya da `PE` yazın.

| AutoCAD | Türkçe | Ne yapar |
|---|---|---|
| `W` Window | `PE` Pencere | İki köşe; yön önemsiz, tümü içeridekiler |
| `C` Crossing | `K` Kesişen | İki köşe; yön önemsiz, değenler de |
| `BOX` | `KU` Kutu | İki köşe; soldan sağa pencere, sağdan sola kesişen |
| `L` Last | `S` Son | En son oluşturulan görünür nesne; çizim sırası (DRAWORDER) sonucu değiştirmez; ÖTELE, KIRP, DİZİ gibi komutların ürettikleri de sayılır |
| `P` Previous | `Ö` Önceki | Önceki komutun seçimi (aynı uzayda) |
| `ALL` | `T` Tümü | Donuk ve kilitli katmanlar ile `HIDEOBJECTS` / `ISOLATEOBJECTS` komutlarının gizledikleri dışında her şey; **kapalı katmandakiler dahil** |
| `F` Fence | `Ç` Çit | Noktalarla çizilen açık çizginin kestikleri |
| `WP` WPolygon | `PÇ` PÇokgen | Çokgenin tümüyle içindekiler |
| `CP` CPolygon | `KÇ` KÇokgen | Çokgenin içindekiler ve değenler |
| `G` Group | `G` Grup | Adı yazılan grubun üyeleri |
| `R` Remove / `A` Add | `ÇI` Çıkar / `E` Ekle | Sonraki seçimler çıkarılır / yeniden eklenir |
| `M` Multiple | `ÇO` Çoklu | Tıklanan nesneler Enter'a kadar vurgulanmaz, sonra topluca seçilir |
| `U` Undo | `GE` Geri al | Son seçim adımını geri alır |
| `SI` SIngle | `TE` Tek | İlk seçimde istem kendiliğinden biter |
| `AU` AUto | `OT` Otomatik | Olağan seçim (varsayılan) |
| `SU` SUbobject / `O` Object | `AL` Alt nesne / `N` Nesne | Alt nesne seçimi henüz yok; ileti gösterilir |

- Çit ve çokgende `U` son noktayı siler, Enter bitirir. Çokgenin kenarları kesişemez.
- Örtük pencerenin karşı köşe isteminde `F`, `WP`, `CP` yazılabilir: ilk köşe ilk nokta olur. Bu, komut yokken de çalışır.
- `W`, `C` ve `BOX` penceresi iki tıkla ya da basılı sürükleyerek çizilir (`PICKDRAG` 2). `PICKDRAG` 1'de yalnız sürüklenir, 0'da yalnız iki tıkla çizilir.
- Shift ile açılan pencere çite ya da çokgene çevrilince de seçimden çıkarır.
- Şeffaf komutlar (`'Z`, `'P`) çit ve çokgen çizilirken de çalışır, komut yokken başlatılanlarda da; noktalar korunur.
- Yazılan koordinat o noktaya tıklamakla aynıdır.
- Her seçimden sonra sonuç komut satırı geçmişine yazılır: `3 bulundu`, `1 bulundu, toplam 4`, `1 bulundu (1 yinelenen), toplam 4`, `1 bulundu, 1 çıkarıldı, toplam 3`.
- Enter, Boşluk ve sağ tık seçimi bitirir. Çit, çokgen ya da pencere açıkken önce onu bitirir.
- Seçim isteminde yazılan komut adı komutu başlatmaz. Önce Esc'e basın.

Betiklerde (`.scr`) ve LISP `(command …)` çağrılarında aynı seçenekler geçerlidir. `(ssget)` ayrıca `"F"`, `"WP"` ve `"CP"` kiplerini nokta listesiyle alır.

### Önce seç, sonra komut (PICKFIRST)
`PICKFIRST` 1 iken seçim yapılmışsa TAŞI, KOPYALA, SİL gibi komutlar nesneleri yeniden sormaz. 0 iken ön seçim bırakılır ve komut nesneleri sorar. Ön seçimi kullanmayan komutlar (ÇİZGİ, DAİRE, YAZI, ÖTELE, YUVARLA, PAH, KOPAR, ölçü komutları, DIST…) başlayınca seçim bırakılır. Eklenti komutları ön seçimi kendileri okuyabildiği için bu liste (`src/selection.js`, `DROPS_PICKSET`) açıktır.

Seçimi kullanan komut bitince seçim **bırakılır**: sonraki tık yeni bir küme başlatır, Enter ile yinelenen TAŞI nesneleri yeniden sorar. Komut sürerken araç çubuğundan başka komut başlatmak da seçimi bırakır. LISP `(ssget)` ve benzeri istemlerin her biri yeni küme kurar; komuttan önce yapılmış seçim, `PICKFIRST` 1 iken yalnız ilk isteme girer.

**ESNET** (STRETCH) de ön seçimi kullanır: sağdan sola pencereyle seçilen nesnenin o penceredeki uçları esnetilir; tek tek seçilen nesne bütün olarak taşınır. İkisi aynı seçimde karışık olabilir. Seçimden çıkan nesnenin penceresi unutulur. Ön seçim yoksa ya da pencereden sonra çizim değiştiyse ESNET `Nesneleri seçin` istemiyle başlar; bütün seçenekler geçerlidir: `C` ve `CP` (ya da sağdan sola pencere, kesişen kement) uçları esnetir, öteki yollarla seçilenler bütün taşınır. Aynı nesneyi iki kesişen pencere alırsa sonuncusu geçerlidir. Betikte AutoCAD sözdizimi kullanılır: `_STRETCH _C 0,0 50,50` + Enter + baz noktası + hedef. MLINE'ın yalnız penceredeki köşeleri kayar. XLINE ve RAY pencereyle seçilmez.

### Seçim döngüsü
Üst üste binen nesnelerden alttakini seçmenin iki yolu vardır:

- **Liste kutusu:** durum çubuğundaki **DÖNGÜ** düğmesi, `Ctrl+W` ya da `SELECTIONCYCLING` 2. Tıklanınca nesnelerin türü ve katmanı listelenir; satırın üzerine gelince nesne çizimde vurgulanır. İmleç birden çok nesnenin üzerindeyken yanında iki kare simgesi görünür.
- **Shift+Boşluk:** döngü kapalıyken de çalışır. Her basışta sıradaki nesne vurgulanır; tık vurgulananı seçer.

`SELECTIONCYCLING` 1 liste göstermez; aynı yere yeniden tıklamak sıradaki nesneye geçer.

## Sistem değişkenleri
Hepsi kullanıcı tercihidir ve kalıcıdır. Adı komut satırına yazılarak değiştirilir.

| Değişken | Varsayılan | Değerler |
|---|---|---|
| `PICKADD` | 2 | 0: yeni seçim eskisinin yerine geçer, Shift ekler · 1, 2: seçim eklenir, Shift çıkarır |
| `PICKFIRST` | 1 | 0 kapalı · 1 açık |
| `PICKAUTO` | 5 | 1: boş yere tıklayınca pencere · 2: nesne üzerinden sürükleyince de pencere · 4: sürükleyince kement (`PICKDRAG` 2 iken) |
| `PICKDRAG` | 2 | 0: yalnız iki tık · 1: yalnız sürükleme · 2: ikisi |
| `SELECTIONPREVIEW` | 3 | 1: komut yokken vurgula · 2: nesne seçimi istenirken vurgula |
| `SELECTIONCYCLING` | -2 | 0 kapalı · 1 yeniden tık · 2 liste; eksi değer geçici kapalı |
| `SELECTIONAREA`, `SELECTIONAREAOPACITY` | 1, 25 | Pencere dolgusu ve opaklığı (%) |
| `WINDOWAREACOLOR`, `CROSSINGAREACOLOR` | 150, 100 | Pencere renkleri (ACI) |

## Dokunmatik
Dokunmatikte Shift ve sürükleme penceresi yoktur (tek parmak kaydırır). Boşta dokunuş seçimi değiştirir, boş yere dokunmak temizler, uzun basış ekler/çıkarır. `Nesneleri seçin` isteminde dokunuşlar birikir.

## r6 eklentileri
- `SELECT` (`SEC`): nesneleri seçip Önceki (P) kümesi yapar. `PICKADD` 2 iken seçim komuttan sonra kalır, 0/1 iken bırakılır.
- Pencere / kesişen kutu çizilirken seçilecek nesneler vurgulanır (`SELECTIONPREVIEW`; 20 000 nesneden büyük çizimde kapalı, en çok 1000 nesne). Grup seçimi açıkken imleç altındaki nesnenin grubu bütün vurgulanır.
- Üst üste nesnelerde dolu tarama ve altlıklar da seçim döngüsünün adayıdır.
- `L` (Son): en yeni nesne kilitli katmandaysa ondan önceki seçilebilir nesne alınır ve bu komut satırında söylenir (tek nesne isteminde ve betikte de). `ALL`, Önceki ve Grup kilitli katmanda kalan nesne sayısını yazar. Makroda `ALL` istemdekiyle aynı kümeyi seçer: kilitli ve donuk katmandakiler girmez.
- Kesişen kutu görünen geometriye bakar: yazıda sınır kutusu değil dönük yazı çerçevesi, dolguda iç alan (adalar boş), kapalı katmandaki ilkeller sayılmaz. Çokgen/çit seçimi de atladığı kilitli nesneleri söyler.
- Tek nesne isteyen komutta (OFSET, KIRP, YUVARLA…) yakalama ve izleme tıklamayı kaydırmaz (bkz. `osnap.md`).

## Sınırlar
- Diyalog açan seçim komutları (dikdörtgen dizi, bölge ve katı işlemleri gibi eklentiler) bitince seçimi kendileri yönetir; çoğu sonucu seçili bırakır.
- ÖZELLİK EŞLE hedefleri ve -OVERKILL (Ü3.4), KIRP/UZAT kenarları (Ü1.10) kendi seçim istemlerini kullanmayı sürdürür; yukarıdaki seçenekler onlarda yoktur.
- Bu sürümden önce kaydedilmiş ESNET makroları (ACTRECORD) pencereyi `C` olmadan iki nokta olarak verir; yeniden kaydedilmeli ya da betiğe `C` ve pencereden sonra boş satır eklenmelidir.
- Kementin tek tek nesne vurgusu yoktur; seçilenler tuş bırakılınca görünür. Uzun basışla (dokunmatik) yapılan ekleme `U` ile geri alınmaz.
- Kilitli katmandaki nesneler seçilmez (AutoCAD seçer, düzenlemede ayıklar). Üzerine gelince asma kilit simgesi çıkar; tıklayınca ya da seçim isteminde pencereyle seçilince "n nesne kilitli katmanda" yazılır.
- Tarayıcı sekmesinde `Ctrl+W` sekmeyi kapatır; orada durum çubuğu düğmesini kullanın.
