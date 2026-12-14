# Dokunmatik kabuk (alt sayfa, çekmece, güvenli alan)

Dalga 4, birim `dokunmatik-kabuk` (4A). Telefon ve tablette arayüz düzenini dokunmaya uygun hâle getirir. Masaüstü düzeni (geniş pencere, fare) değişmez.

## Ne değişti

| Ekran | Düzen |
|---|---|
| Masaüstü (> 900 px) | Değişmez. Sağ panel, sol araç çubuğu ve alt çubuk eskisi gibidir. |
| Tablet (561–900 px) | Sağ panel yan çekmecedir (eskisi gibi). Açıkken arkada yarı saydam örtü vardır; örtüye dokununca panel kapanır. Panelin üst ve alt kenarı ölçülen çubuk yüksekliklerine oturur. |
| Telefon (≤ 560 px) | Panel **alt sayfa** olur. 3 tutunma noktası vardır: küçük (yalnız tutamak ve sekmeler), yarım, tam. |

Yön kilitlenmez (WCAG 2.2 1.3.4). Düzen her yeniden boyutlanmada ve yön değişiminde yeniden hesaplanır.

### Alt sayfa (telefon)

- Tutamağa **dokunun**: küçük → yarım → tam → küçük döngüsü.
- Tutamağı **sürükleyin**: sayfa parmağı izler. Bırakınca en yakın noktaya oturur. Hızlı fırlatmada yön kazanır. Küçük noktanın altına çekilirse sayfa kapanır.
- **Klavye**: tutamak odaktayken ↑ büyütür, ↓ küçültür (küçükten ↓ kapatır). Home tam, End küçük yapar. Enter/Boşluk döngüyü çalıştırır.
- Esc (panelde, yazı alanı dışında) paneli kapatır.
- Panel düğmesi ve sekme kısayolları eskisi gibi çalışır. Panel dışarıdan açılınca sayfa yarım noktada açılır.
- Küçük durumdayken bir sekmeye dokunmak sayfayı yarıma açar.

Sürükleme zorunlu değildir: aynı işlemler dokunma ve klavyeyle yapılır (WCAG 2.2 2.5.7).

### Güvenli alan

`index.html` zaten `viewport-fit=cover` taşır. Dar düzende üst çubuk, alt çubuk, araç çubuğu ve panel `env(safe-area-inset-top|right|bottom|left)` kadar iç boşluk alır. Böylece çentik, yuvarlak köşe ve ev çubuğu düğmeleri örtmez.

### Yazılım klavyesi

iOS Safari'de klavye açılınca düzen görünüm alanı küçülmez; alt çubuktaki komut satırı klavyenin altında kalır. Kabuk `window.visualViewport` ile klavye payını hesaplar:

```
pay = innerHeight − visualViewport.height − visualViewport.offsetTop
```

Pay 120 px'i geçerse klavye açık sayılır. Bu durumda `body.kb-open` ve `--kb-inset` ayarlanır, alt çubuk görünür alanın altına kaydırılır. Telefonda araç çubuğu klavye açıkken gizlenir. İki parmakla yakınlaştırılmışken (`scale > 1`) pay 0 sayılır. Android'de düzen alanı kendiliğinden küçüldüğü için pay 0 olur ve hiçbir şey kaymaz.

### Dokunma hedefleri (≥ 44 px)

Birincil işaretçi kaba ise (`(pointer: coarse)`, yani parmak) `body.touch-ui` sınıfı konur. Bu sınıfla şunlar en az 44 × 44 px olur: araç düğmeleri, üst çubuk düğmeleri, sekmeler, pafta sekmeleri, menü öğeleri, butonlar, katman satırındaki göz/kilit/renk, otomatik tamamlama öğeleri, alt çubuktaki eklenti düğmeleri, metin kutuları ve açılır listeler. Renk örneği 24 px görünür, dokunma alanı 44 px'tir. Girdilerde yazı en az 16 px'tir (iOS odakta otomatik yakınlaştırmaz).

Dayanak: WCAG 2.2 2.5.5 (AAA, 44 px) ve 2.5.8 (AA, 24 px); Apple HIG 44 pt; Material 48 dp.

## Komutlar ve değişken

| Komut | Ne yapar |
|---|---|
| `DOKUNMATIK` / `TOUCHUI` | Dokunmatik arayüz tercihini döndürür: otomatik → açık → kapalı. |
| `DOKUNHEDEF` / `TOUCHAUDIT` | Görünür düğme ve girdilerin boyutunu denetler. 44 px altındakileri sayar ve tarayıcı konsoluna tablo olarak yazar. |

| Değişken | Değer |
|---|---|
| `VCTOUCHUI` | 0 otomatik (birincil işaretçi dokunmatikse), 1 her zaman, 2 hiçbir zaman. Kullanıcı tercihidir, tarayıcıda saklanır. |

## Dosyalar

| Dosya | İçerik |
|---|---|
| `src/touch/sheet.js` | Saf mantık (DOM yok): alt sayfa durum makinesi, hız ölçer, klavye payı, düzen kipi, hedef denetimi. |
| `src/touch/touch.css` | `style.css`'ten birebir taşınan 900/560 px blokları ve dokunmatik eklemeler. |
| `src/ext/touchui.js` | CSS'i ekler, tutamak ve örtüyü kurar, işaretçi/klavye/VisualViewport olaylarını durum makinesine bağlar. |
| `tests/touch-sheet.test.js` | Durum makinesi, klavye payı, düzen kipi, hedef denetimi ve CSS denetimleri. |

### CSS basamak sırası

`touch.css` metni Vite `?inline` ile JS paketine girer. `touchui.js` onu `<style id="touch-css">` olarak **style.css bağlantısının hemen ardına** ekler. Taşınan bloklar eskiden `style.css`'in ortasındaydı. Ancak bloklardan sonra gelen hiçbir kural aynı seçicileri ayarlamaz (test bunu denetler). Bu yüzden basamak sonucu aynıdır. `rtl-overrides` ve diğer eklentilerin eklediği stillerle göreli sıra da korunur.

Masaüstü değişmezliği iki yolla sınanır:

1. Test: `touch.css`'teki her kural ya dar düzen medyası (`max-width: 900px | 560px`) ya da `touchui.js`'in koyduğu sınıflarla (`touch-ui`, `lay-phone`, `lay-tablet`, `sheet-mode`, `kb-open` …) kapsamlıdır.
2. Elle: 1024 × 768 penceredeki 335 görünür öğenin konum, boyut, dönüşüm, yazı boyutu, iç boşluk, renk ve kenarlık değerleri `main` derlemesiyle birebir aynı çıktı.

## Sınırlar ve doğrulanmamış noktalar

- Gerçek iPhone/iPad ve Android cihazda denenmedi. Klavye payı, güvenli alan ve sürükleme yalnız Chromium mobil öykünmesinde ve birim testlerinde sınandı. iOS Safari'nin `visualViewport` davranışı sürümden sürüme değişebilir.
- Playwright cihaz emülasyonu ekran görüntüleri bu birimde yok. Onlar `mobil-e2e` biriminde (4D) gelecek.
- Jestler (uzun bas, çift dokunma, büyüteç, kalem) `dokunmatik-jest`, dokunmatik komut paleti `dokunmatik-palet` birimindedir.
- Diyaloglar (`<dialog>`) ve eklentilerin kendi panelleri ayrıca uyarlanmadı. `DOKUNHEDEF` onlardaki küçük hedefleri göstermez, yalnız ana kabuğu denetler.
