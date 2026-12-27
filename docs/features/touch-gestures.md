# Dokunmatik jestler (çift dokunma, uzun bas, büyüteç, kalem)

Dalga 4, birim `dokunmatik-jest` (4B). [Dokunmatik kabuğun](touch-shell.md) üstüne çizim alanında parmak ve kalem jestlerini ekler. Fare ile çalışma değişmez: süzgeç fare olaylarına hiç dokunmaz.

## Jestler

| Jest | Araç yokken | Araç (komut) etkinken |
|---|---|---|
| Tek dokunma | Seçer (eskisi gibi) | Nokta koyar (eskisi gibi) |
| Tek parmakla sürükleme | Kaydırır (eskisi gibi) | Kaydırır (eskisi gibi) |
| İki parmak kıstırma | Yakınlaştırır / kaydırır (eskisi gibi) | Aynı |
| **Çift dokunma** | Nesnede: düzenleme diyaloğu. Boş alanda: sığdır (`VCTOUCHDTAP`). | Eylem yok (her dokunma nokta koyar) |
| **Uzun bas** (500 ms, 8 px'ten az kayma) | Nesnede: seçime ekler ya da seçimden çıkarır (Shift+tık karşılığı). Boş alanda: inceleme büyüteci. | **Büyüteç**: parmak gezdikçe imleç ve nesne yakalama izler, parmak kalkınca yakalanan nokta konur. |
| **İki parmakla dokunma** | Geri al (`VCTOUCHMULTI`); salt okunur inceleme modunda ve web görüntüleyicide eylem yok, geri al / yinele düğmeleri de gizli | Eylem yok (geri al aracı iptal ederdi) |
| **Üç parmakla dokunma** | Yinele (`VCTOUCHMULTI`) | Eylem yok |

Uzun bas anında cihaz destekliyorsa kısa bir titreşim verilir (`navigator.vibrate`).
Ekran döndüğünde süren dokunuş ve büyüteç iptal edilir. Ölçüm komutu yeni dokunuşu bekler.

### Büyüteç

Parmak noktayı örttüğü için büyüteç parmağın altındaki bölgeyi 2,5 kat büyütüp parmağın üstünde gösterir. Üstte yer yoksa parmağın yanına geçer. Büyütecin tam ortası, parmak kalkınca konacak noktadır. Nesne yakalama (OSNAP) varsa yakalanan nokta ortadadır ve artı işareti sarı olur.

- Nokta **parmak kalkınca** konur (WCAG 2.2 2.5.2 İşaretçi iptali).
- İptal yolları: parmağı çizim alanının dışına çıkarıp kaldırmak, ikinci parmakla dokunmak ya da Esc. İptalde nokta konmaz Esc yalnız büyüteci iptal eder; etkin komut (LINE vb.) sürer.
- Uzun bas zamanlayıcısı geç kalırsa (ör. büyük çizim yeniden çizilirken) ve parmak 500 ms sonra kalkarsa büyüteç açılmaz; araçta yakalanan nokta kalkışta doğrudan konur, seçimde nesne eklenir / çıkarılır.
- Seçimde (araç yokken) editör parmağı kaydırmaya çevirdiyse (> 6 px) uzun bas eylemi yapılmaz.
- Uzun bas istemeyenler için `BUYUTEC` komutu (ya da büyüteç düğmesi) büyüteci araçtayken **her dokunuşta** açar. Zamanlama gerekmez.

### Kalem ve parmak ayrımı

Kalem (`pointerType: "pen"`) editörde fare gibi işlenir: kesin nokta koyar, ekranın üstünde gezinirken imleci gösterir. Kalem bir kez kullanıldıktan sonra (`VCTOUCHPEN` = 1):

- Parmak yalnız gezinir: kaydırma, kıstırma, çift dokunma (sığdır), çok parmakla dokunma. Parmak dokunuşu nokta koymaz, nesne seçmez.
- **Avuç reddi**: kalem ekrana değerken ve kalktıktan sonraki 300 ms içinde gelen parmak dokunuşları yok sayılır. Kalem değdiğinde süren bir parmak jesti iptal edilir.

Kalemin silgi ucu (Pointer Events: `button` 5 / `buttons` 32) ayrı tanınır (`pointerKind` → `eraser`). Bu birimde ona özel eylem bağlanmadı; silgi ucu kalem gibi davranır.

## Tek işaretçili alternatifler (WCAG 2.2 2.5.1)

Çok noktalı ve yol tabanlı her jestin tek dokunuşla yapılan bir karşılığı vardır:

| Jest | Alternatif |
|---|---|
| İki parmak kıstırma | Yüzen `+` / `−` düğmeleri, `YAKINLAS` / `ZOOMIN`, `UZAKLAS` / `ZOOMOUT`, fare tekerleği |
| Tek parmakla sürükleme (kaydırma) | Kaydır aracı, sığdır düğmesi, `Z` |
| Çift dokunma (sığdır) | `⤢` düğmesi, `Z` |
| İki / üç parmakla dokunma | `↶` / `↷` düğmeleri, `U` / `REDO` |
| Uzun bas (büyüteç) | `⌕` düğmesi ya da `BUYUTEC`: araçta her dokunuşta büyüteç |
| Uzun bas (seçime ekle) | Pencere seçimi, `QSELECT` |

Yüzen düğmeler yalnız dokunmatik arayüzde (`body.touch-ui`, bkz. `VCTOUCHUI`) ve `VCTOUCHBTN` = 1 iken görünür. Çizim alanının sağ üst köşesindedir (RTL dillerde sol üst), en az 44 × 44 px'tir ve `env(safe-area-inset-*)` payını alır. Yakınlaştır / uzaklaştır / sığdır düğmeleri etkin komutu iptal etmez.

## Komutlar ve değişkenler

| Komut | Ne yapar |
|---|---|
| `DOKUNJEST` / `TOUCHGEST` | Dokunmatik jestleri açar / kapatır. Kapalıyken eski davranış (yalnız dokunma, sürükleme, kıstırma) kalır. |
| `BUYUTEC` / `LOUPE` | Büyüteç kipini değiştirir: araçta uzun basınca ↔ araçta her dokunuşta. |
| `YAKINLAS` / `ZOOMIN` | Ekran ortasından 2 kat yakınlaştırır. |
| `UZAKLAS` / `ZOOMOUT` | Ekran ortasından 2 kat uzaklaştırır. |

| Değişken | Değer (varsayılan kalın) |
|---|---|
| `VCTOUCHGEST` | 0 kapalı, **1 açık** |
| `VCTOUCHDTAP` | Boş alana çift dokunma: 0 hiçbir şey, **1 sığdır**, 2 iki kat yakınlaştır |
| `VCTOUCHMULTI` | İki parmak geri al / üç parmak yinele: 0 kapalı, **1 açık** |
| `VCTOUCHPEN` | Kalem kipi ve avuç reddi: 0 kapalı, **1 açık** |
| `VCLOUPE` | Büyüteç: **0 uzun basınca**, 1 her dokunuşta |
| `VCTOUCHBTN` | Yüzen düğmeler: 0 gizli, **1 görünür** |

Hepsi kullanıcı tercihidir (`scope: 'registry'`), tarayıcıda saklanır, çizime yazılmaz.

**Karar notu (§6 K-M2).** Planda "iki parmakla dokunma geri al olsun mu, çift dokunma yakınlaştırsın mı sığdırsın mı?" sorusunun kalın önerisi yoktu. Bu birim şunu seçti: iki parmakla dokunma geri alır (geri alma `REDO` ile geri döner), çift dokunma boş alanda sığdırır. İkisi de değişkenle değiştirilebilir. Kullanıcı aksini söylerse yalnız varsayılan değişir.

## Eşikler

| Eşik | Değer | Kaynak |
|---|---|---|
| Uzun bas süresi | 500 ms | Dalga 4 planı §3.9 kabul ölçütü |
| Uzun bas / dokunma kayma sınırı | 8 px | Dalga 4 planı §3.9 kabul ölçütü |
| Çift dokunma aralığı (ilk kalkış → ikinci iniş) | 300 ms | Android `ViewConfiguration` varsayılanına benzer; **doğrulanmalı** (cihazda deneme) |
| Çift dokunma uzaklığı | 24 px | VoltCAD seçimi, **doğrulanmalı** |
| Çok parmakla dokunma süresi / kayması | 350 ms / 12 px | VoltCAD seçimi, **doğrulanmalı** |
| Kalem kalktıktan sonra avuç reddi | 300 ms | VoltCAD seçimi, **doğrulanmalı** |
| Büyüteç boyutu / büyütme / parmak boşluğu | 120 px / 2,5× / 32 px | VoltCAD seçimi, **doğrulanmalı** |

Olay modeli W3C Pointer Events 3'tür (`pointerdown/move/up/cancel`, `pointerId`, `pointerType`, `button`, `buttons`). <!-- geliştirici -->Hammer.js gibi bir jest kütüphanesi kullanılmadı (plan §2.2 kararı); tanıyıcı ≈ 300 satırlık saf modüldür.<!-- /geliştirici -->

## Eklenti API'si

`src/ext-api.js` sonunda `// --- Dalga 4: dokunmatik-jest ---` bloğu:

```js
registerPointerFilter((type, e, ed) => boolean, { order = 0 }) // → çıkış işlevi
pointerFiltered(type, e, ed)                                     // editor.js çağırır
```

`type` `'down' | 'move' | 'up' | 'cancel'`dir. Süzgeç `true` dönerse olay tüketilir ve editör onu işlemez. Süzgeçler `order`a göre çağrılır (küçük önce), ilk `true` kazanır, hata veren süzgeç atlanır. Bir işaretçi dizisini yarıda devralan süzgeç editörün durumunu kendisi temizler (`ed.pointers.delete(id); ed.drag = null`). Yerleşik dokunmatik süzgeç `pointercancel`'ı hiçbir zaman tüketmez; editör kendi temizliğini yapar.

`src/editor.js`'te tek değişiklik `bind()` içindedir: dört işaretçi dinleyicisi süzgeçten geçer. Süzgeç kayıtlı değilse çağrı hemen `false` döner.

## Dosyalar

| Dosya | İçerik |
|---|---|
| `src/touch/gestures.js` | Saf jest tanıyıcı: `createGestureRecognizer`, `recognize`, `pointerKind`, `gestureAction`, `GESTURE_DEFAULTS` |
| `src/touch/loupe.js` | Saf büyüteç: `loupePlacement`, `loupeSource`, `createLoupeSession` |
| `src/ext/touchgest.js` | Süzgeç, büyüteç çizimi, yüzen düğmeler, komutlar, değişkenler |
| `tests/touch-gestures.test.js` | Sentetik işaretçi dizileri: tek/çift dokunma, uzun bas, pinch, iptal, kalem-parmak ayrımı; büyüteç; süzgeç kaydı; sahte editörle uçtan uca |

## Sınırlar

- Gerçek cihazda (iPhone, Android, kalemli tablet) deneme yapılmadı. Eşikler sentetik dizilerle sınandı (§6 K-M7).
- Tarayıcının kendi `dblclick` olayı dokunmatik çift dokunmada da gelebilir. Bizim çift dokunma eylemimizden sonraki 600 ms içinde çizim alanındaki `dblclick` yutulur (çift düzenleme olmasın). Hiç gelmiyorsa davranış aynıdır.
- Araç etkinken iki/üç parmakla dokunma bir eylem yapmaz. "Son noktayı geri al" araçtan araca değiştiği için bu birimde bağlanmadı.
- iOS Safari'de `navigator.vibrate` yoktur, titreşim olmaz.
- Silgi ucuna özel eylem yoktur.
