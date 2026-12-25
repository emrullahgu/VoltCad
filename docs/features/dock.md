# Paletler: yapıştırma, yüzdürme, otomatik gizleme (dock) ve Modüller

Kod: `src/ui/dock/model.js` (saf: yerleşim, bırakma hedefleri, kısayollar) · `src/ui/dock/manager.js` (DOM) · `src/ui/dock/drag.js` (sürükleme) · `src/ui/dock/palettes.js` (palet kataloğu, gruplar, arama) · `src/ui/dock/views.js` (Modüller, Hızlı hesap) · `src/ui/dock/dock.css` · `src/ext/dock.js` (komutlar, kısayollar, sistem değişkenleri) · testler `tests/u5-dock.test.js`, `tests/u5-dock-dom.test.js`. Plan: `docs/arastirma/2026-12-21-urunlesme-plani.md` §5 ve §8.1 Ü5.1.

Bütün paneller AutoCAD'deki gibi palettir: Katmanlar, Özellikler, araç paletleri, bloklar, dış referanslar, hesap modülleri ve komut satırı.

## Kullanıcı için

### Sağdaki simge rayı

Eski 34 sekmelik şeridin yerini ray aldı. Üstte çizim paletleri (Özellik, Katman, Paletler, Bloklar, Dış ref., Geçmiş), ortada raya sabitlenen modüller, altta **Modüller** ve **Yerleşim** vardır. Simgeye tıklamak paleti açar; görünen paletin simgesi onu kapatır. **Yerleşim** menüsünden etiketler gizlenir, tüm paletler gizlenir, temiz ekrana geçilir ya da **Varsayılan düzene dön** seçilir.

### Modüller (`MODULLER`)

Bütün paletler gruplu ve aramalı bir listededir: çizim paletleri, elektrik hesapları, GES, proje ve metraj, belge ve denetim, sistem. Aramada Türkçe harf şart değildir (`kisa` → Kısa devre); AutoCAD ve İngilizce adlar da bulunur. Enter ilk sonucu açar. Yıldız modülü raya sabitler. Grup başlığı grubu daraltır.

### Taşıma

- **Başlık çubuğunu** sürükleyin: bütün yığın taşınır. **Sekmeyi** sürükleyin: yalnız o palet ayrılır.
- Sürüklerken hedef düğmeleri çıkar: tuvalin kenarlarındakiler sola, sağa, üste, alta yapıştırır. Bir paletin üstündeyken ortadaki düğme sekme olarak yığar, yanındakiler önüne / arkasına böler. Mavi alan sonucu gösterir. Başka paletin başlığına ya da pencere kenarına bırakmak da olur.
- Boş yere bırakılan palet yüzer. **Ctrl** basılıyken palet yapışmaz. **Esc** taşımayı iptal eder.
- Başlığa **çift tık** paleti yüzdürür ya da eski yerine yapıştırır.
- Bölgeler, bitişik paletler ve yüzen pencereler kenarlarından boyutlandırılır. Bölge kenarına çift tık varsayılan boyuta döner.

### Başlık düğmeleri

| Düğme | Yapışık palet | Yüzen palet |
|---|---|---|
| ☰ | Yüzdür, Yapıştır ▸, Taşı, Boyutlandır, Yapıştırmaya izin ver, Otomatik gizle, Küçült, Kapat (başlığa sağ tık da açar) | aynı |
| Raptiye | Otomatik gizle: palet kenar şeridine iner, üstüne gelince kayarak açılır, imleç ayrılınca kapanır | Yalnız başlık kalır; üstüne gelince açılır |
| — | Küçült: şeride iner, yalnız tıklayınca açılır | Yalnız başlık kalır |
| × | Etkin paleti kapatır; yeniden açılınca son yerine döner | aynı |

Şeritten açılan palette yazı yazılıyorsa palet kapanmaz; dışarı tıklamak kapatır. Tuvale bakan kenarından boyutlandırılır.

Bir yığının bütün paletleri kapatılıp yeniden açılırsa aynı yerde, aynı sekme sırasıyla ve aynı kiple (sabit, otomatik gizli, küçük) yine tek yığında toplanır.

### Saydamlık (`PALETSAYDAMLIK`)

Palet menüsünden **Saydamlık…** paletin normal ve üstüne gelince görünürlüğünü ayarlar; altındaki çizim görünür. Değişiklik hemen izlenir, **Vazgeç** geri alır. Klavye odağı paletteyken de üstüne gelince değeri geçerlidir. **Tüm paletlere uygula** ve **Tüm palet saydamlıklarını kapat** AutoCAD'deki gibidir. Komut (`PALETTETRANSPARENCY`) bütün paletleri birlikte ayarlar; sürgülere dokunulmadıkça palet başına ayarlar korunur. `PALETTEOPAQUE` 1 bütün saydamlıkları kapatır, 0 geri getirir. Ayar palet düzeniyle ve çalışma alanlarıyla saklanır. Sistemde yüksek kontrast seçiliyse uygulanmaz.

### Kısayollar ve komutlar

| Tuş (web) | İş | Komut |
|---|---|---|
| Ctrl+0 | Temiz ekran: üst çubuk, araç çubuğu ve paletler gizlenir; komut satırı ve durum çubuğu kalır | `CLEANSCREENON`, `CLEANSCREENOFF`, `TEMIZEKRAN` |
| Ctrl+1 (Alt+1) | Özellikler | `PROPERTIES`, `PROPERTIESCLOSE` |
| Ctrl+2 (Alt+2) | Tasarım Merkezi | `ADCENTER`, `ADCCLOSE` |
| Ctrl+3 (Alt+3) | Araç paletleri | `TOOLPALETTES`, `TOOLPALETTESCLOSE` |
| Ctrl+8 (Alt+8) | Hızlı hesap | `QUICKCALC`, `QCCLOSE` |
| Ctrl+9 (Alt+9) | Komut satırı | `COMMANDLINE`, `COMMANDLINEHIDE` |
| Ctrl+Shift+H | Tüm paletleri gizle / göster | `HIDEPALETTES`, `SHOWPALETTES` |

Tüm paletler gizliyken açılan palet tek başına görünür (`Ctrl+9`: yalnız komut satırı); ötekiler `SHOWPALETTES` ya da Ctrl+Shift+H ile döner. Temiz ekranda da böyledir.

Kısayollar süren komutu kesmez; tablodaki komutlar şeffaf da çalışır (`'HIDEPALETTES`). Bu tuşlar `KISAYOL` ile başka işe atanamaz (Alt+rakam yalnız tarayıcıda ayrılmıştır). Tarayıcılar Ctrl+1…9'u sekme geçişine ayırdığından web'de Alt+rakam kullanın.

`PALETDUZENI` (`DOCKRESET`) yalnız paletleri varsayılan düzene döndürür. Durum çubuğuyla birlikte dönmek için `WSRESET`; düzeni adla saklamak için [workspaces](workspaces.md). `LAYERCLOSE` Katmanlar'ı kapatır.

Durum değişkenleri (salt okunur): `CLEANSCREENSTATE`, `CLISTATE`, `OPMSTATE`, `LAYERMANAGERSTATE`, `TPSTATE`, `ADCSTATE`, `QCSTATE`.

### Komut satırı

Soldaki ⋮⋮ tutamağıyla sürüklenir; yüzen ya da yapışık durumda komut geçmişini de gösterir. Durum çubuğunun üstüne bırakınca eski yerine döner. Gizliyken yazmaya başlarsanız altta geçici olarak görünür.

### Hızlı hesap

Kipsiz palettir. Enter hesaplar ve geçmişe ekler. **Komut satırına yapıştır** sonucu komut satırında imlecin yerine yazar, göndermez; süren komuta vermek için Enter'a basın.

### Kalıcılık

Düzen bu cihazda saklanır (`voltcad.dock`). Pencere küçülürse paletler geçici olarak daralır, kayıtlı ölçü değişmez. 900 px ve altında eski dar düzen (yan çekmece / alt sayfa) kullanılır; ayrıntı [touch-shell](touch-shell.md).

Nesne seçilince, Katmanlar ya da Modüller öndeyse Özellikler öne gelir; **Yerleşim** menüsünden kapatılır.

## Sınırlar

- Yüzen paletler uygulama penceresinin dışına (ikinci ekrana) çıkarılamaz.
- Bağlamsal şerit ve yeni menü çubuğu yok (Ü5.4). Sol araç çubuğu ile üst çubuk palet değildir, taşınmaz.
- Saydamlık yalnız yüzen ve şeritten açılan paletlerde uygulanır; en az görünürlük %20'dir. Saydam palette yazı kontrastı alttaki çizime bağlıdır.
- Komut geçmişi (F2) ayrı penceredir, palet değildir.

## Geliştirici için

- Yeni palet için `registerTab({key, label, render})` yeter; kimliği `x-<key>` olur ve Modüller'de "Diğer" grubunda görünür. Grup, simge ve arama sözcükleri için `palettes.js` ile `icons.js`'e ekleyin.
- Paleti açmak için `app.showTab(kimlik)` kullanın. `.tab[data-tab]` düğmesine `.click()` da çalışır.
- Gövde (`#tab-<kimlik>`) taşınır ama hep belgededir. Görünmüyorsa `.hidden` sınıfı vardır; görünür olunca `render` yeniden çağrılır. Birden çok palet aynı anda görünebilir.
- `app.dock.manager`: `open`, `close`, `toggle`, `isOpen`, `setClean`, `setHideAll`, `reset`, `apply(yerleşim)`, `layout`.
- Bilinmeyen paletler ve bozuk kayıt `normalizeLayout` ile ayıklanır.
