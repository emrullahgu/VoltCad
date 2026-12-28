# PROJEPAKET / PROJECTPACK: tek tık proje dosyası

Çizimi, paftaları, hesap raporlarını, metraj / keşfi ve revizyon listesini düzenli klasörlü tek bir ZIP'te ve / veya dizinli,
yer imli tek bir birleşik PDF'te toplar (ürünleşme planı §7.2 madde 3, Ü8A).

> Paket bir derlemedir. İçeriğin doğruluğu ve onayı proje müellifinin sorumluluğundadır. Birleşik PDF **PDF/A değildir**
> (XMP üst verisi ve OutputIntent yoktur; yazı tipleri gömülür); "onaya hazır" ya da "kabul garantili" denmez.

**Dosyalar:**
- `src/projpack.js`: saf mantık (DOM yok). Yerleşim, dizin PDF'i / CSV'si, manifest, ZIP.
- `src/pdfmerge.js`: PDF birleştirici (yer imleri, dizin bağlantıları).
- `src/ext/projpack.js`: komut, pencere, yerleşik bölümler.
- Testler: `tests/projpack.test.js`.

## Komut
| Komut | Takma adlar | İş |
|---|---|---|
| `PROJECTPACK` | `PROJEPAKET`, `PROJEDOSYASI`, `PROJEDOSYA`, `PROJEPAKETI` | Pencereyi açar, seçilen bölümlerden paketi yazar. |

Menüde ve dışa aktarma listesinde de vardır. Proje adı, yer, yapı sahibi, hazırlayan ve tarih pano projesinin bilgisinden, son
revizyon revizyon listesinden dolar; pencerede değiştirilebilir (değişiklik yalnız pakete yazılır). Varsayılandan farklı seçtiğiniz
bölümler ve çıktı türü hatırlanır; önceki pakette verisi olmayan ya da yeni eklenen bölüm varsayılanıyla gelir. Verisi olmayan bölüm soluk görünür ve nedeni yazılır.

Paket çizimi DXF ve .vcad olarak içerdiği için inceleme modunda yasaktır. Dosyalar cihazda üretilir, hiçbir yere gönderilmez.

## Paket yapısı
| Yol | İçerik |
|---|---|
| `00_DIZIN.pdf` | Kapak, dosya dizini, revizyon listesi |
| `00_DIZIN.csv` | Dizin tablosu (ayırıcı belge diline göre) |
| `manifest.json` | Şema `voltcad.projepaket/1`, proje bilgisi, her dosyanın boyutu, sayfa sayısı, SHA-256 özeti |
| `01_Cizim/` | DXF 2004, kayıpsız `.vcad` (pano ve hesap verisi dahil) |
| `02_Paftalar/` | Bütün paftalar tek PDF; pafta yoksa model A3'e sığdırılır (ölçeksiz) |
| `03_Hesaplar/` | Elektrik hesap raporu, aydınlatma raporu, GES raporu, reaktif ceza analizi |
| `04_Raporlar/` | RAPORLAR şablonlarından rapor kitabı (varsayılan kapalı) |
| `05_Metraj_ve_kesif/` | Metraj CSV ve XLSX, keşif / maliyet CSV, formüllü XLSX ve PDF |
| `06_Revizyonlar/` | Revizyon listesi, değişiklik satırları (CSV), son revizyonun değişiklik raporu (PDF) |
| `07_Diger/` | Eklentilerin eklediği diğer dosyalar |
| `<proje>_proje_dosyasi.pdf` | Birleşik PDF: kapak + dizin + bütün PDF'ler |

Klasör adları çıktı dilindedir. Dosya adlarında Türkçe ve aksanlı Latin harfler ASCII'ye çevrilir, Kiril, Arapça, Çince gibi yazılar korunur; aynı ad ikinci kez gelirse `_2` eklenir. Birleşik PDF'te dizin
satırına tıklayınca ilgili dosyanın ilk sayfasına gidilir. Başlıklar dizinde ve manifestte tam olarak saklanır. Dizin satırı birden fazla sayfaya yayılırsa her parça aynı dosyaya bağlanır.

Bir bölüm üretilemezse paket yine yazılır ve uyarı gösterilir. PDF okunamazsa (şifreli, nesne akışlı, akış uzunluğu yanlış) dosya yalnız ZIP'te kalır.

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
Aynı `key` ile ikinci kayıt öncekinin yerine geçer. `makePackage({keys, zip, combined, meta})` paketi arayüzsüz üretir.

<!-- /geliştirici -->

## Sınırlar
- Açılan özgün DWG pakete kopyalanmaz; çizim DXF 2004 ve .vcad olarak yazılır.
- Kaynak PDF'lerin kendi iç yer imleri birleşik PDF'e taşınmaz (dosya başına bir yer imi vardır).
- E-imza ve PDF/A üretimi yoktur.
