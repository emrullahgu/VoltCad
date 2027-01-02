# PROJEPAKET / PROJECTPACK: tek tık proje dosyası

Çizimi, paftaları, hesap raporlarını, metraj / keşfi ve revizyon listesini düzenli klasörlü tek bir ZIP'te ve / veya dizinli,
yer imli tek bir birleşik PDF'te toplar (ürünleşme planı §7.2 madde 3, Ü8A).

> Paket bir derlemedir. İçeriğin doğruluğu ve onayı proje müellifinin sorumluluğundadır. Birleşik PDF **PDF/A değildir**
> (XMP üst verisi ve OutputIntent yoktur; yazı tipleri gömülür); "onaya hazır" ya da "kabul garantili" denmez.

**Dosyalar:**
- `src/projpack.js`: saf mantık (DOM yok). Yerleşim, dizin PDF'i / CSV'si, manifest, ZIP.
- `src/pdfmerge.js`: PDF birleştirici (yer imleri, dizin bağlantıları).
- `src/ext/projpack.js`: komut, pencere, yerleşik bölümler.
- `src/commercial.js`: projedeki ticari veriyi bulur, ticari verisiz kopyayı kurar.
- Testler: `tests/projpack.test.js`, `tests/rc8-teslim.test.js`.

## Komut
| Komut | Takma adlar | İş |
|---|---|---|
| `PROJECTPACK` | `PROJEPAKET`, `PROJEDOSYASI`, `PROJEDOSYA`, `PROJEPAKETI`, `ETRANSMIT` | Pencereyi açar, seçilen bölümlerden paketi yazar. |
| `SHARECOPY` | `TICARISIZKOPYA` | Projenin ticari verisiz `.vcad` kopyasını yazar (e-posta, bulut paylaşımı için). |

Menüde ve dışa aktarma listesinde de vardır. Proje adı, yer, yapı sahibi, hazırlayan ve tarih pano projesinin bilgisinden, son
revizyon revizyon listesinden dolar; pencerede değiştirilebilir (değişiklik yalnız pakete yazılır). Varsayılandan farklı seçtiğiniz
bölümler ve çıktı türü hatırlanır; önceki pakette verisi olmayan ya da yeni eklenen bölüm varsayılanıyla gelir. Verisi olmayan bölüm soluk görünür ve nedeni yazılır.

Paket çizimi DXF ve .vcad olarak içerdiği için inceleme modunda yasaktır. Dosyalar cihazda üretilir, hiçbir yere gönderilmez.

## Ticari veri
`.vcad` dosyası çizimle birlikte fiyat listelerini, tedarikçi notlarını, keşif / maliyet eşlemelerini, elle eklenen kalemleri, sözleşme ve hak ediş
verisini, trafo tekliflerini, reaktif ceza hesabının fatura verisini, katalog kayıtlarındaki ve hesap girdilerindeki birim fiyatları,
fiyat gösteren rapor şablonlarını ve paftalarını taşır. Bunlar projede varsa pencere adlarıyla yazar ve pakete yazılmaz: `.vcad` kopyasından,
DXF'ten, pafta PDF'inden ve rapor kitabından çıkarılır. Dizinde `.vcad` dosyasının başlığı "ticari veriler hariç" olur.
**Ticari verileri .vcad kopyasında, paftalarda ve raporlarda bırak (tam kopya)** işaretlenirse hepsi girer; bu seçim hatırlanmaz. Kendi dosyanız ve açık çizim her zaman tam kalır; pano cetvelleri, hesap girdileri ve
çizim kopyada aynen vardır. Metraj fiyatsız yazılır. Fiyatlar yalnız "Keşif / maliyet, FİYATLI" ya da "Reaktif enerji ceza analizi, FATURA VERİSİ ve TUTARLARLA" bölümünü seçerseniz pakete girer; bu bölümler başlangıçta kapalıdır, seçim hatırlanmaz. Sonuç iletisi fiyat içeren belgeleri adıyla sayar.

Elektrik hesap raporuna eklenmiş fiyatlı bölümler de aynı kurala uyar: keşif / maliyet bölümü seçili değilse maliyet özeti, enerji fiyatı ve
trafo tekliflerinin karşılaştırması rapora yazılmaz; hak ediş yalnız "tam kopya" işaretliyken yazılır. Çıkarılan bölümler uyarıda adıyla
söylenir. Fiyatlı rapor `RAPOR` komutuyla alınır. **Rapor kitabı** da fiyat gösteren raporları içermez (ör. hak ediş); yazılmayan raporlar ve paftalar adıyla söylenir.

Başkasına giden `.vcad` kopyaları (paket ve `TICARISIZKOPYA`) bulut bağını taşımaz: kopya açılıp buluta kaydedilirse yeni bulut projesi olur,
asıl projenin üzerine yazılmaz.

Aynı ayıklama şablon kaydında (`SABLONKAYDET`) da yapılır; DXF şablona fiyatlı rapor paftaları yazılmaz. Bulut paylaşım bağlantısı buluttaki dosyanın tamamını açar: pencere bunu
söyler; ticari veri gitmesin istiyorsanız `TICARISIZKOPYA` ile yazılan kopyayı buluta kaydedip onu paylaşın. Kaydet ve Farklı kaydet ile yazdığınız
DXF ve DWG hesap verisini taşımaz; çizime eklediğiniz fiyatlı rapor paftalarını taşır.
Çizime yazı ya da öznitelik olarak girilmiş fiyatlar ayıklanmaz.

## Paket yapısı
| Yol | İçerik |
|---|---|
| `00_DIZIN.pdf` | Kapak, dosya dizini, revizyon listesi |
| `00_DIZIN.csv` | Dizin tablosu (ayırıcı belge diline göre) |
| `manifest.json` | Şema `voltcad.projepaket/1`, proje bilgisi, her dosyanın boyutu, sayfa sayısı, SHA-256 özeti |
| `01_Cizim/` | DXF 2004, `.vcad` (pano ve hesap verisi dahil; ticari veri yalnız istenirse) |
| `02_Paftalar/` | Bütün paftalar tek PDF; pafta yoksa model A3'e sığdırılır (ölçeksiz) |
| `03_Hesaplar/` | Elektrik hesap raporu, aydınlatma raporu, GES raporu; istenirse reaktif ceza analizi |
| `04_Raporlar/` | RAPORLAR şablonlarından rapor kitabı (varsayılan kapalı) |
| `05_Metraj_ve_kesif/` | Fiyatsız metraj CSV ve XLSX; istenirse fiyatlı keşif / maliyet CSV, formüllü XLSX ve PDF. Fiyatlı bölüm seçilmezse elle eklenen kalemler metrajda miktarlarıyla yer alır |
| `06_Revizyonlar/` | Revizyon listesi, değişiklik satırları (CSV), son revizyonun değişiklik raporu (PDF) |
| `07_Diger/` | Eklentilerin eklediği diğer dosyalar |
| `<proje>_proje_dosyasi.pdf` | Birleşik PDF: kapak + dizin + bütün PDF'ler |

Klasör adları çıktı dilindedir. Dosya adlarında Türkçe ve aksanlı Latin harfler ASCII'ye çevrilir, Kiril, Arapça, Çince gibi yazılar korunur; aynı ad ikinci kez gelirse `_2` eklenir. Birleşik PDF'te dizin
satırına tıklayınca ilgili dosyanın ilk sayfasına gidilir. Başlıklar dizinde ve manifestte tam olarak saklanır. Dizin satırı birden fazla sayfaya yayılırsa her parça aynı dosyaya bağlanır.

Bir bölüm üretilemezse ya da yazacak verisi yoksa paket yine yazılır ve uyarı gösterilir. PDF okunamazsa (şifreli, nesne akışlı, akış uzunluğu yanlış) dosya yalnız ZIP'te kalır.

<!-- geliştirici -->

## Bölüm eklemek (`registerPackPart`)
```js
registerPackPart({
  key: 'precheck', label: t('Ön kontrol raporu (PDF)'), section: 'reports', order: 45, defaultOn: true,
  available: (ctx) => true,           // true ya da "neden kapalı" metni
  build: async (ctx) => [{ name: 'on_kontrol.pdf', data: bytes, mime: 'application/pdf', title: tOut('Ön kontrol raporu') }],
});
```
`section`: `drawing`, `sheets`, `calc`, `reports`, `boq`, `revisions`, `other`. `ctx`: `{host, doc, project, meta, revisions, base, warn}`.
Aynı `key` ile ikinci kayıt öncekinin yerine geçer. `makePackage({keys, zip, combined, meta, commercial})` paketi arayüzsüz üretir (`commercial: true`: tam `.vcad`).

<!-- /geliştirici -->

## Sınırlar
- Açılan özgün DWG pakete kopyalanmaz; çizim DXF 2004 ve .vcad olarak yazılır.
- Kaynak PDF'lerin kendi iç yer imleri birleşik PDF'e taşınmaz (dosya başına bir yer imi vardır).
- E-imza ve PDF/A üretimi yoktur.
