# Rapor motoru, `.vform` şablonları, gezinmeli PDF ve XLSX (Dalga 2c-12)

Proje verisinden tablo raporları üretir: cihaz listesi, malzeme listesi, içindekiler, sayfa listesi, pano cetvelleri,
revizyon listesi, klemens planı, kablo listesi, kablo damar planı ve tel listesi.
Raporlar `.vform` şablonlarıyla tanımlanır ve aynı sayfa çiziminden dört biçimde çıkar: **PDF kitabı** (yer imleri ve
iç bağlantılarla), **çizim paftası** (LINE/TEXT), **XLSX** ve **CSV**. Basit XLSX/CSV tabloları içe aktarılabilir.

Kaynak: SIMARIS/EPLAN araştırma belgesi §4.6 (rapor şablonları), §5.2 satır 2c-12, §3.1 E15 (tek sorgu katmanı).

## Dosyalar

| Dosya | İçerik |
|---|---|
| `src/reports.js` | Saf rapor motoru: `.vform` doğrulama, veri kaynakları, süzgeç/sıralama/gruplama/toplam, sayfalama, sayfa çizimi (ilkeller), rapor kitabı, PDF, pafta varlıkları, tablo/CSV/XLSX |
| `src/xlsx.js` | En küçük SpreadsheetML yazıcı (fflate ile zip), çok sayfalı okuyucu (`catalog-import.js` `readXlsx` üstüne), CSV yazma/okuma |
| `src/pdf.js` | `buildPdf(pages, title, {outline})`: belge ana hattı (`/Outlines`) ve bağlantı açıklamaları (`/Link`); `plotPages` (çizdirilmiş pafta sayfaları) |
| `src/pdfdoc.js` | `PdfDoc`: `bookmark()`, `link()`, `render(pageOffset)`, `chrome: false` seçeneği; `outlineTree` |
| `src/ext/reports.js` | RAPORLAR penceresi, komutlar, kalıcılık, pafta üretimi, kitap, tablo içe aktarma |
| `src/ext-api.js` | `// ---- d2y/reports ----` bloğu: `registerReportSource` |
| `src/main.js` | Tek satır: `app.setLayout`, `app.renderLayoutTabs` eklentilere açıldı (rapor paftaları sekme çubuğunda görünsün) |
| `forms/*.vform` | Jenerik şablonlar (10 adet) |
| `tests/reports.test.js`, `tests/reports-xlsx.test.js`, `tests/reports-ext.test.js` | Testler |

## Komutlar

| Komut | Diğer adlar | İşlev |
|---|---|---|
| `REPORTS` | `RAPORLAR`, `RAPORYONETICI` | Rapor yöneticisi: rapor seçimi (hiçbiri işaretli değilse toplu çıktı alınmaz), önizleme (ilk 60 satır), revizyon tablosu, şablon ekleme/kaydetme, tek rapor PDF/XLSX/CSV/pafta |
| `REPORTBOOK` | `RAPORKITABI`, `RAPORPDF` | Seçili raporlar tek PDF'te: [içindekiler] + raporlar + [paftalar] |
| `REPORTXLSX` | `RAPORXLSX` | Seçili raporlar tek XLSX'te (rapor başına bir sayfa) |
| `REPORTLAYOUT` | `RAPORPAFTA` | Seçili raporlar çizim paftası olarak (`RAPOR <KİMLİK>[ n]`); yeniden üretimde aynı raporun eski paftaları değişir |
| `XLSXIMPORT` | `XLSXAL`, `TABLOAL` | XLSX/CSV tablosu → revizyon listesine ekle ya da rapor paftası olarak ekle. Pafta adı sayfa adı + dosya ve sayfaya özgü kısa ektir; yalnız aynı adlı dosyanın aynı sayfası yeniden alınınca eski pafta değişir. Excel hata hücreleri metniyle (`#DIV/0!`) alınır |

`RAPOR` (elektrik hesap raporu) değişmedi. Menü: **Hesap → Raporlar** altında "Raporlar (cihaz/malzeme listesi, içindekiler, pano cetveli…)", "Rapor kitabı (PDF, yer imli)" ve
"Raporlar (XLSX)", **Dosya → İçe aktar** altında "Tablo içe aktar (XLSX/CSV)". Kitap ve XLSX üst çubuktaki **Dışa aktar ▾** listesinde de vardır.

## Nerede saklanır

- Proje eklenti verisi `project.ext.reports` (`.vcad` ve tarayıcı proje kaydı): `selected` (kitaba girecek rapor
  kimlikleri, sıralı), `toc` (içindekiler), `drawings` (paftaları kitaba ekle), `title`, `revisions`
  (`[{rev, date, desc, by, checked, approved}]`), `forms` (projeye eklenmiş `.vform` nesneleri; aynı kimlikte yerleşiği gölgeler).
- Rapor paftaları çizimin parçasıdır: `.vcad`'de pafta nesnesi `_vcReport` (şablon kimliği) taşır; DXF/DWG'de
  sıradan pafta olarak yazılır (katman `VC-RAPOR`). Rapor paftası öncelikle `_vcReport` işaretiyle tanınır; işaretsiz
  paftalarda (DXF/DWG'den yeniden açılmış) ad yedeği yalnız bilinen şablon kimliğinin deseni (`RAPOR <KİMLİK>`,
  `RAPOR <KİMLİK> <n>`) **ve** rapor içeriği (görünüm penceresi yok, tüm varlıklar `VC-RAPOR` katmanında) birlikte
  sağlanırsa geçerlidir (`isGeneratedReportLayout`). Kullanıcının "RAPOR 1" gibi adlandırdığı çizim paftaları kitaba
  girer ve yeniden üretimde silinmez. Yeniden üretim, etkin pafta sekmesini aynı pafta nesnesinde tutar (dizin kayması
  düzeltilir); etkin pafta yeniden üretilen bir rapor paftasıysa Model'e dönülür.
- Sayfa revizyonu (`rev`) SAYFA komutundaki sayfa üst verisindedir (`projstruct.js`); revizyon listesi her revizyonun
  işaretli olduğu sayfaları gösterir.

## `.vform` biçimi (`voltcad.vform/1`)

JSON. Bilinmeyen alanlar atılır, eksikler varsayılanla tamamlanır (`normalizeForm`). Aşağıdaki örnekte `//` açıklamaları
yalnız belge içindir (dosyada JSON yorumu kullanılmaz).

```text
{
  "schema": "voltcad.vform/1",
  "id": "cihaz-listesi",                 // dosya adı ile aynı; yoksa addan türetilir
  "name": "Cihaz listesi (DT)", "title": "CİHAZ LİSTESİ", "description": "…",
  "source": "devices",                   // devices | bom | pages | toc | panels | revisions | table | terminals | cables | cablecores | wires | (kayıtlı ad)
  "options": {"panels": true},           // kaynağa özel
  "page": {"paper": "A4", "landscape": true, "margin": [üst, sağ, alt, sol], "rowH": 5.5, "rowsPerPage": 0,
           "fontPt": 7.5, "headPt": 7.5, "titlePt": 12},
  "header": {"left": "%<PROJE>%", "center": "%<OZEL:RAPOR>%", "right": "%<TARIH>%"},
  "footer": {"left": "%<DOSYA>%", "center": "", "right": "Sayfa %<PAFTANO>% / %<PAFTASAYISI>%"},
  "frame": {"border": true, "titleBlockH": 13, "titleBlock": [{"label": "PROJE", "value": "%<PROJE>%", "w": 3}]},
  "columns": [{"field": "full", "header": "Tanımlayıcı", "w": 34, "align": "left", "fmt": "", "unit": "", "link": "sheet"}],
  "groupBy": {"field": "loc", "label": "Konum {value}", "newPage": false, "bookmark": true, "count": true, "subtotal": ["P"]},
  "sort": "full"  |  "a,-b"  |  [{"field": "a", "dir": "desc"}],
  "filter": [{"field": "kind", "op": "eq", "value": "MCB"}],
  "totals": {"label": "Toplam", "fields": ["qty"], "count": true},
  "notes": ["…"], "empty": "Kayıt yok",
  "export": ["pdf", "layout", "xlsx", "csv"]
}
```

- **Sütun**: `w` oransal genişliktir (tablo genişliğine ölçeklenir). `fmt`: `''` (sayılar en çok 3 ondalık), `int`,
  `num:N`, `pct:N`, `upper`, `lower`, `bool`. `unit` sütun başlığına yazılır (`P (kW)`); hücreye eklenmez.
  `link: "sheet"`: satırın `sheet` alanındaki pafta kitapta varsa hücre o sayfaya bağlantı olur.
- **Süzgeç işleçleri**: `eq`, `ne`, `contains`, `notContains`, `startsWith`, `regex`, `gt`, `gte`, `lt`, `lte`, `empty`,
  `notEmpty`, `in`. Metin karşılaştırması Türkçe küçük harfe çevrilerek yapılır; sayısal işleçler ondalık virgülü kabul eder.
- **Sıralama**: sayılar sayısal, metin doğal sıra (`-F2` < `-F10`, Türkçe harf sırası). Boş değerler her iki yönde sondadır.
  Gruplamada grup alanı önce sıralanır.
- **Gruplama**: grup başlığı satırı (`{value}`, `{count}`), isteğe bağlı yeni sayfa, PDF'te alt düzey yer imi, ara toplam.
  Toplam satırının etiketi, ilk toplanan sütundan önceki en geniş metin sütununa yazılır. Toplanan sütunda değeri olmayan satır
  varsa (ör. boyu girilmemiş kablo) sayısı etikette yazılır: `Toplam (3) — 1 satırda değer yok`.
- **Sayfa**: tek satırlık kayıtlarda sayfa başına satır sayısı = ⌊(kâğıt yüksekliği − kenar boşlukları − üst bilgi (7 mm)
  − başlık − sütun başlığı (1,25·rowH) − alt bilgi (6 mm) − antet) / rowH⌋ (şablonda satır sınırı verilmişse en çok o kadar). Uzun metin hücre
  genişliğinde alt satıra kaydırılır, satır yüksekliği büyür; sayfadan uzun satır sonraki sayfada sürer. Sayfa sayısı veri sayısından önceden
  bilindiği için kitabın içindekiler sayfa numaraları tek geçişte bulunur. Sayfa sonunda tek başına kalacak grup başlığı
  sonraki sayfaya alınır.

### Alanlar (FIELD sözdizimi)

<!-- geliştirici -->Üst/alt bilgi ve antet değerleri `src/fields.js` alanlarıdır (`evaluateTemplate`).<!-- /geliştirici --> Bağlam DWGPROPS/proje bilgileridir
(`fieldEnv.base`: dosya, proje, yer, yapı sahibi, müellif, özel özellikler). Rapor sayfasında:

| Alan | Değer |
|---|---|
| `%<PAFTANO>%`, `%<PAFTASAYISI>%` | Kitap (birleşik PDF) sayfa no / sayısı; tek raporda rapor sayfası |
| `%<PAFTA>%` | Rapor başlığı |
| `%<OZEL:RAPOR>%`, `%<OZEL:RAPORADI>%` | Rapor başlığı / adı |
| `%<OZEL:RAPORSAYFA>%`, `%<OZEL:RAPORSAYFASAYISI>%` | Rapor içi sayfa no / sayısı |
| `%<OZEL:KAYIT>%` | Rapor satır sayısı |
| Diğerleri | `%<PROJE>%`, `%<TARIH\|dd.MM.yyyy>%`, `%<DOSYA>%`, `%<MUELLIF>%`, `%<YAPISAHIBI>%`, `%<OZEL:ad>%` … |

## Veri kaynakları

| Kaynak | Satırlar | Alanlar (seçme) |
|---|---|---|
| `devices` | Sınıf harfi olan INSERT'ler (model + paftalar) | `full` (miras yapı + DT), `dt`, `fn`, `loc`, `cls`, IEC 81346-2 sınıf adı ( sınıf adı, `data/iec81346-2.json`), `block`, `page`, `address` (`/sayfa.sütunSatır`), `sheet`, `catalogId`, `description`, `maker`, `orderNo`, `kindLabel` |
| `bom` | Cihazlar katalog kimliğine göre (katalogsuzlar sembol adına göre); `options.panels`: pano ana şalteri, devre koruma/KAK, devre ve besleme kablosu katalog başvuruları; `options.panelMerge`: aynı katalog kimliği hem sembolde hem pano cetvelinde varsa `max` (varsayılan: iki taraftan büyük olan; tek hat sembolü ile devre aynı cihaz sayılır) ya da `sum` (toplam; iki taraf ayrı cihazlar) | `description`, `maker`, `orderNo`, `catalogId`, `qty`, `unit` (kablo: m = Σ devre boyu), `tags` (tanımlayıcılar; `options.maxTags` sonrası "… (+n)"), `origin` (jenerik / kullanıcı / içe aktarılmış / katalogda yok / sembol) |
| `pages` | Paftalar (sekme ya da yapı sırasıyla) | `pageNo`, `designation` (`=…+…/no`), `name`, `desc`, `type`, `rev` |
| `toc` | Kitapta: içindekiler girdileri (rapor/pafta, kitap sayfası, bağlantı); kitap dışında sayfa listesi | `no`, `title`, `kind`, `page`, `designation` |
| `panels` | Pano cetvelleri (tali pano çıkışları dahil) | `panel`, `no`, `desc`, `kind`, `phase`, `P` (motorda mil gücü), `Pel` (elektrik giriş gücü; yerleşik form ve ara toplamı bunu kullanır), `cos`, `I` (tali pano çıkışında en yüklü fazın akımı; koruma bununla seçilir), `protection`, `rcd`, `cable`, `L`, `pct`, `okIz`, `result` (devrenin genel sonucu, PANO penceresiyle aynı) |
| `revisions` | Proje revizyon tablosu | `rev`, `date`, `desc`, `by`, `checked`, `approved`, `pages` |
| `table` | İçe aktarılan tablo (`tableReport`) | `c0`, `c1`, … |
| `terminals` | Şema ağındaki klemensler (`src/ext/schemnet.js`); çizimde klemens yoksa boş + not | `strip`, `no`, `level`, `kind`, `bridge`, `inner`, `outer`, `cable`, `core`, `potential`, `plug`, `page`, `address` |
| `cables` | `KABLO` ile tanımlanan kablolar; yoksa boş + not | `dt`, `type`, `from`, `to`, `length`, `cores`, `used`, `free`, `shield`, `partId`, `page`, `address` |
| `cablecores` | Her kablonun damarları; kablo yoksa boş + not | `cable`, `type`, `core`, `color`, `roleLabel`, `potential`, `wire`, `from`, `to`, `used` |
| `wires` | Şemadaki teller; tel katmanlarında tel yoksa boş + not | `no`, `from`, `to`, `potential`, `color`, `cs`, `cable`, `core`, `page`, `address` |

<!-- geliştirici -->Katalog verisi `src/ext/catalog.js` `lookup` ile okunur (proje > kullanıcı > jenerik katman).<!-- /geliştirici --> Jenerik katalog yalnız
standart nokta tanımlarıdır; üretici ve sipariş no kullanıcı/içe aktarma verisidir.

### Kanca

```js
import { registerReportSource } from '../ext-api.js';
const off = registerReportSource('terminals', { label: 'Klemens planı', fields: [{ key: 'strip', label: 'Dizi' }], rows: (ctx) => [] });
```

`ctx = {doc, data, project, catalog(id), revisions, now}`. Aynı adla kayıt yerleşik kaynağı gölgeler; hatalı kaynak
raporu bozmaz ("Kaynak hatası" notu yazılır).

## Gezinmeli PDF

`buildPdf(pages, title, opts)` (PDF 1.4) iki gezinme yapısı yazar; gezinme verisi yoksa çıktı eskisiyle aynıdır:

- **Belge ana hattı** (ISO 32000-1 §12.3.3): katalogda `/Outlines` ve `/PageMode /UseOutlines`; düğümler
  `/Title` (UTF-16BE, BOM'lu), `/Parent`, `/Prev`, `/Next`, `/First`, `/Last`, `/Count` (açık düğümde görünür alt
  düğüm sayısı, kapalıda eksi), `/Dest [sayfa /XYZ null y null]` (§12.3.2.2 açık hedef).
- **Bağlantı açıklamaları** (§12.5.6.5 Link): sayfada `/Annots`; iç bağlantı `/Dest`, dış bağlantı
  `/A << /S /URI /URI (…) >>` (§12.6.4.7). Kenarlık çizilmez (`/Border [0 0 0]`), vurgu `/H /I`.
  Geçersiz hedefli (sayfa aralığı dışı) bağlantı ve yer imleri yazılmaz.

Kitap ana hattı: her rapor başlığı (grup başlıkları alt düzey), "Paftalar" altında her pafta. İçindekiler satırları
hedef sayfaya, cihaz listesindeki "Sayfa" hücresi ve sayfa listesindeki pafta hücresi kitaptaki paftaya bağlantıdır.
Paftalar PUBLISH ile aynı kurallarla çizdirilir (içerik + görünüm pencereleri + pafta sınırları; en küçük A kâğıdı;
1:1 sığarsa 1:1) ve rapor paftaları kitaba pafta olarak ikinci kez girmez.

## XLSX ve CSV

- Yazılan paket ECMA-376 Bölüm 1 (SpreadsheetML) en küçük kümesidir: `[Content_Types].xml`, `_rels/.rels`,
  `docProps/core.xml`, `docProps/app.xml`, `xl/workbook.xml`, `xl/_rels/workbook.xml.rels`, `xl/styles.xml`,
  `xl/sharedStrings.xml`, `xl/worksheets/sheetN.xml`. Zip: fflate (three.js ile gelir; yeni bağımlılık yok).
- Hücreler: sayı (`<v>`), mantıksal (`t="b"`), metin (paylaşılan dizgi, `t="s"`). Formül yazılmaz. Stiller: 1 kalın
  (başlık, toplam), 2 kalın + gri dolgu (grup başlığı), 3 iki ondalık sayı. Başlık satırı dondurulur; grupsuz raporda
  otomatik süzgeç yalnız veri satırlarını kapsar. Uzun metin hücreleri satıra kayar. Sayfa adı en çok 31 karakter, `\ / ? * [ ] :` yok, büyük/küçük harf duyarsız tekil.
  Excel sınırları 1 048 576 satır, 16 384 sütun ve hücre başına 32 767 karakterdir. Sınır aşılırsa ilgili sayfa veya hücre bildirilir ve XLSX yazımı durur.
- Yazdırma: A4, genişliğe sığdırılır (geniş tablo yatay), başlık satırı her sayfada yinelenir, altbilgide sayfa adı ve sayfa no vardır. Hak ediş kitabında dönem tarihleri gerçek Excel tarihidir.
- Sayısal hücreler raporda görünen hassasiyete yuvarlanır (`num:1` → 1 ondalık). Ara toplam ve genel toplam, yuvarlanmış satırları toplar. Örneğin iki adet 1,005 değeri iki ondalıkla 1,01 + 1,01 = 2,02 olur. `fmt` verilmemiş sütunda sayı dosyaya tam değeriyle yazılır (0,0004 → 0,0004); 3 ondalık sınırı yalnız görünen metindedir.
- CSV (`src/csvout.js`): UTF-8 BOM; ayırıcı ve ondalık işareti **belge dilinin** Excel ayarına göredir (tr: `;` ve virgül, en: `,` ve nokta). Formül gibi başlayan metin (`=`, `+`, `-`, `@`, sekme) başına `'` konarak zararsızlaştırılır (Excel CSV'de bu işareti gösterir: işaretsiz `-F2` etiketi F2 hücresinin eksisi olarak okunurdu; etiketin işaretsiz görünmesi için XLSX çıktısını kullanın). Sayılar ve birimli ölçüler (`-5,2 kW`, `-20…+55 °C`) işaretsiz yazılır; `;`, tırnak ya da satır sonu içeren hücre tırnaklanır.
- İçe aktarma: paylaşılan dizgiler + sayfa XML'i (`readXlsx`); biçim, birleştirilmiş hücre ve tarih biçimi yorumlanmaz,
  formüllü hücrede son hesaplanmış değer okunur. CSV'de ayırıcı ilk satırdan kestirilir (`;`, sekme, `,`).
  CSV kodlaması: UTF-8 (BOM'lu/BOM'suz) ya da BOM'lu UTF-16; dosya geçerli UTF-8 değilse Windows-1254 (eski Türkçe Excel)
  okunur (`prices.js` `decodeBytes`).
  XLSX arşivi bir kez ve sınırlı açılır (yalnız XML/.rels girdileri; girdi başına 256 MB, toplam 512 MB, 20 000 girdi —
  zip bombasına karşı, `zipsafe.js`); sınır aşılırsa açıklayıcı hata verilir.
  Revizyon içe aktarmada başlık satırı tanınırsa ("Rev", "Tarih", "Açıklama", "Hazırlayan", "Kontrol", "Onay") sütunlar
  eşlenir; yoksa bu sırayla okunur. Aynı revizyon kodu güncellenir.

## Tablo sütunları (`src/colfit.js`)

PDF, Word ve rapor formu tablolarında sütun oranı içeriğe göre düzeltilir: bir sözcük, başlık ya da sağa yaslı tutar sütununa sığmıyorsa sütun genişler, yer geniş metin sütunlarından alınır (en çok %40). Sığmayan yoksa şablondaki oranlar aynen kalır; tablo genişliğinin %30'undan uzun tek sözcük sütunu genişletmez, bölünür.

## Belge dili

- Tarihler belge dilinde yazılır (`dateOut`). "Bugün" kullanıcının yerel takvim günüdür (`todayIso`). Rapor alanlarında açıkça verilen biçim korunur (`%<TARIH|yyyy-MM-dd>%`).
- Uzun grup başlıkları satıra kayar. Birden çok sayfa kaplayan başlığın yer imi ilk parçaya gider.
- Yerleşik şablonların başlık, sütun, not ve antet metinleri belge dilinde basılır (`src/formtexts.js`). Kullanıcının şablona yazdığı başka metin değişmez. <!-- geliştirici -->Yeni yerleşik şablon metni bu listeye eklenir (test denetler).<!-- /geliştirici -->
- Teknik şartname şablonunun madde metinleri çevrilmez; başka dilde şartname için o dilde `.vform` yüklenir.

## Metraj belgeleri (`src/boqreport.js`)

`METRAJ` penceresinden CSV yanında Excel (sayı hücreli), PDF ve Word alınır. Dinamik sembol durumları ve kanal / boru adları belge dilinde yazılır; blok ve katman adları çevrilmez.

## Çizim paftası

Sayfa ilkelleri kâğıt alanı varlıklarına çevrilir (1 birim = 1 mm): çizgiler `LINE` (çerçeve/başlık 0,35 mm,
`lineweight` indeksi 9), yazılar `TEXT` (yükseklik = punto × 25,4/72 × 0,718, Helvetica büyük harf oranı; sağ/orta
hizalı yazılar `halign` 2/1). Dolgular (başlık zemini, zebra) paftaya aktarılmaz. Değerler üretim anındaki değerlerdir
(canlı alan değildir); veri değişince `RAPORPAFTA` ile yeniden üretilir. Pafta ekleme, LAYOUTNEW gibi geri alma
yığınına girmez.

## Jenerik şablonlar (`forms/`)

`icindekiler`, `cihaz-listesi`, `malzeme-listesi`, `sayfa-listesi`, `pano-cetveli`, `revizyon-listesi`,
`klemens-plani`, `kablo-listesi`, `kablo-damar-plani`, `tel-listesi`. Hepsi VoltCAD'in kendi şablonlarıdır; hiçbir ticari
yazılımın form, makro ya da biçiminden alınmamıştır. Örnek veri içermezler.

## Varsayımlar ve sınırlar
- Malzeme listesinde cihaz bir kez sayılır (aynı DT'li NO + NC buton, ışıklı buton, iki bobinli röle). Şemadaki klemens, fiş ve kablo ile PLC kartları eklenir. Uzunluğu girilmemiş kablo adetle ve "uzunluk yok" notuyla yazılır. SEMAURET koruma cihazı, cetvel satırındaki katalog kaydıyla aynı cihazdır: her durumda bir kez sayılır.

- Latin dışı karakter (Kiril, Yunan, Arapça, CJK) varsa sistem yazı tipi gömülür; hiçbir yazı tipinde bulunmayan karakter `?` basılır ve uyarı verilir. Latin metin gömülü Liberation Sans alt kümesiyle yazılır; yalnız ✓ ✗ işaretleri standart ZapfDingbats'tır (gömülmez).
- Programın tek hat şemasındaki MCB / KAK sembolleri (`src/diagsym.js`), pano cihazları listede iken ayrıca sayılmaz. Katalog kaydı girilmemiş pano cihazları (ana şalter, ana KAK, tali pano çıkışı, devreler) aynı kalemde "katalog kaydı yok" olarak, pano/devre adıyla yazılır.
- Malzeme listesi fire/bağlantı payı eklemez; kablo miktarı devre boylarının toplamıdır.
- Malzeme listesinde sembol ile pano devresi arasında birebir eşleme yoktur: varsayılan ayar (`max`) bir katalog kimliği için
  çizimdeki sembol sayısı ile pano başvuru sayısının büyüğünü alır (çift sayımı önler; iki tarafta farklı cihazlar aynı
  kimliği taşıyorsa eksik sayar — bu durumda şablonda `sum` (toplam) kullanılmalıdır).
- Pano cetveli değerleri pano hesabının kendisidir (Iz: IEC 60364-5-52 Ek B tabloları; gerilim düşümü sınırları:
  IEC 60364-5-52 Madde 525 / proje sınırları); rapor yeniden hesaplamaz.
- Klemens planı çizimde klemens, kablo listesi ve kablo damar planı `KABLO` tanımı, tel listesi tel katmanlarında tel yoksa boş çıkar.

## Word (.docx) çıktısı

<!-- geliştirici -->`src/docx.js` `DocxDoc`, `PdfDoc` ile aynı akış arayüzünü sunar; <!-- /geliştirici -->PDF raporunu üreten kod `Doc` seçeneğiyle aynı içeriği düzenlenebilir Word belgesine yazar.

- Word veren belgeler: elektrik hesap raporu (`RAPOR` penceresi → *Word oluştur*), hak ediş (`HAKEDISWORD`), keşif / maliyet (`MALIYETWORD`), teknik şartname (`SARTNAME` penceresi → *Word*), metraj (`METRAJ` penceresi → *Word*).
- Koyu alt başlık (ör. "Devre 4 — Motor") PDF'te de Word'de de ardından gelen satırdan ya da tablodan ayrı sayfada kalmaz.
- Başlıklar gerçek Başlık 1–3 biçimidir, tablo başlığı her sayfada yinelenir, satır sayfa sonunda bölünmez, sayfa numarası alandır. Belge dili yazım denetimini, Arapça sayfa / tablo yönünü belirler.
- Grafikler vektörel EMF (`src/emf.js`), fotoğraflar PNG / JPEG olarak girer.
- Sınırlar: aydınlatma, GES verim, revizyon ve rapor yöneticisi formları Word'e yazılmaz (PDF / XLSX). Sayfa düzenini Word belirler; sayfa sayısı PDF'ten farklı olabilir.
