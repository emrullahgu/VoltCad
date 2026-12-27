# SHX yazı tipleri, FONTALT ve eksik yazı tipi eşlemesi (Ü2.9)

**Dosyalar:** `src/shx/parse.js` (SHX ayrıştırıcı ve şekil yorumlayıcı), `src/shx/builtin.js` (yerleşik tek çizgili yazı tipi), `src/shx/registry.js` (yazı tipi kaydı, FONTALT / eşleme çözümlemesi, kod sayfası, dizilim, eksik yazı tipi raporu), `src/shx/store.js` (IndexedDB ve masaüstü klasör depoları, tembel yükleyici), `src/shx/encode.js` (SHX derleyicisi: test baytları), `src/ext/shxfonts.js` (komutlar, değişkenler, diyalog), `electron/ipc/shxfonts.cjs` (masaüstü SHX klasörü). <!-- geliştirici -->Çekirdekte küçük değişiklikler: `src/textltype.js` (`textProps` → `sx`/`bx`/`tf`, TrueType aile adı), `src/geometry.js` (yazı ilkeline taşınır; bloksuz ölçü yazısı STANDARD stilinin yazı tipi), `src/renderer.js` (tek çizgili çizim), `src/dxfpass.js` + `src/parsecore.js` (STYLE XDATA aile adı).<!-- /geliştirici --> Testler: `tests/shx-fonts.test.js`.

## Ne yapar
- **SHX stilleri gerçek glif geometrisiyle çizilir.** TEXT, MTEXT, ATTRIB ve ölçü yazısı; stilin yazı tipi `.shx` ise (txt, simplex, romans, isocp …) tuvalde tek çizgili (stroke) gliflerle çizilir. Genişlik faktörü, eğiklik, dönüş ve hizalama (sol / orta / sağ; taban, alt, orta, üst) uygulanır; karakter ilerlemeleri yazı tipinin kendi değerleridir.
- **SHX ayrıştırıcı:** `AutoCAD-86 shapes 1.0/1.1`, `unifont 1.0` ve `bigfont 1.0` dosyaları okunur. Şekil belirtimi baytlarının tamamı yorumlanır: 16 yönlü vektörler, kalem kaldır/indir, ölçek böl/çarp, konum sakla/geri al, alt şekil (unifont'ta iki baytlı, genişletilmiş büyük yazı tipinde konum ve yükseklikli), tekli ve çoklu öteleme, sekizlik yay, kesirli yay, şişkinlikli yay ve 14 (yalnız dikey yazıda çalışan komut).
- **Karakter eşlemesi:** unifont'ta kod noktası; normal SHX'te önce kod noktası, sonra AutoCAD özel kodları (127 °, 128 ±, 129 ⌀ — `%%d`, `%%p`, `%%c`), sonra windows-1254 baytı (Türkçe `ğ ş ı İ` …). Büyük yazı tipinde çift baytlı kodlar yazı tipi adından tahmin edilen kod sayfasıyla (GBK, Big5, Shift-JIS, EUC-KR) Unicode'a çevrilir; Latin karakterler ana yazı tipinden, Asya karakterleri büyük yazı tipinden (ana yazı tipinin yüksekliğine ölçeklenerek) çizilir.
- **Eksik karakter:** ana yazı tipinde olmayan karakter yerleşik yazı tipinden (aynı yüksekliğe ölçekli), o da yoksa `?` ile çizilir.
- **Yerleşik tek çizgili yazı tipi:** VoltCAD'e özgü, bu depoda tasarlandı (GPL-3.0-or-later). ASCII 32–126, Türkçe harfler, `° ± ⌀ Ø µ ² ³ × € ≤ ≥ Ω Δ φ` ve birleşik işaretli Latin harfleri (é, â, ñ, å, č … NFD ayrıştırmasıyla taban harf + işaret) kapsar.
- **TrueType stilleri:** DXF STYLE kaydındaki aile adı (XDATA `1001 ACAD`, `1000` aile, `1071` bayraklar: italik / kalın) okunur, CSS yazı tipi yığınının başına konur ve DXF yazımında geri yazılır (gidiş-dönüş). Aile adı okunduğu yazı tipi dosyasına bağlıdır: stilin yazı tipi değiştirilirse (STYLE diyaloğu, standart uygulama) ya da stil SHX'e çevrilirse eski aile ne ekranda kullanılır ne DXF'e yazılır. Aile adı yoksa dosya adından tahmin edilir: `OpenSans-SemiBoldItalic.ttf` → Open Sans, kalın, italik; `DejaVuSans.ttf` → DejaVu Sans. Bilinen dosya adları (arial, times, cour, calibri …) eskisi gibi eşlenir.

## Lisans ve yazı tipi kaynakları
- Autodesk SHX dosyaları (txt.shx, simplex.shx, romans.shx, gbcbig.shx …) tescillidir; VoltCAD bunları **dağıtmaz**. Lisansı açıkça GPL uyumlu olan ve SHX biçiminde hazır bir yazı tipi doğrulanamadı; bu yüzden pakette yalnız yerleşik çizgi yazı tipi vardır.
- Kullanıcı kendi SHX dosyalarını sağlar: **web**'de dosya yükleyerek (tarayıcıda saklanır, sunucuya gönderilmez), **masaüstünde** ayrıca bir SHX klasörü seçerek (ör. kendi AutoCAD kurulumunun `Fonts` klasörü). Klasör yolu `<userData>/shx-fonts.json` içinde durur; dosyalar yalnız gerektiğinde okunur.

## Çözümleme sırası
1. Yüklü / klasördeki aynı adlı SHX dosyası.
2. Kullanıcı eşlemesi (EKSIKFONT diyaloğu; hedef başka bir yüklü SHX ya da yerleşik yazı tipi).
3. `FONTALT` (yüklüyse).
4. Yerleşik tek çizgili yazı tipi.

Büyük yazı tipi için 1–2 uygulanır. Eşleme ve FONTALT kullanıcı tercihidir (çizime yazılmaz); STYLE kayıtlarındaki dosya adları değişmez, çizim aynen kaydedilir.

## Komutlar ve değişkenler
| Komut / değişken | İş |
|---|---|
| `EKSIKFONT`, `MISSINGFONTS`, `FONTMAP`, `YAZITIPIESLE` | Çizimdeki yazı tiplerini listeler (dosya, tür, stiller, durum: bulundu / eşlendi / FONTALT ile / yerleşik / bulunamadı); SHX satırında yüklü SHX ya da yerleşik yazı tipi, TrueType satırında yerine kullanılacak aile adı seçilir. Buradan SHX yüklenir, masaüstünde SHX klasörü seçilir / bırakılır, FONTALT değiştirilir |
| `SHXYUKLE`, `SHXLOAD` | SHX dosyası yükler (birden çok seçilebilir; SHX olarak ayrıştırılamayan dosya reddedilir) |
| `FONTALT` | Bulunamayan SHX yerine kullanılacak yazı tipi (varsayılan `simplex.shx`; yüklü değilse yerleşik yazı tipine düşülür). Kullanıcı tercihi |
| `VCSHXDRAW` | 1: SHX stilleri tek çizgili çizilir (varsayılan); 0: eski TrueType yaklaşımı (sans / serif / eş aralıklı aile) |

Çizim açıldığında dosyası bulunamayan TrueType ve büyük yazı tipleri (kullanıcı SHX sağladıysa SHX'ler de) bir bildirimle sayılır. STYLE diyaloğu SHX stilinin ekranda hangi yazı tipiyle çizildiğini gösterir.

## Güvenlik
SHX dosyası güvenilmez girdi sayılır: en çok 16 MB, 70 000 şekil; glif başına 200 000 adım, 60 000 nokta, 10 alt şekil derinliği, 32 konum yığını. Dosya bir kez kopyalanır ve tanımlar bu kopyanın görünümleri olarak tutulur: büyük yazı tipi dizininde aynı baytlara işaret eden binlerce girdi belleği dosya boyutunun üstüne çıkaramaz (aynı tanım bir kez ayrıştırılır, şekil adı 255 karakterle sınırlı). Glif önbelleği yazı tipi başına en çok 2 milyon noktadır. Bozuk başlık / kesik dosya `ShxError` ile reddedilir; bozuk belirtim sınırda yarıda kesilir. Masaüstü IPC'si yol kabul etmez: klasör yalnız ana süreçteki iletişim kutusuyla seçilir, okunacak ad süzülür ve yalnız o klasördeki `.shx` dosyaları okunur.

## Sınırlar
- **Doğrulanmamış biçim ayrıntıları:** <!-- geliştirici -->Test SHX baytları depoda üretilir (üçüncü taraf dosya indirilmez).<!-- /geliştirici --> Normal şekil dosyası düzeni ve kılavuzdaki belirtim örnekleri (DBOX vektörleri, `10,(1,-032)` sekizlik yay, `11,(56,28,0,3,012)` kesirli yay: 54,84° → 94,92°) elle dizilmiş baytlarla sınanır. Şunlar ise yalnız ayrıştırıcı ile derleyicinin (`src/shx/encode.js`) birbiriyle uyumuyla sınanır ve kullanıcının sahip olduğu gerçek bir dosyayla karşılaştırılana kadar **doğrulanmamış** sayılmalıdır: büyük yazı tipi başlık sırası ve 8 baytlık dizin girdileri (kodun bayt sırası dâhil), saat yönündeki (eksi işaretli) kesirli yayda baş/son ofsetlerinin uygulanışı, büyük yazı tipindeki genişletilmiş `7,0` alt şekli ve unifont başlığı.
- PDF, SVG, önizleme ve yazdırma da SHX yazıyı tek çizgili basar; PDF'te üstünde görünmez, aranabilir yazı bulunur. SHX'te olmayan Unicode karakterli yazı, kapsayan bir sistem yazı tipi varsa onunla basılır.
- MTEXT satır kaydırma ve yazı sınır kutusu Arial ölçümüyle hesaplanır (SHX genişlikleri farklıysa seçim kutusu ve kaydırma yaklaşık kalır).
- Dikey yazı (STYLE bayrak 4) SHX stilli TEXT ve özniteliklerde alt alta çizilir: harf aralığı yazı yüksekliğinin 1,5 katıdır, altı / üstü çizili gösterilmez. Şekil dosyasının dikey kip komutu (14) kullanılmaz; yazı tipinin kendi dikey ofsetleri uygulanmaz.
- Büyük yazı tipi kod sayfası yazı tipi adından tahmin edilir; `$DWGCODEPAGE` henüz kullanılmıyor.
- Şekil dosyası stilleri (STYLE bayrak 1, karmaşık çizgi tipi şekilleri) bu birimde çizilmez.
