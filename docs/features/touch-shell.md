# Dokunmatik kabuk (alt sayfa, çekmece, güvenli alan)

Dalga 4, birim `dokunmatik-kabuk` (4A). Telefon ve tablette arayüz düzenini dokunmaya uygun hâle getirir. Masaüstü düzeni (geniş pencere, fare) değişmez.

## Ne değişti

| Ekran | Düzen |
|---|---|
| Masaüstü (> 900 px) | Değişmez. Sağ panel, sol araç çubuğu ve alt çubuk eskisi gibidir. |
| Tablet (561–900 px) | Fareli pencerede menü çubuğu ve şerit sekmeleri de görünür ([menuler](menuler.md)). Sağ panel yan çekmecedir (eskisi gibi). Açıkken arkada yarı saydam örtü vardır; örtüye dokununca panel kapanır. Panelin üst ve alt kenarı ölçülen çubuk yüksekliklerine oturur. |
| Telefon (≤ 560 px) | Panel **alt sayfa** olur. 3 tutunma noktası vardır: küçük (yalnız tutamak ve sekmeler), yarım, tam. |

Yön kilitlenmez (WCAG 2.2 1.3.4). Düzen her yeniden boyutlanmada ve yön değişiminde yeniden hesaplanır.

### Alt sayfa (telefon)

- Tutamağa **dokunun**: küçük → yarım → tam → küçük döngüsü.
- Tutamağı **sürükleyin**: sayfa parmağı izler. Bırakınca en yakın noktaya oturur. Hızlı fırlatmada yön kazanır. Küçük noktanın altına çekilirse sayfa kapanır.
- **Klavye**: tutamak odaktayken ↑ büyütür, ↓ küçültür (küçükten ↓ kapatır). Home tam, End küçük yapar. Enter/Boşluk döngüyü çalıştırır.
- **Yardımcı teknolojiler**: VoiceOver/TalkBack çift dokunma, Switch Control ve sesle denetim tutamağa işaretçi olayı olmadan `click` gönderebilir. Bu click de döngüyü çalıştırır. Yalnız parmak/fare dokunmasının ardından gelen click yutulur, çünkü o dokunma `pointerup`'ta zaten işlendi (`createActivationGuard`, 700 ms içinde tek click).
- Esc (panelde, yazı alanı dışında) paneli kapatır.
- Panel düğmesi ve sekme kısayolları eskisi gibi çalışır. Panel dışarıdan açılınca sayfa yarım noktada açılır.
- Küçük durumda sekme gövdesi gizlidir. Sekme değişince sayfa yarıma açılır. Bu, sekmeye dokunmayı ve `showTab` çağıran her yolu kapsar: araç çubuğundaki Katman/Sembol düğmeleri, çift tıklamayla Özellik, Ctrl+F (bul), APPLOAD/LISP. Etkin sekmeye yeniden dokunmak ya da sekme gövdesinde bir öğenin odak alması da sayfayı yarıma açar (Ctrl+F odağı gizli girdiye düşmez).

Sürükleme zorunlu değildir: aynı işlemler dokunma ve klavyeyle yapılır (WCAG 2.2 2.5.7).

### Güvenli alan

`index.html` zaten `viewport-fit=cover` taşır. Dar düzende üst çubuk, alt çubuk, araç çubuğu ve panel `env(safe-area-inset-top|right|bottom|left)` kadar iç boşluk alır. Böylece çentik, yuvarlak köşe ve ev çubuğu düğmeleri örtmez. Sağdan soldan yazılan dillerde (`dir="rtl"`) tablet çekmecesi sol kenardadır; payı da sol (dış) kenara uygulanır.

### Yazılım klavyesi

iOS Safari'de ve Android Chrome 108+'da (varsayılan `interactive-widget=resizes-visual`) klavye açılınca yalnız görünür alan küçülür, düzen görünüm alanı (`innerHeight`) küçülmez. Bu yüzden alt çubuktaki komut satırı klavyenin altında kalır. Kabuk `window.visualViewport` ile klavye payını hesaplar:

```
pay = innerHeight − visualViewport.height − visualViewport.offsetTop
```

Pay 120 px'i geçerse klavye açık sayılır. Bu durumda `body.kb-open` ve `--kb-inset` ayarlanır, alt çubuk görünür alanın altına kaydırılır. Telefonda araç çubuğu klavye açıkken gizlenir. İki parmakla yakınlaştırılmışken (`scale > 1`) pay 0 sayılır. Pay iOS'ta da Android Chrome 108+'da da sıfırdan büyüktür ve alt çubuk her ikisinde kaydırılır. Yalnız `interactive-widget=resizes-content` seçilmişse ya da Chrome 108'den eskiyse `innerHeight` de küçülür. O durumda pay 0 olur ve hiçbir şey kaymaz (düzen zaten küçülmüştür).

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
| `src/touch/sheet.js` | Saf mantık (DOM yok): alt sayfa durum makinesi, hız ölçer, klavye payı, düzen kipi, hedef denetimi, sekme değişiminde açma, tutamak etkinleştirme bekçisi. |
| `src/style.css` | Temel 900/560 px düzen blokları (main ile aynı yerde, değişmedi). |
| `src/touch/touch.css` | Yalnız dokunmatik eklemeler. |
| `tools/css-snapshot.cjs` | Düzen anlık görüntüsü ve farkı (masaüstü değişmezliği kanıtı). |
| `src/ext/touchui.js` | CSS'i ekler, tutamak ve örtüyü kurar, işaretçi/klavye/VisualViewport olaylarını durum makinesine bağlar. |
| `tests/touch-sheet.test.js` | Durum makinesi, klavye payı, düzen kipi, hedef denetimi ve CSS denetimleri. |

### CSS basamak sırası

Temel 900/560 px düzen blokları `style.css`'te, main'deki yerlerinde durur. `style.css` statik `<link>` ile yüklenir. Bu yüzden telefonda ya da dar pencerede JS gelmeden önce de (yavaş bağlantıda ilk boyama) dar düzen hemen uygulanır. Ana paket yüklenemezse bile dar düzen çalışır.

`touch.css` yalnız dokunmatik eklemeleri taşır. Metni Vite `?inline` ile JS paketine girer. `touchui.js` onu `<style id="touch-css">` olarak **style.css bağlantısının hemen ardına** ekler. Yani eklemeler temel blokların ardından gelir. JS gelene kadar eksik olan yalnız eklemelerdir (güvenli alan payı, alt sayfa, 44 px hedefler). Temel düzen eksik kalmaz.

### Masaüstü değişmezliği

Üç yolla sınanır:

1. Test: `touch.css`'teki her kural ya dar düzen medyası (`max-width: 900px | 560px`) ya da `touchui.js`'in koyduğu sınıflarla (`touch-ui`, `lay-phone`, `lay-tablet`, `sheet-mode`, `kb-open` …) kapsamlıdır. `style.css`'teki temel bloklar main ile birebir aynıdır.
2. Yinelenebilir araç: `tools/css-snapshot.cjs`. Electron ekran dışı çizimle `dist`'i açar. Her boyutta görünür öğelerin konumunu, boyutunu ve 28 hesaplanmış stilini JSON'a yazar. Gerçek profile dokunmaz: `--user-data-dir` zorunludur ve her boyut ayrı bellek içi oturumda açılır.

   ```
   npx vite build
   npx electron tools/css-snapshot.cjs --dist <main-dist> --out snap-main.json --user-data-dir=<boş klasör>
   npx electron tools/css-snapshot.cjs --dist dist --out snap-branch.json --user-data-dir=<boş klasör>
   node tools/css-snapshot.cjs --diff snap-main.json snap-branch.json
   ```

3. Son ölçüm (2026-12-14, Windows 11, Electron 45, fare):
   - **1280 × 800: 228 öğe, 0 fark.**
   - **768 × 1024 (tablet): 219 öğe, 61 fark. Tümü `#panel` ve alt öğelerinde, beklenen fark.** Panelin üst/alt kenarı sabit 46/74 px yerine ölçülen çubuk yüksekliklerine oturur (bu ölçümde 44/62 px). Panel 14 px uzar, alt öğeler 2 px yukarı kayar. Panel dışında fark yok.

Ekran görüntüsü karşılaştırması ve dokunmatik öykünme (`pointer: coarse`, telefon boyutları) `mobil-e2e` biriminde (4D) gelir. **O birim için engelleyici madde:** 1280 × 800 ve 768 × 1024 boyutlarında main ile fark yukarıdakiyle aynı olmalı. 390 × 844 (telefon) ve 820 × 1180 (iPad) için dokunmatik öykünmeyle ekran görüntüsü eklenmeli.

## Sınırlar ve doğrulanmamış noktalar

- Gerçek iPhone/iPad ve Android cihazda denenmedi. Klavye payı, güvenli alan ve sürükleme yalnız Chromium mobil öykünmesinde ve birim testlerinde sınandı. iOS Safari'nin `visualViewport` davranışı sürümden sürüme değişebilir.
- Playwright cihaz emülasyonu ekran görüntüleri bu birimde yok. Bu birimde yinelenebilir hesaplanmış stil farkı var (`tools/css-snapshot.cjs`, yalnız fare ile, Windows'ta). Ekran görüntüleri `mobil-e2e` biriminde (4D) gelecek. Yukarıdaki engelleyici maddeye bakın.
- Yardımcı teknolojilerle (VoiceOver, TalkBack, Switch Control) tutamak etkinleştirme gerçek cihazda denenmedi. Yalnız bekçi mantığı birim testinde sınandı.
- Jestler (uzun bas, çift dokunma, büyüteç, kalem) `dokunmatik-jest`, dokunmatik komut paleti `dokunmatik-palet` birimindedir.
- Diyaloglar (`<dialog>`) ve eklentilerin kendi panelleri ayrıca uyarlanmadı. `DOKUNHEDEF` onlardaki küçük hedefleri göstermez, yalnız ana kabuğu denetler.
