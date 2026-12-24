# Menü çubuğu, şerit ve modüllere erişim (Ü5.4)

Kod: `src/ext/menus.js` (komutlar, değişkenler, bağlantı), `src/ui/menu/` (tanım, model, DOM). Testler: `tests/u5-menu.test.js`, `tests/u5-menu-dom.test.js`.

## Ne var

- **Menü çubuğu**: Dosya, Düzen, Görünüm, Ekle, Biçim, Araçlar, Çiz, Ölçü, Değiştir, Parametrik, Elektrik, Hesap, Pencere, Yardım. Her satırda komut adı ve varsa kısayol yazar. Fare, ok tuşları, Enter ve Esc ile gezilir. Windows ve Linux masaüstünde tek başına Alt menü çubuğuna geçirir.
- **Şerit**: Giriş, Ekle, Açıklama, Parametrik, Görünüm, Yönet, Çıktı, Elektrik, Hesap, Aydınlatma, GES. Dar pencerede paneller sağdan başlayarak önce yalnız simgeye, sonra tek düğmeye iner.
- **Bağlamsal sekmeler**: tarama, yazı, ölçü, kılavuz, polyline, blok, dizi, tablo, resim ve dış referans seçilince; blok düzenleyici açıkken; paftada (görünüm penceresi). Alanlar Özellikler paletiyle aynı tanımı ve aynı yazma yolunu kullanır: tek geri alma adımı, kilitli katman atlanır.
- **Şerit durumları**: tam, panel düğmeleri, yalnız sekmeler (sekmeye tık şeridi geçici açar), kapalı. Sekmeye çift tık ya da sağdaki ok ile değişir. Sağ tık: sekme ve panelleri göster / gizle.
- **Uygulama menüsü** (logo): dosya işleri, son dosyalar ve bütün komutlarda arama. Sonuçta komutun menüdeki yeri yazar.
- **Zengin ipucu**: ad, kısa yardım, komut adı, kısayol.
- **Modüller penceresi**: paletler ile birlikte, pencere ya da araç olarak çalışan elektrik modülleri de gruplu listelenir.
- **Katmanlar paletinde sağ tık**: geçerli yap, aç / kapat, dondur / çöz, kilitle, nesneleri seç, yalnız bu katman (geçerli de yapılır), hepsini aç. İşler `-LAYER` ile yapılır. Adında `*`, `?` ya da `,` olan katmanda bu komutlar kapalıdır, çünkü ad kalıp sayılırdı.

## Komutlar

| Komut | Türkçe | İş |
|---|---|---|
| RIBBON / RIBBONCLOSE | SERIT / SERITKAPAT | Şeridi açar / kapatır |
| RIBBONMINIMIZE | SERITKUCULT | Tam → panel düğmeleri → yalnız sekmeler |
| MENUBARTOGGLE | MENUCUBUGU | Menü çubuğunu açar / kapatır |
| TOOLBAR | ARACCUBUGU | Sol araç çubuğunu açar / kapatır |
| AI_SELALL | TUMUNUSEC | Tümünü seçer |
| VCADOUT, VCADIN, COORDIN, PNGOUT, PNGVIEW, SVGOUT, DXFR12OUT, QPRINT, DWGINFO | VCADKAYDET, VCADAC, KOORDINATAL, PNGVER, PNGGORUNUM, SVGVER, DXFR12, HIZLIYAZDIR, CIZIMBILGISI | Eskiden yalnız üst menüde olan dosya işleri |
| VOLTAGEDROP | GERILIMDUSUMU | Hesap paletini gerilim düşümünde açar |
| PALET_… | | Her palet için bir komut (ör. `PALET_LOADFLOW`) |

Şerit, menü ve palet komutları şeffaftır: süren bir komut kesilmez.

## Sistem değişkenleri

`MENUBAR` (0/1), `TOOLTIPS` (0/1), `TOOLTIPDELAY` (0–10 s, varsayılan 0,6), `RIBBONCONTEXTSELECT` (0/1), `RIBBONCONTEXTSELLIM` (varsayılan 2500), `RIBBONSTATE` (salt okunur). Şerit durumu, gizli sekme ve paneller `localStorage` `voltcad.menus` kaydındadır; bozuk kayıt varsayılana döner.

## Kurallar

- Her öğe komut motorundan geçer (`editor.run`): geçmiş, tekrar ve makro kaydı çalışır.
- Yeni menü öğesi, dışa aktarma ya da palet ekleyen eklenti `src/ui/menu/spec.js` içinde yer almalıdır; almazsa `tests/u5-menu.test.js` kırılır. Kullanıcı eklentilerinin öğeleri "Diğer" altında kendiliğinden görünür. Etiketinden komutu anlaşılmayan `registerMenuItem` çağrısına `cmd: 'KOMUT'` eklenir.
- Bağlamsal alanda Enter ya da odaktan çıkma uygular, Esc yazılanı bırakır. Seçim değişince alanlar yeni nesneye bağlanır.
- Kullanıcı kısaltması (acad.pgp) menüdeki bir komut adıyla aynıysa menü yine kendi komutunu çalıştırır.
- Simgeler özgündür; simgesi olmayan komut iki harfli kutuyla gösterilir.

## Sınırlar

- 900 px ve altında menü çubuğu ve şerit gösterilmez; dokunmatik kabuk ve komut arama kullanılır.
- Tarayıcıda Alt tuşu tarayıcınındır; menü çubuğuna fareyle ya da Tab ile girilir.
- Alt ile harf harf gezinme (KeyTips), şerit düzenini değiştirme ve şerit durumunun çalışma alanlarına kaydı yoktur. Klavye, fare ve sağ tık davranışı `CUI` ile değiştirilir ([cui.md](cui.md)).
