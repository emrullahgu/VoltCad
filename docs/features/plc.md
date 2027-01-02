# PLC atama listesi, adres şablonları, PLC kuralları ve G/Ç sayımı (Dalga 2e-13)

**Dosyalar:** `src/plc.js` (model, adres şablonları, adres dağıtımı, ayrıştırma, atama listesi, otomatik atama, bulgular, dışa aktarma, kart genel bakış çizimi, belgeye yazım), `src/plcsize.js` (ön proje G/Ç sayımı, kart boyutlandırma, çizimden sayım), `src/rules/plc.js` (kural paketi `plc`), `src/plcdxf.js` (DXF `VOLTCAD_PLC` XRECORD'u), `src/ext/plc.js` (komutlar, pencereler, kalıcılık kayıtları, rapor bölümü). Veri: `data/plc-addr/*.json` (dört genel adres şablonu), `data/io-typicals.json` (örnek G/Ç tipikleri). <!-- geliştirici -->Ortak dosyada tek değişiklik: `src/parser.worker.js` XRECORD'u okuyan bir içe aktarma ve bir alan (`plc:`).<!-- /geliştirici --> Testler: `tests/plc.test.js`, `tests/plc-rules.test.js`, `tests/plcsize.test.js`, `tests/plc-ext.test.js`.

Araştırma dayanağı: `docs/arastirma/2026-12-01-diger-araclar-entegrasyonu.md` §5 ve §8.1 satır 2e-13. Bağımlılık: 2c-3 (`src/refdes.js`, `src/devtag.js` — cihaz tanımı), 2c-10 (`src/devices.js` — işlevler). Klemens ve damar alanlarının pencerede kutusu yoktur: atama listesi XLSX'inde doldurulup `PLCGERIOKU` ile okunur ([plcpages](plcpages.md)), yoksa boş kalır; tel numarası ve klemens planından (2c-11) kendiliğinden doldurulmaz.

> **Markalar.** Komut, menü ve şablon adlarında hiçbir PLC üreticisinin ya da yazılımının adı kullanılmaz. Şablonlar nötr adlıdır ("bayt-bit", "boyut önekli IEC", "sözcük-kanal", "raf.yuva.kanal") ve hiçbir üreticinin resmî adres tablosu değildir. VoltCAD hiçbir PLC programlama aracının arayüzünü çağırmaz, onların dosya biçimlerini taklit etmez.

## Ne yapar
- **PLC modeli:** istasyonlar (işlemci ya da uzak G/Ç), raf/yuvadaki kartlar (DI, DO, DIO, AI, AO; işlemci, güç kaynağı, haberleşme kartı yer tutucu olarak) ve kanallara bağlı noktalar (sembol, veri tipi, açıklama, cihaz DT'si, bağlı işlev, klemens, damar, yedek işareti).
- **Adres şablonları ve otomatik adresleme:** kartlar raf/yuva sırasıyla şablonun başlangıç adreslerinden dizilir; sabit başlangıçlı kartlar yerinde kalır, ötekiler ilk boş hizalı aralığa yerleşir. Adresler sürekli hesaplanır (kart eklemek, silmek, kanal sayısını değiştirmek listeyi hemen günceller); istenirse "sabitle" ile dondurulur.
- **Atama listesi:** her kanal bir satırdır (boş kanallar dahil): istasyon, kart, kanal, G/Ç türü, adres (otomatik ya da elle), sembol, veri tipi, açıklama, cihaz (DT), sayfa/sütun, yedek. Tablo pencerede düzenlenir, CSV/XLSX'e yazılır, CSV'den geri okunur.
- **Cihazlarla bağ:** nokta cihazın tam tanımını (`=AYD+TP1-K1`) ve isteğe bağlı olarak işlevin UID'sini taşır. Sayfa/sütun bu işlevden (yoksa cihazın ana işlevinden) okunur. PLCATA, seçili ya da atanmamış cihazları tipik sinyalleriyle boş kanallara atar.
- **Kurallar:** çift adres (bit örtüşmesi dahil), aralık çakışması, raf/yuva çakışması, geçersiz elle adres, kart dışı kanal, veri tipi / yön uyuşmazlığı, sinyal türü, çıkış akımı, IEC 61131-3 tanımlayıcı kuralı, çift sembol, çizimde olmayan cihaz, yedek oranı, atanmamış kanal ve atanmamış cihaz. Bulgular Mesajlar paletine düşer.
- **Dışa aktarma:** etiket tablosu CSV, atama listesi XLSX, PLCopen XML değişken listesi (tc6_0201 ve IEC 61131-10 taslak profili), genel SCADA etiket CSV'si.
- **Kart genel bakışı:** her istasyon için raf görünüşü ve kart başına kanal tablosu çizime düz nesneler (LINE, LWPOLYLINE, TEXT; katman `VC-PLC`) olarak yerleştirilir.
- **G/Ç sayımı:** tipik cihazlardan (motor yol verici 2 DI + 1 DO …) G/Ç ihtiyacı, yedek oranı ve kart sayısı; adetler çizimden önerilir; sonuç CSV'ye yazılır ya da kart olarak modele eklenir.

## Komutlar
| Komut | İş |
|---|---|
| `PLC`, `PLCKART`, `PLCCARDS` | İstasyon ve kart düzenleyici: proje adres şablonu, yedek hedefi %, sembol deseni; istasyon adı, DT, konum, şablon, uzak G/Ç bağlantısı (üst istasyonun adres alanını paylaşır), saha veri yolu notu; kart tablosu (raf, yuva, tür, kanal, sinyal, sabit başlangıç, DIO çıkış başlangıcı, adres aralığı, DT, katalog kimliği, kanal / grup akım sınırı). Çakışmalar pencerede kırmızı yazılır |
| `PLCLISTE`, `PLCLIST`, `PLCTABLO` | Atama listesi düzenleyici: istasyon / G/Ç türü / metin süzgeci, "yalnız atanmış", "Eksik sembolleri üret" (cihazı olan boş sembollü satırlar), "CSV'den oku". DIO kanalında yön seçilir. Geçersiz tanımlayıcı kırmızı gösterilir |
| `PLCATA`, `PLCASSIGN` | Seçim varsa seçili DT'li cihazlar, yoksa çizimde G/Ç bekleyen ve henüz hiçbir noktaya bağlı olmayan cihazlar listelenir. Her cihaz için tipik seçilir (çizimden önerilir); sinyaller uygun karttaki ilk boş kanala yazılır (tek çalışma kopyası, kart başına dolu kanal kümesi; büyük çizimde de doğrusal süre) |
| `PLCADRES`, `PLCADDR` | Yeniden paketle (sabit başlangıçları sil) · Hesaplanan adresleri sabitle · Yalnız elle adresleri sil; kapsam: tüm istasyonlar ya da bir adres alanı |
| `PLCCIZ`, `PLCÇİZ`, `PLCGENEL`, `PLCDRAW` | Genel bakışın sol üst köşesi tıklanır (önizleme kutusu gösterilir); tek geri alma adımıyla eklenir |
| `PLCDISA`, `PLCDIŞA`, `PLCEXPORT` | Biçim seçilir: etiket CSV, XLSX, PLCopen XML (tc6_0201), IEC 61131-10 XML (taslak), SCADA CSV |
| `IOSAYIM`, `IOCOUNT`, `GCSAYIM` | Tipik × adet tablosu (adetler çizimden önerilir), yedek %, kart kanal sayıları; sonuç tablosu ve kurulu modelle karşılaştırma. "CSV kaydet" ya da "Kartları modele ekle" (yeni istasyon: PS + CPU + hesaplanan kartlar) |

`PLCADRES` dışındaki komutlar **Elektrik → PLC** menüsünde de vardır; `PLCADRES` yalnız komutla açılır. Model değişiklikleri pencerelerde çalışma kopyası üzerinde yapılır; **Kaydet** tek geri alma adımı açar (journal `cmd`: komut adı). Elektrik hesap raporunun "Ek hesaplar" bölümüne istasyon başına kart tablosu ve kullanım özeti eklenir.

## Veriler
Model belgesinde `doc.vcPlc` (yoksa model boştur):

```text
{ v: 1, template: 'byte-bit', templates: [kullanıcı şablonları], settings: { spareMin: 10, nameTpl: '{DT}_{S}' },
  stations: [{ uid, name: 'A1', dt: '-A1', loc: '+S1', template: '', parent: '', bus: '', comment }],
  cards:    [{ uid, station, rack, slot, kind: 'DI'|'DO'|'DIO'|'AI'|'AO'|'CPU'|'PS'|'CP', channels, sigType: '24VDC'|'230VAC'|'4-20mA'|'0-10V'|'PT100',
               start: birim no | null, startQ: DIO çıkış başlangıcı | null, partId, dt, comment, chCurrent, groupCurrent }],
  points:   [{ uid, card, ch, dir: 'I'|'Q' (yalnız DIO), symbol, dataType, comment, commentEn, device: '=AYD+TP1-K1', fnUid,
               terminal, core, spare, addr: elle adres | '', sigType, current }] }
```

- Kanal başına en çok bir nokta vardır. Boşalan nokta silinir (yalnız yönü Q olan DIO kanalı yön bilgisi için tutulur).
- başlangıç adresi boşsa kart otomatik yerleşir. `startQ` yalnız `start` doluyken DIO kartının çıkış alanında kullanılır.
- üst istasyonu seçilmiş istasyon uzak G/Ç'dir: kök istasyonun adres alanını ve şablonunu paylaşır. Döngüler yüklemede kırılır.
- Sınırlar: 64 istasyon, 2000 kart, 20000 nokta, kart başına 256 kanal, 20 kullanıcı şablonu. Yüklenen her veri doğrulanır; bilinmeyen kart türü DI olur, bilinmeyen sinyal / veri tipi boşaltılır, kartı olmayan nokta atılır, yinelenen UID yenilenir.

### Nerede saklanır

PLC modeli `.vcad` ve DXF 2004 dosyasıyla taşınır. Modelsiz bir DXF açılınca önceki çizimin modeli kalmaz.

- <!-- geliştirici -->`.vcad`: yerel kanca `plc` (`o.docExt.plc`).<!-- /geliştirici -->
<!-- geliştirici -->
- DXF 2004: OBJECTS bölümünde kök sözlüğe bağlı `VOLTCAD_PLC` XRECORD'u (90 sürüm, 300 ASCII JSON parçaları; ASCII dışı karakterler `\uXXXX`). Okuma `src/parser.worker.js` → `db.plc` → yükleme kancası. Model yoksa kayıt yazılmaz; DXF açılınca önceki çizimin modeli silinir. Biçim, `VOLTCAD_REFDES` ile aynıdır.
<!-- /geliştirici -->

## Adres şablonları ve formüller
Adres söz dizimi **IEC 61131-3:2013 madde 6.5.5** (doğrudan temsil edilen değişkenler): `%` + konum öneki (`I` giriş, `Q` çıkış, `M` bellek) + isteğe bağlı boyut öneki (`X` bit, `B` bayt, `W` sözcük, `D` çift sözcük, `L` uzun sözcük) + noktayla ayrılmış hiyerarşik alanlar. Hiyerarşik alanların anlamı standartta uygulamaya bırakılmıştır; şablonlar bu anlamı tanımlar. `parseAddress` söz dizimini ayrıştırır, `addressSpan` şablonun bit uzayına çevirir.

| Şablon (`data/plc-addr/`) | Sayısal | Analog | Başlangıç (DI/DO/AI/AO) |
|---|---|---|---|
| `byte-bit` — Bayt-bit | `%I{bayt}.{bit}` (8 bit/birim) | `%IW{bayt}` (birim = bayt, kanal 16 bit → 2 bayt adım) | 0 / 0 / 64 / 64 |
| `iec-x` — Boyut önekli IEC | `%IX{bayt}.{bit}` | `%IW{sözcük}` (birim = sözcük) | 0 / 0 / 0 / 0 (ortak alan) |
| `word-ch` — Sözcük-kanal | `%I{sözcük}.{kanal:2}` (16 kanal/birim) | `%IW{sözcük}` | 0 / 0 / 0 / 0 |
| `rack-slot` — Raf.yuva.kanal | `%IX{raf}.{yuva}.{kanal}` | `%IW{raf}.{yuva}.{kanal}` | (sayaç yok) |

Şablon alanları: `mode` (`linear` | `slot`), `digital {unitBits, format}`, `analog {unitBits, chBits, format}`, `start {DI, DO, AI, AO}` (birim no), `dataTypes {digital, analog}`. Biçim belirteçleri: `{A}` alan (I/Q), `{U}` birim no, `{B}` bit, `{B2}` iki haneli bit, `{R}` raf, `{S}` yuva, `{C}` kanal. Kullanıcı şablonu eklenebilir (aynı kimlik yerleşiği gölgeler).

**Dağıtım (doğrusal şablonlar).** Her adres alanı (kök istasyon + uzak G/Ç'leri) ve her konum (I, Q) için ortak bir bit uzayı vardır:
- Sayısal kartın kapladığı bit: `L = ⌈n / u_d⌉ · u_d` (n kanal, u_d sayısal birim biti). Hizalama `u_d`.
- Analog kartın kapladığı bit: `L = n · c_a` (c_a kanal biti, 16). Hizalama `max(u_a, c_a)`.
- Sabit kart: Başlangıç = birim no · u (DIO kartının çıkışları için ayrıca girilir). Örtüşen sabit kartlar `PLC.OVERLAP` olur.
- Otomatik kart: `pos = hizala(max(start_tür · u, aynı sınıf ve alandaki son kartın sonu))`; bu aralık doluysa engelin sonuna hizalanarak ilerlenir.
- Kanal adresi: sayısal `bit = from + ch` → birim `⌊bit / u_d⌋`, bit `bit mod u_d`; analog `bit = from + ch · c_a` → birim `⌊bit / u_a⌋`.
- Elle yazılan boyut önekli tek alanlı adres (`%IB k`, `%IW k`, `%ID k`, `%IL k`) → `from = k · b`: bayt adresli şablonda (`u_a = 8`, ör. `byte-bit`) `b = 8` (her boyut bayt numarasıyla); boyut indeksli şablonda (`u_a > 8`, ör. `iec-x`, `word-ch`) `b` önekin kendi boyutudur (B 8, W 16, D 32, L 64) — analog biçimin kendi öneki her zaman `u_a` kullanır. Böylece `iec-x`'te `%IB3` ile `%IX3.0…%IX3.7` aynı bitlerdir ve `PLC.DUPADDR` bunu yakalar.
- Ortak bit uzayı sayesinde `%IW64` ile `%I64.0 … %I65.7` aynı bitler sayılır (bayt-bit şablonunda). `PLC.DUPADDR` bu örtüşmeyi de bildirir.

**Hiyerarşik şablon.** Adres doğrudan raf/yuva/kanaldan yazılır; çakışma yalnız aynı raf/yuvanın iki kart tarafından kullanılmasıdır (`PLC.SLOT`).

**Örnek (bayt-bit):** PS, CPU, DI16, DO8, AI4, DI12, DIO8 → `%I0.0…%I1.7`, `%Q0.0…%Q0.7`, `%IW64…%IW70`, `%I2.0…%I3.3`, `%I4.0…%I4.7 · %Q1.0…%Q1.7` (testte sabitlenmiştir).

## Sembol adları (IEC 61131-3 tanımlayıcı)
Kural **IEC 61131-3 madde 6.1.2**'ye dayanır (kendi ifademizle): harf ya da alt çizgiyle başlar; yalnız ASCII harf, rakam ve alt çizgi içerir; ardışık iki alt çizgi ve sonda alt çizgi olmaz; anahtar sözcük (BOOL, IF, DO, VAR …) olamaz. Tanımlayıcılar büyük/küçük harf duyarsızdır; çift sembol denetimi buna göre yapılır.

Otomatik sembol: ad deseni varsayılan `{DT}_{S}`: `{DT}` cihazın tam tanımı, `{P}` yalnız ürün kodu (`-M1`), `{S}` tipik sinyal soneki. Sonuç tanımlayıcıya çevrilir (Türkçe harfler sadeleşir, geçersiz karakterler `_`, rakamla başlıyorsa başa `_`): `=AYD+TP1-M1` + `CALIS` → `AYD_TP1_M1_CALIS`.

Veri tipleri (madde 6.4.2 temel tipleri): sayısal kanal `BOOL`; analog kanal (16 bit) `INT`, `UINT`, `WORD` (ve 8 bitlikler). Boş bırakılırsa şablonun varsayılanı (`BOOL` / `INT`) kullanılır.

## Kurallar (paket `plc`, Mesajlar paleti)
| Kod | Şiddet | Ne zaman | Dayanak |
|---|---|---|---|
| `PLC.DUPADDR` | hata | Aynı adres (aynı adres alanında) birden çok kullanılan kanalda; ya da elle adres başka bir kullanılan kanalın bitleriyle örtüşüyor | IEC 61131-3 6.5.5 |
| `PLC.OVERLAP` | hata | Sabit başlangıçlı kartların adres aralıkları çakışıyor | IEC 61131-3 6.5.5 |
| `PLC.SLOT` | hata | Aynı raf/yuvada iki kart. Hiyerarşik şablonda her G/Ç kartı; öteki şablonlarda yalnız aynı türden iki kart (işlemci üstü giriş ya da karma kart aynı yuvada olabilir) | — |
| `PLC.ADDR` | hata | Elle adres şablonda anlaşılamıyor ya da yanlış alanda (girişte `%Q…`) | IEC 61131-3 6.5.5 |
| `PLC.CHANNEL` | hata | Nokta kartın kanal sayısının dışında (kanal sayısı azaltıldı) — veri silinmez | — |
| `PLC.TYPE` | hata | Sayısal kanalda BOOL dışı tip; analog kanalda sığmayan / uygunsuz tip (REAL …); bağlı işlevin yönü yanlış (bobin / lamba girişte, kontak / buton çıkışta) | IEC 61131-3 6.4.2, 6.5.5 |
| `PLC.SIGNAL` | uyarı | Noktanın sinyal türü kartınkiyle uyuşmuyor ya da analog sinyal sayısal kanalda | — |
| `PLC.CURRENT` | uyarı | Çıkış noktası akımı kanal sınırını ya da kart toplamı grup sınırını aşıyor (sınırlar kartta girilirse) | — |
| `PLC.IDENT` | uyarı | Sembol geçerli tanımlayıcı değil | IEC 61131-3 6.1.2 |
| `PLC.DUPSYM` | hata | Aynı sembol (büyük/küçük harf duyarsız) birden çok kanalda | IEC 61131-3 6.1.2 |
| `PLC.DEVMISSING` | uyarı | Noktanın cihazı ya da bağlı işlevi (UID) çizimde yok | IEC 81346-1 |
| `PLC.SPARE` | uyarı | İstasyon × G/Ç türü için `(toplam − kullanılan) / toplam` < yedek sınırı (0: kapalı) | proje kabulü |
| `PLC.FREE` | bilgi | Kartta atanmamış ve yedek işaretlenmemiş kanal var | — |
| `PLC.SAYFAESKI` | uyarı | Üretilmiş kart sayfasındaki sembol, adres, cihaz ya da sayfa/sütun yazısı atama listesinden farklı (`PLCSAYFA` yeniler) | — |
| `PLC.UNASSIGNED` | bilgi | Çizimde bir tipiğe eşlenen cihaz hiçbir noktaya bağlı değil (model kart içeriyorsa) | — |
| `PLC.TEMPLATE` | uyarı | Proje ya da istasyon şablonu bulunamadı (varsayılan kullanılır) | — |

Bulgu kimliği kartın/noktanın UID'sinden türetilir; aynı sorun yeniden denetimde aynı kimliği alır (yok sayma kalıcıdır). İşlev yönü bulgusu işlevin UID'sini taşır (tıklanınca seçilir).

## Dışa aktarma biçimleri
- **Etiket tablosu CSV** (`;` ayraçlı, UTF-8 BOM, Excel Türkçe ayarı): Sembol, Adres, Veri tipi, Açıklama, Açıklama (EN), Cihaz (DT), Sayfa/Sütun, İstasyon, Kart, Kanal, G/Ç, Sinyal, Klemens, Damar, Yedek. Varsayılan yalnız atanmış ve yedek kanallar; "boş kanalları da yaz" seçilebilir.
- **XLSX**: "Atama listesi" (süzgeçli, başlık dondurulmuş) + "Kartlar" sayfaları (`src/xlsx.js`).
- **PLCopen XML — tc6_0201**: `http://www.plcopen.org/xml/tc6_0201` ad alanı; her istasyon bir `resource`, G/Ç'ler `globalVars` içinde `variable name=… address=…` + `type` + `documentation` (xhtml). Yalnız sembollü kanallar yazılır. Kaynak: PLCopen TC6 XML v2.01 teknik belgesi.
- **IEC 61131-10 XML (taslak profil)**: `www.iec.ch/public/TC65SC65BWG7TF10` ad alanında `Project / Instances / GlobalNamespace / Configuration / Resource / GlobalVars / Variable`. tc6_0201 ile tam uyumlu değildir; **şema yolu ve öğe adları hedef aracın XSD'siyle doğrulanmalıdır**.
- **Genel SCADA etiket CSV** (`,` ayraçlı, BOM'suz UTF-8): Tag, Address, DataType, Description, Device, Station, Access (giriş `R`, çıkış `RW`), Group (`istasyon_G/Ç`). Belirli bir SCADA ürününün içe aktarma biçimi değildir; sütun eşlemesi hedef araçta yapılır.
- **CSV'den geri okuma** (PLCLISTE → "CSV'den oku"): başlıklar adla eşlenir (Sembol/Symbol/Tag, Adres/Address, Veri tipi/DataType/Type, Açıklama/Comment/Description, Cihaz (DT)/Device); satır, adresi eşleşen kanala yazılır; bulunamayan adresler bildirilir. İstasyon sütunu doluysa adres yalnız o istasyonda aranır; adres yine birden çok kanaldaysa Kart ve Kanal sütunları ayırır, belirsiz satır yazılmaz ve bildirilir. Şablonun varsayılan veri tipi elle girilmiş sayılmaz (boş kanal boş kalır).

## G/Ç sayımı (IOSAYIM, `src/plcsize.js`)
Proje kabulü olan basit hesap (standart formülü değildir):

```text
ihtiyaç_k  = Σ adet_i · sinyal_i,k                    (k ∈ DI, DO, AI, AO)
yedekli_k  = ⌈ ihtiyaç_k · (1 + yedek / 100) ⌉
kart_k     = ⌈ yedekli_k / kanal_k ⌉ ,   kurulu_k = kart_k · kanal_k
gerçek yedek_k = (kurulu_k − ihtiyaç_k) / kurulu_k
```

Örnek (testte): 10 motor yol verici (2 DI + 1 DO) + 2 sürücü (3 DI + 2 DO + 1 AI + 1 AO) + 3 özel analog ölçüm, yedek %20 → ihtiyaç DI 26, DO 14, AI 5, AO 2 → yedekli 32 / 17 / 6 / 3 → 16/16/8/4 kanallı kartlarla 2 + 2 + 1 + 1 kart.

`data/io-typicals.json` **örnek/genel veridir**: sinyal sayıları yaygın proje alışkanlığından kendi ifademizle derlenmiştir; hiçbir üreticinin ya da standardın tablosu değildir. Tipikler: motor yol verici (direkt, çift yön, yıldız-üçgen), frekans konvertörlü sürücü, kontaktör/röle, kesici durumu, aç/kapa ve oransal vana, buton, lamba, seviye anahtarı, analog verici, PT100, dedektör, darbe sayacı, ısıtıcı. `match` alanı çizimden sayım içindir (blok adı ya da IEC 81346 sınıf harfi önekiyle): şema motoru / tek hat motoru, bobin (KF), buton (şema), lamba (PF). Bina tesisatı sembolleri (anahtar, dedektör, sayaç) bilerek eşlenmez; adetler pencerede elle düzeltilir.

Çizimden sayımda şema ana işlevleri ve sınıf harfli semboller tam DT'ye göre tekilleştirilir (aynı motorun tek hat ve şema gösterimi bir kez sayılır); DT'siz semboller tek tek sayılır.

## Varsayımlar ve sınırlar
- Adres alanının bayt/sözcük anlamı şablon kabulüdür; gerçek donanımın adres haritası (ör. işlemcinin dahili G/Ç'si, haberleşme modüllerinin rezerve alanları) kullanıcı tarafından sabit başlangıçla girilir.
- 32 bitlik analog kanal (`DINT`, `REAL`) için şablonda kanal boyu 32 bit olmalıdır; yerleşik şablonlar 16 bittir.
- DIO kartının her kanalı tek yönlüdür; giriş ve çıkış alanının ikisi de kanal sayısı kadar yer kaplar.
- 24 V DC bütçesi, L+/M beslemesi ve DO ortak (common) grupları bu birimde denetlenmez (E22 güç bütçesi işiyle birlikte yapılacaktır); kanal ya da grup akımı girilirse yalnız akım sınırı denetlenir.
- Klemens ve damar alanları yalnız atama listesi geri okunarak (`PLCGERIOKU`) girilir; kablo listesiyle eşitleme yoktur.
- Kart / kanal şema sayfaları (PLCSAYFA), XLSX'ten UID ile geri okuma ve fark (PLCGERIOKU), alarm listesi (PLCALARM) ve SCADA mimik SVG'si (PLCMIMIK) <!-- geliştirici -->Dalga 3C'de eklendi: <!-- /geliştirici -->`docs/features/plcpages.md` (atama listesi XLSX'inin son sütunu "Kimlik" bunun içindir). AutomationML, OPC UA NodeSet, GSDML/ESI okunmaz; genel bakış çizimi düz nesnelerden oluşur, modelle canlı bağlı değildir (yeniden çizilmelidir).
- IEC 61131-10 profili taslaktır; PLCopen tc6_0201 profili çoğu araçla daha uyumludur. İki çıktı da yalnız değişken listesidir (POU, görev, donanım yapılandırması yazılmaz).
- Standart metni kopyalanmamıştır: yalnız madde numarası ve söz dizimi kuralları kendi ifademizle uygulanmıştır.
