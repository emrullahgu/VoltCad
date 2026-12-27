# Çizim stili tabloları (CTB / STB)

AutoCAD'deki gibi, PDF çıktısında nesnelerin nasıl basılacağını bir **çizim stili tablosu** belirler. İki tür vardır:

- **CTB (renge bağlı):** ACI 1–255 renklerinin her biri için bir stil. Kırmızı çizgi, tablonun 1 numaralı stilinin ayarlarıyla basılır. ACI dışı gerçek renkler en yakın ACI renginin stilini alır.
- **STB (adlandırılmış):** adı olan stiller (`Normal`, `Kalın`…). Stil katmana ya da nesneye atanır.

## Komutlar

| Komut | Ne yapar |
|---|---|
| `STYLESMANAGER`, `CTB`, `CIZIMSTILLERI`, `ÇİZİMSTİLLERİ`, `PLOTSTYLETABLES` | Tablo yöneticisini açar. Dosya ve Biçim menülerinde, şeritte Çıktı → Çizdir panelinde "Çizim stili tabloları". |

Yöneticide:

- **Bu çizimin tablosu:** PDF çıktısına uygulanacak tablo. "Yok" seçiliyse eski davranış geçerlidir (yazdırma diyaloğundaki Siyah-beyaz seçeneği). Tablo seçiliyken Siyah-beyaz seçeneği yok sayılır ve nesne kalınlıkları her zaman çizdirilir: stil "nesne kalınlığı" diyorsa, yazdırma diyaloğundaki çizgi kalınlığı seçeneği kapalı olsa bile nesnenin ya da katmanın kalınlığı kullanılır (AutoCAD gibi).
- **İçe aktar…:** AutoCAD ya da başka bir programın `.ctb` / `.stb` dosyasını okur. Tablo bu bilgisayarda saklanır.
- **Dışa aktar…:** seçili tabloyu `.ctb` / `.stb` olarak kaydeder (AutoCAD'e kopyalanabilir).
- **Kopyala, Yeni CTB, Yeni STB, Sil:** kullanıcı tabloları. Yerleşik tablolar silinemez ve doğrudan değiştirilemez. Düzenlenince kopyası kaydedilir; düzenlenen tablo çizimin etkin tablosuysa çizim kopyaya geçer. Başka bir kullanıcı tablosunun adıyla kaydederken onay sorulur.
- **Düzenle…** (ya da listede çift tık): tablo editörü.
- **Katman çizim stilleri:** etkin tablo STB ise her katmana bir stil atanır. Atanmayan katmanlar `Normal` stiliyle basılır.

## Editör (form görünümü)

Soldaki listeden bir ya da birden çok stil seçilir. Birden çok stil seçiliyse yalnız değiştirilen alanlar hepsine yazılır (ör. 1–7 seçip kalınlığı 0,35 mm yapmak).

| Alan | Etkisi |
|---|---|
| Renk | Nesne rengi ya da sabit renk (ör. siyah). |
| Gri tona çevir | Renk parlaklığına göre griye çevrilir. |
| Titreme (dither) | Dosyada saklanır. Vektör PDF'te etkisi yoktur. |
| Yoğunluk (%) | 100 tam renk, 0 beyaz. Yarı ton için 30–60 kullanılır. |
| Çizgi tipi | Nesne çizgi tipi ya da kâğıt ölçekli 30 sabit desenden biri. Ölçek çarpanı işaretliyse desen uzunlukları çarpanla büyür. |
| Kalınlık | Nesne kalınlığı ya da tablodaki değerlerden biri (mm). |
| Çizgi ucu / birleşimi | Düz, kare, yuvarlak. Elmas PDF'te yuvarlak basılır. |
| Dolgu | Dolu taramalar ve SOLID nesneleri için: dolu, dama, kafes, baklava, yatay, dikey, eğik çubuklar, kare nokta. |
| Kalınlık tablosu | Tablonun kalınlık değerleri (mm, boşlukla ayrılmış, en çok 26). |

## Varsayılan tablolar

Bu tabloları VoltCAD ekibi yazdı (GPL-3.0-or-later). Hepsi `data/plotstyles/` altında da dosya olarak bulunur:

| Tablo | İçerik |
|---|---|
| `monochrome.ctb` | Tüm renkler siyah, kalınlık ve çizgi tipi nesneden ("Nesne çizgi kalınlıkları" kapalıyken de). |
| `grayscale.ctb` | Renkler gri tona çevrilir, kalınlık nesneden. |
| `voltcad.ctb` | Her şey nesneden (renkli çıktı). |
| `voltcad-kalem.ctb` | Siyah çıktı, renge göre kalem: 1 → 0,18; 2 → 0,25; 3 → 0,35; 4 → 0,50; 5 → 0,70; 6 → 0,13; 7 → 0,25; 8 → 0,13; 9 → 0,09 mm. 8, 9 ve 250–255 yarı ton basılır. |
| `voltcad.stb` | Normal, Siyah, Kalın (0,50), İnce (0,13), Yarı ton (%50), Kesikli, Gri ton. |

Dosyaları yeniden üretmek için: `node tools/build-plotstyles.mjs` (`--check` güncelliği denetler).

## Saklama

- Çizimin etkin tablosu ve katman stilleri `.vcad` içinde `plotstyle` olarak saklanır. Etkin tablo bir kullanıcı tablosuysa tablonun kendisi de çizime gömülür: çizim başka bilgisayarda aynı çıktıyı verir. O bilgisayarda (ya da aynı oturumda açık başka bir çizimde) aynı adlı ama içeriği farklı bir tablo varsa gömülü tablo yeni bir adla (ör. `ofis-1.ctb`) eklenir, çizim ve onu kullanan sayfa ayarları ona bağlanır ve bir ileti gösterilir.
- Kullanıcı tabloları bu bilgisayarda tarayıcı deposunda (localStorage) tutulur, en çok 64 tablo. Hiçbir veri ağa gönderilmez.
- Paftadan (layout) basılırken model belgesinin ayarı geçerlidir.
- Sayfa ayarına bağlı tablo adı DXF'te okunur ve yazılır (LAYOUT / PLOTSETTINGS grup 7). DWG'den okunmaz.

## Dosya biçimi

`.ctb` / `.stb` dosyası 60 baytlık bir başlık ve zlib ile sıkıştırılmış bir metinden oluşur:

1. 48 bayt: `PIAFILEVERSION_2.0,CTBVER1,compress\r\npmzlibcodec` (STB için `STBVER1`)
2. 3 × uint32 (küçük uç): sıkıştırılmış gövdenin adler32 sağlaması, açılmış uzunluk, sıkıştırılmış uzunluk
3. zlib akışı: `anahtar=değer` satırları ve `ad{ … }` blokları. Dizgiler `"` ile başlar ve satır sonuna dek sürer. Metin Windows kod sayfasındadır (VoltCAD cp1254 okur ve yazar).

Renk `color=-1` ya da `color=-1006632961` (`0xC3FFFFFF`, AutoCAD'in ikinci kodu) ise nesne rengidir. Aksi hâlde işaretli 32 bit `0xC2RRGGBB` değeridir. `lineweight` kalınlık tablosu indeksidir (0 = nesne), `linetype=31`, `end_style=4`, `join_style=5` ve `fill_style=73` "nesneden" anlamına gelir. Sağlama tutmazsa dosya yine okunur, yönetici uyarı gösterir.

## Bilinen sınırlar

ACI 10, 50, 90, 130, 170, 210 ve 255 ekranda sırasıyla 1, 2, 3, 4, 5, 6 ve 7 ile aynı renktir. Rengi nesnenin kendisinde ya da dosyadan okunan katmanında bu indekslerle verilmiş nesneler kendi stilini alır. İndeksin bilinmediği yerlerde düşük numaralı stil kullanılır: blok içindeki nesnelere doğrudan verilmiş renkler, dış referans (XREF) katmanları ve katman yöneticisinde sonradan seçilen katman renkleri.

## Geliştirici notları

- Saf mantık: `src/plotstyle/format.js` (ayrıştırıcı / yazıcı), `src/plotstyle/model.js` (model, varsayılan tablolar, uygulama). Arayüz: `src/ext/plotstyles.js`.
- `plotPdf(doc, {plotStyle})`: `plotStyle` bir tablo kaydı ya da `makeStyler` sonucu olabilir. `null` tabloyu kapatır. Verilmezse `registry.plotStyleFor(doc, o)` sorulur (`setPlotStyleProvider`, `src/ext-api.js`).
- STB'de nesne stili için ilkelde `p.plotStyle` ya da nesnede `e.plotStyle` (stil adı) okunur. DXF/DWG okuyucusu nesnenin çizim stili adını (390 tanıtıcısı → ACDBPLACEHOLDER / sözlük) bu alana koyduğunda kendiliğinden çalışır.
- Yazdırma diyaloğu için `plotStylePicker(H)` (`{el, read()}`) hazırdır.
- Testler: `tests/plotstyle.test.js` (tüm fikstürler testte üretilir).
