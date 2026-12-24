# Seçenekler penceresi (OPTIONS)

Kod: `src/options/schema.js` (saf: sekmeler, arama, taslak, profiller) · `src/options/sysvars.js` (değişkenler) · `src/options/cursor.js` (imleç) · `src/ext/options.js` (pencere, canlı uygulama) · testler `tests/u5-secenek.test.js`, `tests/u5-secenek-dom.test.js`. Klavye, fare ve menü özelleştirme: [cui](cui.md).

`OPTIONS` (`OP`, `SECENEKLER`, `PREFERENCES`) AutoCAD sekmeleriyle açılır. `+OPTIONS` sekme numarasıyla açar (0: Dosyalar).

## Pencere

- Her seçenek bir sistem değişkenine bağlıdır. Değişkenin adı ipucunda görünür; `SETVAR` ile ya da adını yazarak da değiştirilir.
- Değişiklikler **Uygula** ya da **Tamam**'a kadar taslaktır. **İptal** ve Esc taslağı atar. Geçersiz bir değer varken hiçbiri yazılmaz.
- **Sekmeyi sıfırla** o sekmeyi varsayılana döndürür; yine Uygula / Tamam ile yazılır.
- Arama kutusu etikette, grupta ve değişken adında arar. Sonuç yerinde değiştirilebilir.
- **çizim** işaretli seçenek çizimle birlikte saklanır, diğerleri kullanıcı tercihidir.
- Başka pencere açan düğme, bekleyen değişiklikleri önce uygular.

## Sekmeler

| Sekme | İçerik |
|---|---|
| Dosyalar | Otomatik kayıt ve günlük klasörü (salt okunur), yedek yazı tipi, SHX yükleme, güvenilir yollar, eklentiler, çizim stili tabloları, PGP |
| Görünüm | Tema, yazı boyutu, renkler (model, pafta, imleç, ızgara), imleç boyu, kilitli katman soldurması |
| Aç ve kaydet | Yeni çizimlerin biçimi (`SAVEFORMAT`) ve şablonu, otomatik kayıt aralığı, `.bak`, günlük, DWG kaydı, dış referans, kurtarma yöneticisi |
| Çizdir ve yayınla | Sayfa ayarı, stil tabloları, toplu yayın, önizleme |
| Sistem | Arka planda geometri, büyük dosya koruması, başlangıç ekranı, dil, dokunmatik, güvenlik |
| Kullanıcı tercihleri | Çift tık, sağ tık, CUI, tekerlek, ekleme birimleri, çizgi kalınlığı, otomatik tamamlama |
| Çizim yardımı | AutoSnap işaretçisi, açıklık, AutoTrack |
| Seçim | Seçim kutusu, kipler, önizleme, tutamaçlar |
| Profiller | Adlandırılmış seçenek takımları |

## Değişkenler

| Değişken | Varsayılan | İş |
|---|---|---|
| `CURSORSIZE` | 5 | Artı imlecin boyu, ekranın yüzdesi (100: tam ekran) |
| `CURSORTYPE` | 0 | 1: artı yerine işletim sistemi oku |
| `PICKBOX` | 3 | Seçim kutusunun yarı boyu (piksel); isabet payını da belirler |
| `ZOOMFACTOR`, `ZOOMWHEEL` | 60, 0 | Tekerlek hızı ve yönü |
| `MBUTTONPAN` | 1 | 0: orta düğme CUI'de atanan işi yapar |
| `DBLCLKEDIT` | 1 | 0: çift tık düzenleme açmaz |
| `TRACKPATH` | 0 | Hizalama yollarının gösterimi (0–3) |
| `LWDISPLAY`, `LWDEFAULT` | 0, 25 | Çizgi kalınlığını göster; varsayılan kalınlık (1/100 mm) |
| `INSUNITSDEFSOURCE`, `INSUNITSDEFTARGET` | 0, 0 | Birimsiz blok / çizim için varsayılan birim |
| `STARTMODE` | 1 | 0: başlangıç ekranı yerine boş çizim |
| `COLORTHEME` | 0 | 1: açık |
| `SELECTIONEFFECTCOLOR` | 0 | Seçim vurgusunun rengi (ACI) |
| `PICKSTYLE` | 1 | Grubu birlikte seç |

AutoCAD'de ortam ayarı olup değişkeni olmayanlar VoltCAD'e özgü `VC` adı taşır: `VCMODELBG`, `VCPAPERBG`, `VCLAYOUTBG`, `VCCURSORCOLOR`, `VCGRIDCOLOR`, `VCTRACKCOLOR`, `VCSNAPCOLOR`, `VCSNAPSIZE`, `VCUIFONT`, `VCCMDFONT`, `VCLWSCALE`. Renk `#RRGGBB` ya da `R,G,B` yazılır; boş değer temaya uyar.

Özel arka plan renginde siyah / beyaz çizgiler rengin parlaklığına göre okunur tarafı seçer. **AÇIK ZEMİN** düğmesi özel arka plan rengini kaldırır.

## Profiller

Profil bütün kullanıcı seçeneklerini saklar. Profil değiştirilince önceki profil güncel değerlerle kaydedilir. Şunlar profile girmez: çizimde saklananlar, otomatik kayıt / yedek / günlük ayarları, DWG'nin yerinde kaydı (`DWGINPLACE`, `DWGCTRLS`), güvenlik ayarları.

Dışa aktarılan dosya `{"format":"voltcad-options","version":1,…}` JSON'dur. İçe aktarılan dosyaya güvenilmez: yalnız bilinen seçenekler alınır, değerler doğrulanır, profil listeye eklenir ama kendiliğinden uygulanmaz. Palet düzeni için ayrı dosya vardır: [workspaces](workspaces.md).

## Sınırlar

- Yay ve daire yumuşaklığı (`VIEWRES`) yok: yaylar sabit parça sayısıyla çizilir.
- Çizim alanında kaydırma çubuğu yok.
- `COLORTHEME` çizim alanını değiştirir; panel ve pencereler şimdilik hep koyudur.
- `LWDISPLAY` AutoCAD'de çizimde saklanır, burada kullanıcı tercihidir.
- `CURSORSIZE` yalnız fare ve kalemde geçerlidir; dokunmatikte artı yalnız komut sürerken görünür.
- Destek ve şablon arama yolları eklenemez; tarayıcıda klasör yolu yoktur.
