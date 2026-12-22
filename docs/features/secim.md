# Nesne seçimi: PICKADD, pencere, önizleme, seçim döngüsü (Ü3.1)

**Dosyalar:** `src/selection.js` (mantık ve sistem değişkenleri), `src/editor.js` (işaretçi olayları, `run`, `cancel`, `enter`), `src/ext/selection.js` (liste kutusu, durum düğmesi, kısayollar). Testler: `tests/u3-secim.test.js`.

## Ne yapar
Nesneler AutoCAD'deki gibi seçilir. Aynı kurallar komuttan önce (isim-fiil) ve komutun `Nesneleri seçin` isteminde (fiil-isim) geçerlidir.

| İşlem | Sonuç |
|---|---|
| Nesneye tık | Seçime **eklenir**; önceki seçim kalır |
| Shift + tık | Seçimden çıkarılır |
| Boş yere tık, sonra ikinci tık | Seçim penceresi (basılı tutmak gerekmez) |
| Boş yerden basılı sürükleme | Aynı pencere |
| Soldan sağa pencere (mavi, düz çizgi) | Yalnız **tümü içeride** kalan nesneler |
| Sağdan sola pencere (yeşil, kesikli) | İçerideki ve **değen** nesneler |
| Shift + pencere | Penceredekiler seçimden çıkarılır |
| Ctrl+A | Görünen ve kilitli olmayan bütün nesneler |
| Esc | Açık pencereyi bırakır; pencere yoksa seçimi temizler. Komut sırasında komutu iptal eder |

Pencerenin ilk köşesi çizim koordinatındadır: pencere açıkken yakınlaştırmak ve kaydırmak onu bozmaz; şeffaf `'ZOOM` ve `'PAN` bitince de pencere kaldığı yerden sürer. Karşı köşe komut satırına da yazılabilir (`100,50` ya da ilk köşeye göre `@200,100`). Enter ve sağ tık açık pencereyi seçim yapmadan bırakır.

`Nesneleri seçin` isteminde tutamaçlar gizlenir; tutamacın üzerine tıklamak nesneyi seçer. Resim (altlık) yalnız **çerçevesinden** seçilir; resmin içine tıklamak pencere başlatır. Çift tık resmi yine açar.

### Önce seç, sonra komut (PICKFIRST)
`PICKFIRST` 1 iken seçim yapılmışsa TAŞI, KOPYALA, SİL gibi komutlar nesneleri yeniden sormaz. 0 iken ön seçim bırakılır ve komut nesneleri sorar. Ön seçimi kullanmayan komutlar (ÇİZGİ, DAİRE, YAZI, ÖTELE, YUVARLA, PAH, KOPAR, ölçü komutları, DIST…) başlayınca seçim bırakılır. Eklenti komutları ön seçimi kendileri okuyabildiği için bu liste (`src/selection.js`, `DROPS_PICKSET`) açıktır.

Seçimi kullanan komut bitince seçim **bırakılır**: sonraki tık yeni bir küme başlatır, Enter ile yinelenen TAŞI nesneleri yeniden sorar. Komut sürerken araç çubuğundan başka komut başlatmak da seçimi bırakır. LISP `(ssget)` ve benzeri istemlerin her biri yeni küme kurar; komuttan önce yapılmış seçim, `PICKFIRST` 1 iken yalnız ilk isteme girer.

**ESNET** (STRETCH) de ön seçimi kullanır: sağdan sola pencereyle seçilen nesnenin o penceredeki uçları esnetilir; tek tek seçilen nesne bütün olarak taşınır. İkisi aynı seçimde karışık olabilir. Seçimden çıkan nesnenin penceresi unutulur. Pencereden sonra çizim değiştiyse ESNET pencereyi yeniden sorar.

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
| `PICKAUTO` | 5 | 1: boş yere tıklayınca pencere · 2: nesne üzerinden sürükleyince de pencere · 4: kement |
| `PICKDRAG` | 2 | 0: yalnız iki tık · 1: yalnız sürükleme · 2: ikisi |
| `SELECTIONPREVIEW` | 3 | 1: komut yokken vurgula · 2: nesne seçimi istenirken vurgula |
| `SELECTIONCYCLING` | -2 | 0 kapalı · 1 yeniden tık · 2 liste; eksi değer geçici kapalı |
| `SELECTIONAREA`, `SELECTIONAREAOPACITY` | 1, 25 | Pencere dolgusu ve opaklığı (%) |
| `WINDOWAREACOLOR`, `CROSSINGAREACOLOR` | 150, 100 | Pencere renkleri (ACI) |

## Dokunmatik
Dokunmatikte Shift ve sürükleme penceresi yoktur (tek parmak kaydırır). Boşta dokunuş seçimi değiştirir, boş yere dokunmak temizler, uzun basış ekler/çıkarır. `Nesneleri seçin` isteminde dokunuşlar birikir.

## Sınırlar
- Diyalog açan seçim komutları (dikdörtgen dizi, bölge ve katı işlemleri gibi eklentiler) bitince seçimi kendileri yönetir; çoğu sonucu seçili bırakır.
- Kement seçimi henüz yok; `PICKAUTO` 4 biti saklanır, sürükleme dikdörtgen çizer.
- Seçim isteminde `P`, `L`, `F`, `WP`, `CP`, `R`, `A`, `U` seçenekleri ve "n bulundu" iletileri henüz yok. `PICKADD` 2, 1 gibi davranır (fark yalnız henüz olmayan SELECT komutundadır).
- Kilitli katmandaki nesneler seçilmez (AutoCAD seçer, düzenlemede ayıklar).
- Tarayıcı sekmesinde `Ctrl+W` sekmeyi kapatır; orada durum çubuğu düğmesini kullanın.
