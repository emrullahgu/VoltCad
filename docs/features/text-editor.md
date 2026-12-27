# Yazı: yerinde MTEXT düzenleyicisi, DTEXT, çift tıkla düzenleme, BUL / DEĞİŞTİR (Ü3.7)

**Dosyalar:** `src/text/mtext.js` (MTEXT biçim kodları: ayrıştırma, düz metin, biçimi koruyan düzenleme, yazma),
`src/text/textcodes.js` (TEXT / ATTRIB `%%` kodları), `src/text/buffer.js` (düzenleyici arabelleği),
`src/text/mtextlayout.js` (biçimli MTEXT yerleşimi), `src/text/dtext.js` (DTEXT durum makinesi),
`src/text/findreplace.js` (arama, değiştirme yaması, tek geri alma adımı), `src/text/editorui.js` ve
`src/text/findui.js` (arayüz), `src/ext/textedit.js` (komutlar, çift tık), `src/geometry.js` (biçimli MTEXT çizimi),
`src/renderer.js` (kalın yazı). Testler: `tests/text-mtext.test.js`, `tests/text-findreplace.test.js`,
`tests/text-layout.test.js`, `tests/text-ext.test.js`.

## Ne yapar

| Komut | Takma adlar | İş |
|---|---|---|
| `DTEXT` | `DYAZI` | Tek satırlı yazı akışı: her satır ayrı TEXT, Enter sonraki satır |
| `MTEXT` | `COKYAZI` | İki köşe (ya da genişlik) → yerinde düzenleyici → yeni MTEXT |
| `TEXTEDIT` | `DDEDIT`, `ED`, `MTEDIT`, `YAZIDUZENLE` | Yazı / öznitelikli blok / tablo / ölçü seçip düzenle (çoklu; Enter bitirir) |
| `ATTEDIT` | `ATE`, `OZNITELIKDUZENLE` | Öznitelikli bloğun değerleri. Yükseklik, açı, katman, renk ve görünmezlik için `EATTEDIT` (`OZNDUZENLE`) kullanılır |
| `FIND` | `BUL`, `BULDEGISTIR` | Bul ve değiştir penceresi |

Çift tık: TEXT → yerinde satır kutusu; MTEXT → yerinde düzenleyici; öznitelikli blok → öznitelik penceresi; tablo
(ACAD_TABLE, tablo bloğu `*T…` ya da ızgara görünümlü `*U…`) → [tablo düzenleyicisi](tablo.md) (hücrelere ayrılamıyorsa hücre yazıları penceresi); bloğu olmayan (VoltCAD) ölçü → ölçü metni.
Boş öznitelikler ve boş hücreler de listelenir, doldurulabilir. Tabloda düzenlenecek yazı yoksa Özellikler açılır.
`*U` adı tek başına tablo sayılmaz (dinamik blok başvurusu, not içeriği ve dönüştürülmüş nesneler de `*U` kullanır):
blokta yalnız çizgi / yazı türleri, yatay ve düşey en az 5 çizgi ve ızgara içinde yazı aranır.
Diğer nesneler önceki işleyiciye gider (MLEADER: `annot.js`, tarama: `hatch2.js`, geri kalanı Özellikler).

## Biçim kaybı hatası (düzeltildi)

Eski çift tık, biçimli MTEXT'i düz metne çevirip gösteriyor, metin değişince düz metni geri yazıyordu: yazı tipi,
renk, yükseklik, yığınlar siliniyordu (plan §3.4). Şimdi düzenleme düz metin üzerinde yapılır, ama hücrelere en uzun
ortak önek / sonek farkıyla uygulanır:

- Değişmeyen karakterler biçimlerini korur. Eklenen karakter yazıldığı yerdeki biçimi alır (önceki karakterinki).
- Metin değişmediyse kaynak dizge **bayt bayt** korunur (yeniden yazılmaz).
- Paragraf kodları (`\pxqc;`), `%%c` gibi özel kodlar ve alan kodları (`%<…>%`) korunur.
- Yığının (`\S1/2;`) içine yazılırsa yığın düz metne açılır (veri kaybı yok); arkasına yazmak yığını korur.
- Çakışan kodlarda son yazılan geçerlidir: `\C` ↔ `\c` (ACI / gerçek renk), `\f` ↔ `\F` (TrueType / SHX).
- Göreli `\H…x;`, `\W…x;`, `\T…x;` o anki değerle çarpılır: `\H5;abc{\H0.5x;def}` düzenlenince `def` 2.5 kalır.
- BUL / DEĞİŞTİR'de yeni metin, değiştirilen ilk karakterin biçimini alır.

Desteklenen kodlar: `\P` paragraf, `\N` sütun sonu, `\f…;` yazı tipi (`Ad|b1|i0|c162|p34`), `\F…;` SHX, `\H…;`
yükseklik (`2.5` mutlak, `0.7x` göreli), `\C…;` ACI rengi, `\c…;` gerçek renk (BGR: `\c255;` kırmızı), `\W` genişlik, `\Q` eğiklik, `\T`
harf aralığı, `\A` hizalama, `\L \l` alt çizgi, `\O \o` üst çizgi, `\K \k` üstü çizili, `\S…;` yığın (`/` kesir,
`#` eğik, `^` tolerans), `\p…;` paragraf, `\~` bölünmez boşluk, `\U+XXXX`, `\\ \{ \}`, `{ }` gruplar. Bilinmeyen kodlar
(`\M+…`, `\X` …) ham korunur.

## Yerinde MTEXT düzenleyicisi

Yazının üstünde açılır. Araç çubuğu: Kalın (Ctrl+B), İtalik (Ctrl+I), Alt çizgi (Ctrl+U), Üst çizgi, Üstü çizili,
yazı tipi, yükseklik (`3.5` ya da `0.7x`), renk (katman rengi, ACI 1–9), Yığınla (seçili `1/2`, `x^y`, `a#b`), Yığını
aç, paragraf hizası (sol / orta / sağ; yalnız geçerli paragraf), sütun sonu, simgeler (Ø ° ± ≈ ≤ ≥ ² ³ Ω µ ∆ √). Alt satır:
yazı yüksekliği, sütun sayısı ve aralığı. Canlı önizleme biçimi gösterir.

Seçim yokken seçilen biçim (kalın, renk, yükseklik …) imlece yazılacak metne uygulanır; Enter'dan sonra da sürer.
İmleç başka yere taşınırsa bırakılır. MTEXT'te paragraf ayarı (`\p…;`) değiştirilene kadar sonraki paragraflarda da
geçerlidir: tek paragraf hizalanınca sonraki paragraf eski hizasında sabitlenir (`\pxql;`).

Ctrl+Enter ya da Tamam kaydeder; Esc vazgeçer; düzenleyici dışına tıklamak kaydeder (AutoCAD). Araç çubuğundaki bir alanda Esc
yalnız o alanı eski değerine döndürür, imleç yazıya geçer. Kaydederken alana yazılmış, onaylanmamış değer de uygulanır. Çizim sekmesi
değişirse açık yazı, başladığı çizime kaydedilir. Kayıt tek geri alma adımıdır. Değişiklik yoksa belge değişmez. Bütün metni silinen TEXT / MTEXT nesnesi silinir (görünmez artık kalmaz).
Kilitli katmandaki yazı düzenlenmez; inceleme modunda düzenleyici açılmaz.

**Sütunlar:** durağan (sayı, genişlik, aralık, yükseklik) ve devingen (yüksekliğe göre akar); `\N` sonraki sütuna geçirir.
AC1018 DXF'te sütun yoktur: değerler VOLTCAD XDATA'sında saklanır, başka program tek sütun gösterir.

**Diğer ayarlar:** yazı stili, dokuz yaslama noktası, satır aralığı çarpanı ve türü (en az / tam), harf düzeni (seçim ya da bütün
metin), madde imi ve numara (listeye madde girip çıkınca sonraki ardışık numaralar yenilenir), zemin maskesi, alan ekleme. Alanlı yazıda düzenleyici alan kodunu gösterir; kapanınca değer
hesaplanır ve alan korunur.

## Yazı araçları (`src/ext/texttools.js`, `src/ext/textdata.js`, `src/text/convert.js`)

| Komut | İş |
|---|---|
| `TCASE` | Harf düzeni: cümle, küçük, büyük, baş harfler, tersine (Türkçe i / ı doğru; kodlar korunur) |
| `TXT2MTXT` | Seçili TEXT / MTEXT'leri yukarıdan aşağı tek MTEXT'te birleştirir |
| `SPELL` | Bilinen yazım hatalarını tek tek önerir; kabul edilenler tek geri alma adımıdır |
| `JUSTIFYTEXT` | Yaslamayı değiştirir, yazı yerinden oynamaz |
| `SCALETEXT` | Yazıları yerinde ölçekler (yükseklik, çarpan, eşleştir) |
| `TEXTMASK`, `TEXTUNMASK` | TEXT altına WIPEOUT, MTEXT'e zemin maskesi koyar / kaldırır |
| `TEXTSTYLE` | Yeni yazıların stili. `STYLE` penceresinde de seçilir; düşey yazı (SHX) ve kullanılmayan stili silme oradadır |

## Ters ve baş aşağı TEXT, `%%` kodları

Özellikler'deki ters / baş aşağı seçeneği (DXF 71: 2 / 4) çizilir, seçilir, DXF ve DWG'ye yazılır. AYNALA, MIRRTEXT 1 iken TEXT ve
öznitelikleri ters çevirir; 0 iken yazı okunur kalır ve yaslaması aynadaki yerini koruyacak biçimde döner. TEXT'te `%%u` alt,
`%%o` üst, `%%k` üstü çizilidir.

## Çizimde biçimli MTEXT

`\P` dışında biçim kodu içeren ya da sütunlu MTEXT `layoutMText` ile çizilir: parça başına yükseklik, renk, kalın /
italik / yazı tipi, eğiklik, alt / üst / üstü çizgi, yığınlar (kesir çizgisi, eğik çizgi, tolerans), paragraf hizası,
genişliğe göre sözcük sarma, girinti, sekme durakları, iki yana yaslama, ekleme noktası (1–9) ve sütunlar. Satır aralığı satırdaki en yüksek parçaya göredir
(5/3 × yükseklik × satır aralığı çarpanı). Biçimsiz MTEXT eski yoldan çizilir (davranış değişmedi).

## DTEXT akışı

1. `Başlangıç noktası ya da [Yasla (J) / Stil (S)]` — `J` yaslama listesi (L, C, R, A, M, F, TL … BR; Türkçe
   kısaltmalar: S sol, O orta, SG sağ, US/UO/USG, OS/OO/OSG, AS/AO/ASG); başlangıç isteminde doğrudan `MC` de yazılabilir.
   `S` yazı stili (sabit yükseklikli stil yüksekliği belirler). A (hizalı) ve F (sığdır) iki nokta ister; açı bu iki noktadan.
   Yazı iki noktanın arasını doldurur: A'da yükseklik (sorulmaz), F'de genişlik çarpanı hesaplanır. Stilin genişlik çarpanı ve
   eğikliği yazıya kopyalanır; sabit yükseklikli stilde yükseklik sorulmaz.
2. `Yükseklik <2.5>` (sayı, nokta ya da Enter), `Yazı açısı <0>` (sayı, nokta ya da Enter; açı etkin UCS'in X eksenine göredir).
3. Yazının yerinde, döndürülmüş satır kutusu açılır. Enter satırı TEXT olarak ekler ve kutuyu sonraki satıra (yazı
   yönüne dik, 5/3 × yükseklik) taşır. Satır yazarken çizimde başka bir yere tıklamak yazılanı ekler ve sonraki satırı
   oraya taşır. Boş satırda Enter ya da Esc bitirir (Esc'te yarım satır kaybolmaz). Her satır ayrı geri alma adımıdır.

Son yükseklik ve yaslama sonraki DTEXT'e taşınır.

TEXT'in ilk isteminde Enter, son yazının altına aynı stil, yükseklik ve açıyla sürer. Son dönme açısı oturum boyunca anımsanır.

MTEXT'in ikinci köşe isteminde [Yükseklik/Yaslama/Satır aralığı/Döndürme/Stil/Genişlik] seçenekleri vardır. `-MTEXT` (`-T`) metni komut satırından satır satır alır; boş Enter bitirir. Kod: `src/text/mtextopts.js`, `src/ext/mtextcli.js`.

## BUL / DEĞİŞTİR

Kalıcı olmayan pencere (çizim görünür kalır, sürüklenebilir). Kaynaklar: tek satırlı yazı, çok satırlı yazı,
öznitelik, ölçü metni (geçersiz kılma; `<>` ölçülen değer aranmaz ve bozulmaz), çok çizgili not (MLEADER metni),
tablo (ACAD_TABLE hücreleri ve tablo bloğu yazıları). Seçenekler: büyük/küçük harf (duyarsızken I, İ, ı ve i eş
sayılır: `siemens` SIEMENS'i, `istanbul` İSTANBUL'u bulur), tam sözcük, joker (`*` herhangi dizi, `?` tek karakter), düzenli ifade (`$1` grupları), yalnız seçim.
Sonuç satırı tıklanınca nesne seçilir ve yakınlaştırılır. **İşaretlileri değiştir** yalnız işaretli eşleşmeleri,
**Tümünü değiştir** hepsini değiştirir; tek geri alma adımıdır. Listede ilk 1000 sonuç gösterilir; İşaretlileri değiştir
listede görünmeyen eşleşmelere dokunmaz. Tablo bloğu değişince blok tanımı ve ona başvuran
bütün eklemeler güncellenir; geri al blok tanımını da geri getirir. Biçim kodları korunur. Kilitli katmandaki eşleşmeler
değiştirilmez, sayısı pencerede yazılır. Arama metni ya da çizim değiştiyse
**İşaretlileri değiştir** önce yeni sonuçları gösterir; değiştirmek için yeniden basılır.

Bloktan çizilen (DXF / DWG'den gelen `*D…`) ölçüde geçersiz kılma metniyle birlikte bloktaki yazı da değişir. Değişiklik
bloğun yeni bir kopyasında yapılır, çünkü kopyalanan ölçüler aynı bloğu paylaşır. Bloktaki yazı ölçü metniyle eşleşmiyorsa ölçü
değiştirilmez ve sayısı pencerede yazılır.

Seçenekler (arama metni dışında) bu cihazda `localStorage` `vc.find.opts` anahtarında tutulur; ağa bir şey gitmez.

## Sınırlamalar

- Hizalı (A) / sığdırılmış (F) yazının ölçüsü Arial genişliğiyle hesaplanır (öteki yazılar gibi); SHX ve başka yazı
  tiplerinde AutoCAD'in bulduğu değer farklı olabilir.
- SPELL sözlük değildir: yalnız sık görülen Türkçe ve İngilizce yazım hatalarının kısa listesini arar; listede olmayan hatayı
  bulmaz (lisansı uygun sözlük pakette yok).
- Düşey yazı yalnız TEXT'tedir (SHX stili); MTEXT yatay çizilir. MTEXT ters ya da baş aşağı çizilmez (AutoCAD gibi).
- Kalın yazı ekranda ve SVG'de gösterilir; PDF çıktısı kalın yazı tipini ayrıca seçmez.
- Yazı tipi listesi çizimdeki TrueType stilleri ve birkaç yaygın yazı tipidir; sistem yazı tiplerini taramaz.

## Bağlantı noktaları (başka oturumlar)

- `src/main.js editEntity` (eski TEXT/MTEXT dalı) artık kullanılmıyor: `textedit.js` `app.editEntity`'yi sarar ve
  TEXT/MTEXT'i önce yakalar. Eski dal kaldırılabilir.
- Bağlandı: Ctrl+F `FIND` penceresini açar; eski "Bul" sekmesi MTEXT'te biçim kodlarını korur; `T`/`MT` → MTEXT, `DT`/`TEXT` → DTEXT.
- `src/main.js` Özellikler panelinin MTEXT metin kutusu: `editMTextPlain(x.text, yeniMetin)` (`src/text/mtext.js`).
- `src/dxfcompat.js tableToInsert` dönen INSERT'e `_table: true` koyar (bağlandı; DXF'te VOLTCAD XDATA ile kalır): *U tablosu görünümünden değil işaretinden
  tanınır (1 × 1 gibi 5'ten az çizgili tablolar da).
