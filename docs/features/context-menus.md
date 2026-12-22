# Sağ tık menüleri ve durum çubuğu (AutoCAD SHORTCUTMENU)

Kod: `src/cmdline/ctxmenu.js` (saf: menü içerikleri, sağ tık özelleştirme bitleri) · `src/ext/ctxmenu.js` (menü çizimi, eylemler, `OPTIONS` penceresi) · `src/cmdline/statusbar.js` (saf: düğme sırası, özelleştirme tercihi, OSNAP listesi) · `src/ext/statusbar.js` (durum çubuğu) · `src/cmdkeys.js` (`rightClickAction`) · `src/editor.js` (`rightClick`, süreye bağlı sağ tık) · testler `tests/u1-menu.test.js`, `tests/u1-menu-dom.test.js`. Plan: `docs/arastirma/2026-12-21-urunlesme-plani.md` §3.1, §3.2 ve §8.1 Ü1.9.

Tuvalde sağ tık AutoCAD'deki gibi çalışır. Ne olacağını **SHORTCUTMENU** belirler. Varsayılan AutoCAD'deki gibi `11`'dir.

## Kullanıcı için

### Üç menü

- **Boşta (varsayılan kip).** Hiçbir nesne seçili değilken açılır: **Tekrarla <son komut>**, **Son girdiler**, **Pano**, **Yalıt**, **Geri al**, **Yinele**, **Kaydır**, **Yakınlaştır**, **Hızlı seçim…**, **Hızlı hesap**, **Bul…**, **Seçenekler…**.
- **Seçim varken (düzenleme kipi).** **Tekrarla**, **Son girdiler**, **Pano**, **Yalıt**, **Sil**, **Taşı**, **Seçimi kopyala**, **Ölçekle**, **Döndür**, **Çizim sırası** (en üste / en alta), **Grup** (grup / grubu çöz), **Seçileni ekle**, **Benzerini seç**, **Tümünün seçimini kaldır**, **Hızlı seçim…**, **Hızlı hesap**, **Bul…**, **Özellikler**, **Hızlı özellikler**.
- **Komut sürerken (komut kipi).** **Enter**, **İptal**, **Son girdiler** (son yazılan nokta ve değerler), istemdeki seçenekler (ör. ÇİZGİ'de **Kapat**, **Geri al**; varsayılan seçenek kalın) ve nokta isteminde **Yakalama geçersiz kılmaları** (Geçici iz noktası, Bazdan, Uç nokta, Orta nokta … Yok).

Henüz olmayan komutların öğeleri gri görünür: Pano (Ü3.5), Yalıt, Hızlı hesap, Seçileni ekle, Benzerini seç (Ü3.6). Komut eklenince öğe kendiliğinden etkinleşir.

**Tekrarla** komutun adını gösterir (ör. **Tekrarla LINE**, **Tekrarla SNAP**). Boşta ve seçim varken **Son girdiler** yalnız son komutları listeler. İstem yanıtları (K, Kapat), yazı içerikleri ve katman adları listelenmez.

Menüde fare ya da klavye kullanılır: oklar gezinir, sağ ok alt menüyü açar, sol ok kapatır, Enter seçer, Esc kapatır. Esc açık komutu iptal etmez, yalnız menüyü kapatır. Bir harf yazmaya başlamak menüyü kapatır.

Menü açılınca hiçbir öğe seçili değildir. Bu durumda Enter ya da Boşluk menüyü kapatır ve tuş çizime gider: komut sürüyorsa Enter olur, boştaysa son komut tekrarlanır.

Menünün dışına tıklamak menüyü yalnız kapatır. Bu tık çizime ulaşmaz: komut sürüyorsa nokta alınmaz, boştaysa seçim başlamaz.

### SHORTCUTMENU

| Bit | Anlamı |
|---|---|
| 0 | Her yerde Enter (boşta son komutu tekrarlar) |
| 1 | Boşta kısayol menüsü |
| 2 | Seçim varken kısayol menüsü |
| 4 | Komut sürerken her zaman kısayol menüsü |
| 8 | Komut sürerken yalnız istemde seçenek varsa kısayol menüsü |
| 16 | Süreye bağlı: hızlı tık Enter, uzun tık menü |

Varsayılan `11` = 1 + 2 + 8. Seçeneksiz istemde (ör. ÇİZGİ'nin ilk noktası) sağ tık Enter'dır.

Süreye bağlı kipte menü, düğme **SHORTCUTMENUDURATION** (ms, varsayılan 250) kadar basılı tutulunca açılır. Bırakmak ayrıca Enter yapmaz. Bu süreden kısa tık Enter'dır.

Ü1.9 öncesinde SHORTCUTMENU yalnız `0` olabiliyordu. Bu değer bir kez `11`'e taşınır. Sonradan seçilen `0` korunur.

### Seçenekler › Sağ tık özelleştirme

`OPTIONS` (`OP`, `SECENEKLER`) ya da boşta menüdeki **Seçenekler…** pencereyi açar. Şimdilik yalnız **Kullanıcı tercihleri** sekmesi vardır (tam Seçenekler penceresi Ü5.5'te):

- **Çizim alanında kısayol menüleri.** Kapatılırsa SHORTCUTMENU = 0 olur. Son ayar saklanır, yeniden açılınca geri gelir.
- **Sağ tık özelleştirme…** AutoCAD penceresinin aynısı: süreye bağlı sağ tık ve süresi; varsayılan kip (son komutu tekrarla / kısayol menüsü); düzenleme kipi (son komutu tekrarla / kısayol menüsü); komut kipi (Enter / kısayol menüsü her zaman / kısayol menüsü yalnız seçenek varken).

### Durum çubuğu

Çizim yardımcısı düğmeleri üst çubuktan alttaki durum çubuğuna, komut satırının altına taşındı. Sıra AutoCAD'deki gibidir: koordinatlar, IZGARA, SNAP, DYN, ORTHO, POLAR, OTRACK, OSNAP, LWT, GRUP, H.ÖZ, AÇIK ZEMİN. En sağda **☰** (özelleştirme) düğmesi vardır.

- **☰** ya da düğme grubunda boş bir yere (ya da koordinatlara) sağ tık: düğme listesi açılır. İşareti kaldırılan düğme gizlenir. Liste açık kalır, birkaç düğme art arda değiştirilebilir. Seçim kalıcıdır (tarayıcı deposu `voltcad.statusbar`). Varsayılan: hepsi görünür.
- **OSNAP**'a sağ tık: yakalama türlerinin listesi (uç nokta, orta nokta, merkez, geometrik merkez, düğüm, çeyrek, kesişim, uzantı, ekleme noktası, dik, teğet, en yakın, görünür kesişim, paralel) ve **Nesne yakalama ayarları…**. İşaretli tür açıktır. OSNAP kapalıyken bir tür açılırsa OSNAP da açılır.
- **POLAR**'a sağ tık: artım açıları ve izleme ayarları. **SNAP**'e sağ tık: PolarSnap / ızgara yakalaması ve ayarlar. **IZGARA** ve **OTRACK**: ayarlar (Ü1.8).
- **DYN**'e sağ tık: **Dinamik giriş ayarları…**

Dar ve dokunmatik ekranda çubuk sığmazsa yatay kaydırılır. **☰** her zaman sağda görünür. 900 piksel altında seçim sayısı ve dosya adı gizlenir.

### Henüz yapılmayanlar

- Komut kipinde şeffaf **Kaydır**, **Yakınlaştır** ve **Hızlı hesap** yok (şeffaf komut yığını Ü1.3'te).
- **Pano**, **Yalıt**, **Hızlı hesap**, **Seçileni ekle**, **Benzerini seç** komutları yok; öğeleri gri.
- Durum çubuğunda AutoCAD'deki MODEL düğmesi, saydamlık, seçim döngüsü, ek açıklama ölçeği ve birimler düğmeleri yok (temiz ekran: [dock](dock.md), çalışma alanı: [workspaces](workspaces.md)).
- Koordinat alanına sağ tıkla gösterim türü (mutlak / göreli) seçilemiyor. LWT ve ORTHO'nun sağ tık menüsü yok.

## Geliştirici için

- `menuMode(st)` sağ tık durumundan menü türünü verir: `'default' | 'edit' | 'command'`.
- `buildCanvasMenu(mode, ctx)` öğe dizisi döner. Öğe: `{id, label, act, items?, disabled?, bold?, kbd?, checked?}` ya da `'-'`. `act` türleri: `run` (komut), `input` (komut satırına yazılmış gibi), `keyword` (`Editor.chooseKeyword`), `fill` (komut satırına önek), `enter`, `cancel`, `ui` (`find`, `properties`, `deselect`, `draworder:front|back`).
- `ctx.has(cmd)` komutun tanınıp tanınmadığını söyler. Arayüz bunu `resolveCommand` + `isKnownCommand` ile verir; inceleme modunda yalnız izinli komutlar etkindir.
- `menuContext(H)` (src/ext/ctxmenu.js) bağlamı kurar: son komut, komut satırı geçmişi, geri al/yinele durumu, Ü1.2 yapılandırılmış istemin seçenekleri (`Editor.promptOptions()`); yoksa eski istem metni `parsePromptOptions` ile ayrıştırılır.
- `showMenu(x, y, items, {onAct, title, above, focus, passKeys})` alt menülü genel menüdür; eklentiler `app.showMenu` ile kullanabilir. Öğede `run()` varsa o çağrılır. `keep: true` olan onay kutulu öğe menüyü kapatmaz. `passKeys: true` (tuval menüsü): odakta öğe yokken Enter/Boşluk menüyü kapatır ve tuşu yutmaz. Menü açıkken `#canvasWrap` içine yapılan `pointerdown` belge yakalama dinleyicisinde durdurulur.
- `ctx.cmdName(id)` Tekrarla etiketindeki adı verir: `commandDisplayName(id, [COMMANDS, registry.commands])`. İç adın büyük harflisi kayıtlı takma adsa o, değilse 4+ harfli ilk takma ad, o da yoksa ilk takma ad. `recentInputs(mode, history, max, isCmd)` boşta/seçimde `isCmd` (= `ctx.has`) ile süzer.
- `rmbFromBits(bits)` / `bitsFromRmb(o)` pencere ile SHORTCUTMENU arasında çevirir. 4 ve 8 birlikteyse 4 (her zaman) geçerlidir.
- Durum çubuğu `[data-toggle]` (main.js) ve `[data-xtoggle]` (eklenti) düğmelerini toplar, `orderStatus` ile dizer. Sonradan üst çubuğa eklenen düğme de çubuğa taşınır. Yeni bir düğmenin özelleştirme listesindeki adı için `STATUS_ITEMS`'a ekleyin; yoksa düğmenin `title` metni kullanılır.
