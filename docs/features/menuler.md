# Menü çubuğu, şerit ve modüllere erişim (Ü5.4)

Kod: `src/ext/menus.js` (komutlar, değişkenler, bağlantı), `src/ui/menu/` (tanım, model, DOM). <!-- geliştirici -->Ortak klavye işleri: `src/ui/focus.js`.<!-- /geliştirici --> Testler: `tests/u5-menu.test.js`, `tests/u5-menu-dom.test.js`, `tests/r5-menu-klavye.test.js`.

## Ne var

- **Menü çubuğu**: Dosya, Düzen, Görünüm, Ekle, Biçim, Araçlar, Çiz, Ölçü, Değiştir, Parametrik, Elektrik, Hesap, Pencere, Yardım. Her satırda komut adı ve varsa kısayol yazar. Fare, ok tuşları, Enter ve Esc ile gezilir. Çubuğun sağındaki klavye düğmesi tuş ipuçlarını açar. Menü çubuğu kapalıyken (`MENUBAR` = 0) ve dar ekranlı dokunmatik kabukta üst çubukta **Araçlar ▾** düğmesi görünür; eklenti komutlarının hepsini tek listede verir. Üst çubuktaki **Dışa aktar ▾** düğmesi menü çubuğu açıkken de durur.
- **Şerit**: Giriş, Ekle, Açıklama, Parametrik, Görünüm, Yönet, Çıktı, Elektrik, Hesap, Aydınlatma, GES. Dar pencerede paneller sağdan başlayarak önce yalnız simgeye, sonra tek düğmeye iner.
- **Bağlamsal sekmeler**: tarama, yazı, ölçü, kılavuz, polyline, blok, dizi, tablo, resim, PDF altlığı ve dış referans seçilince; blok düzenleyici açıkken; paftada (görünüm penceresi). Alanlar Özellikler paletiyle aynı tanımı ve aynı yazma yolunu kullanır: tek geri alma adımı, kilitli katman atlanır.
- **Şerit durumları**: tam, panel düğmeleri, yalnız sekmeler (sekmeye tık şeridi geçici açar), kapalı. Sekmeye çift tık ya da sağdaki ok ile değişir. Sağ tık: sekme ve panelleri göster / gizle.
- **Uygulama menüsü** (logo): dosya işleri, son dosyalar ve bütün komutlarda arama. Sonuçta komutun menüdeki yeri yazar.
- **Zengin ipucu**: ad, kısa yardım, komut adı, kısayol.
- **Modüller penceresi**: paletler ile birlikte, pencere ya da araç olarak çalışan elektrik modülleri de gruplu listelenir.
- **Katmanlar paletinde sağ tık**: geçerli yap, aç / kapat, dondur / çöz, kilitle, nesneleri seç, yalnız bu katman (geçerli de yapılır), hepsini aç. İşler `-LAYER` ile yapılır. Adında `*`, `?` ya da `,` olan katmanda bu komutlar kapalıdır, çünkü ad kalıp sayılırdı.

## Klavye

- **Tuş ipuçları**: Windows ve Linux masaüstünde Alt'a basıp bırakın ya da Alt+harf basın. Tarayıcıda Alt tarayıcının menüsünündür; orada ve macOS'ta Alt+M (⌥M), klavye düğmesi ya da `KEYTIPS` kullanılır (macOS'ta metin kutusunda ⌥M µ yazar). Harfler görünen etiketten üretilir; 26'dan çok düğme varsa bir kısmı iki harflidir. Sekme harfi düğmelerin, menü harfi menü öğelerinin harflerini açar. Esc bir adım geri gider, ikinci Alt odağı eski yerine verir. Bağlamsal sekmede kutu ve listeler de harf alır; harften sonra değer yazılır. Alt, açık menüyü kapatır. Kullanıcının Alt'lı kısayolu önceliklidir. Çok satırlı yazı kutusunda Alt çalışmaz. Palet olarak yerleşik komut satırında da çalışır; öteki paletlerde Alt+harf paletindir, Alt'a basıp bırakmak ipuçlarını açar.
- **Menüler**: ok tuşları, Home / End, harf (o harfle başlayan sonraki öğe; aksan sayılmaz), Tab kapatır. Klavyeyle açılan menüde Esc odağı açan düğmeye verir.
- **Şerit ve sol araç çubuğu**: tek Tab durağıdır; içinde ok tuşlarıyla yöne göre gezilir. Yukarı ok şerit sekmesine döner. Bağlamsal alanlar ayrı Tab duraklarıdır.
- **Durum çubuğu, palet rayı ve gizlenen palet şeritleri**: her biri tek Tab durağıdır; ok tuşlarıyla gezilir. Durum düğmesinin menüsü Menü tuşu ya da Shift+F10 ile açılır.
- **Paletler**: Esc odağı çizime verir ve kayarak açılan paleti kapatır. Yarım yazılmış alanda Esc yazılanı uygulamaz; Enter ile uygulanan değerden ya da listeden seçimden sonra Esc yine çizime döner. Klavyeyle kapatılan son paletten odak çizime geçer.
- **F6 / Shift+F6** (masaüstü): üst çubuk, menü ve şerit, araç çubuğu, çizim, paletler, ray, komut satırı ve durum çubuğu arasında geçer. Tarayıcıda F6 tarayıcınındır.
- **Enter / Boşluk**: Tab ya da oklarla gelinen düğmeye basar. Fareyle tıklanan düğmede son komutu yineler. Komut sürerken de menüde ve klavyeyle gelinen düğmede Tab ile oklar arayüzündür, dinamik giriş ve yakalama adayları araya girmez.
- **Pencereler**: metin kutusunda Enter birincil düğmeye (Tamam) basar. Tabloda, arama kutusunda ve yalnız Kapat düğmesi olan hesap / rapor pencerelerinde yazılanı uygular, pencere açık kalır. LISP / DCL pencereleri kendi kuralını kullanır. Şeritten açılan pencere kapanınca odak çizime döner. Yeni ad kutularında (stil, süzgeç, görünüm, ölçek, takma ad, hesap sütunu) Enter kutunun yanındaki düğmeye (Yeni, Ekle, Kaydet) basar. Pencere içinden sorulan onaydan sonra pencere yazılanlarla geri gelir.
- **Ekran okuyucu**: iletiler ve komut istemi okunur; durum çubuğu ile araç düğmelerinin açık / kapalı olduğu bildirilir.

## Dar pencere ve yüksek ölçekleme

- 900 px ve altında fareli pencerede (yarım ekran, %125–200 ölçek) menü çubuğu ve şerit sekmeleri durur; sekmeye tık şeridi geçici açar. Sığmayan menüler tekerlekle ya da klavyeyle kaydırılır. Kayıtlı şerit durumu değişmez, pencere genişleyince geri gelir.
- Pencere yüksekliği 500 px'ten azsa da şerit yalnız sekmelerle gösterilir. 620 px'ten alçakta uzun pencerelerin Tamam / Vazgeç satırı altta sabit kalır.
- Masaüstü penceresi en az 640 × 400 olabilir (eskiden 800 × 500): 1366 × 768 ekranda %150 ölçekte komut satırı görev çubuğunun altında kalmaz. İlk açılışta pencere ekranın çalışma alanından büyük olmaz.
- Dokunmatik kabukta (`VCTOUCHUI`, kaba işaretçi) menü çubuğu ve şerit gösterilmez.

## Komutlar

| Komut | Türkçe | İş |
|---|---|---|
| RIBBON / RIBBONCLOSE | SERIT / SERITKAPAT | Şeridi açar / kapatır |
| RIBBONMINIMIZE | SERITKUCULT | Tam → panel düğmeleri → yalnız sekmeler |
| MENUBARTOGGLE | MENUCUBUGU | Menü çubuğunu açar / kapatır |
| KEYTIPS | TUSIPUCLARI | Tuş ipuçlarını gösterir |
| TOOLBAR | ARACCUBUGU | Sol araç çubuğunu açar / kapatır |
| AI_SELALL | TUMUNUSEC | Tümünü seçer |
| VCADOUT, VCADIN, COORDIN, PNGOUT, PNGVIEW, SVGOUT, DXFR12OUT, QPRINT, DWGINFO | VCADKAYDET, VCADAC, KOORDINATAL, PNGVER, PNGGORUNUM, SVGVER, DXFR12, HIZLIYAZDIR, CIZIMBILGISI | Eskiden yalnız üst menüde olan dosya işleri |
| VOLTAGEDROP | GERILIMDUSUMU | Hesap paletini gerilim düşümünde açar |
| PALET_… | | Her palet için bir komut (ör. `PALET_LOADFLOW`) |

Şerit, menü ve palet komutları şeffaftır: süren bir komut kesilmez.

## Sistem değişkenleri

`MENUBAR` (0/1), `TOOLTIPS` (0/1), `TOOLTIPDELAY` (0–10 s, varsayılan 0,6), `RIBBONCONTEXTSELECT` (0/1), `RIBBONCONTEXTSELLIM` (varsayılan 2500), `RIBBONSTATE` (salt okunur). Şerit durumu, gizli sekme ve paneller `localStorage` `voltcad.menus` kaydındadır; bozuk kayıt varsayılana döner. Aynı bilgi [çalışma alanına](workspaces.md) da kaydedilir.

## Kurallar

- Her öğe komut motorundan geçer (`editor.run`): geçmiş, tekrar ve makro kaydı çalışır.
- <!-- geliştirici -->Yeni menü öğesi, dışa aktarma ya da palet ekleyen eklenti `src/ui/menu/spec.js` içinde yer almalıdır; almazsa `tests/u5-menu.test.js` kırılır.<!-- /geliştirici --> Kullanıcı eklentilerinin öğeleri "Diğer" altında kendiliğinden görünür. <!-- geliştirici -->Etiketinden komutu anlaşılmayan `registerMenuItem` çağrısına `cmd: 'KOMUT'` eklenir.<!-- /geliştirici -->
- Bağlamsal alanda Enter ya da odaktan çıkma uygular, Esc yazılanı bırakır. Seçim değişince alanlar yeni nesneye bağlanır.
- Kullanıcı kısaltması (acad.pgp) menüdeki bir komut adıyla aynıysa menü yine kendi komutunu çalıştırır.
- Simgeler özgündür; simgesi olmayan komut iki harfli kutuyla gösterilir.

## Sınırlar

- Şerit düzeni değiştirilemez. Klavye, fare ve sağ tık davranışı `CUI` ile değiştirilir ([cui.md](cui.md)).
- Harfler dile ve görünen sekmelere bağlıdır; AutoCAD'in harfleriyle aynı değildir ve özelleştirilemez.
- Tarayıcıda bölgeler arası F6 geçişi tarayıcınındır; paletlere Tab ile girilir.
- Davranış sahte DOM ile sınanır; ekran okuyucu (NVDA, VoiceOver) ve gerçek %125–200 ölçekle elle deneme yapılmadı.
