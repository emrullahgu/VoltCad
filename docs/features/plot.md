# Yazdırma (PLOT, -PLOT, PAGESETUP, PREVIEW) — Ü4.1, Ü4.2, Ü4.3, Ü4.5

AutoCAD tipi yazdırma çekirdeği. Kod: `src/plot/*.js` (saf mantık), `src/ext/plot.js` (arayüz ve komutlar),
`src/pdf.js` (vektörel PDF sayfası), `electron/ipc/plot.cjs` (masaüstü yazdırma). Testler: `tests/plot-core.test.js`.

## Komutlar

| Komut | Takma adlar | Ne yapar |
|---|---|---|
| `PLOT` | `PRINT`, `YAZDIR`, Ctrl+P | Yazdırma diyaloğu |
| `-PLOT` | `-PRINT`, `-YAZDIR` | Komut satırı sırası (betik ve LISP ile de çalışır) |
| `PAGESETUP` | `SAYFAAYARI` | Sayfa ayarı yöneticisi |
| `PREVIEW` | `PRE`, `ONIZLEME`, `ÖNİZLEME` | Tam önizleme |
| `LIMITS` | `SINIRLAR` | Çizim (modelde) ya da pafta sınırları |

İnceleme modunda (salt okunur) bu komutlar, Ctrl+P ve menü öğeleri kapalıdır.

## Ne düzeldi (Ü4.1)

- **NoPlot ve Defpoints katmanları artık basılmaz.** Katmanın "Yazdırma" bayrağı kapalıysa (`L.plot === false`) ya da
  katman adı `Defpoints` ise, o katmandaki çizim kâğıda gitmez. DWG yüklemesinde bayrak libredwg `plotFlag`
  alanından, DXF'te dosyadaki grup 290'dan okunur (`src/plot/dxfplot.js`; libredwg 290 yoksa da 0 verir, oysa yokluğu
  "yazdırılır" demektir). Kural tek yerde: `isPlotLayer(name, L)` (`src/plot/noplot.js`). PUBLISH ve rapor paftaları da bu kuralı izler.
  Blok başvurusunun kendi katmanı yazdırılmıyorsa içindeki nesneler başka katmanda olsa da basılmaz (AutoCAD gibi); iç içe bloklarda da geçerlidir.
- Model çıktısındaki 10 mm çerçeve, 18 mm antet ve sığdırmadaki %4 pay artık seçenek: diyalogda "Çerçeve", "Antet" ve
  "Sığdırma payı (%)". Yeni sayfa ayarının varsayılanı eski çıktıyla aynıdır (çerçeve + antet + %4).
- Ofset: "Çizimi ortala" kapalıyken çizimin sol alt köşesi yazdırılabilir alanın köşesine gelir ve X/Y (mm) kadar kayar.

## Yazdırma diyaloğu (Ü4.3)

| Bölüm | İçerik |
|---|---|
| Sayfa ayarı | Ad: `<Yok>`, `<Önceki yazdırma>`, adlandırılmış ayarlar; "Ekle…" geçerli ayarları adla saklar |
| Yazıcı / çizici | VoltCAD PDF, VoltCAD SVG, sistem yazdırma diyaloğu (web'de tarayıcı ile yazdır), sistem yazıcıları (masaüstü) |
| Kâğıt boyutu | ISO A0–A5, ISO B0–B5, ANSI A–E, ARCH A–E1, Letter, Legal, Tabloid, özel (10–50 000 mm); yön; ters çevir |
| Yazdırma alanı | Pafta (paftadayken), Kapsam (extents), Ekran (display), Sınırlar (LIMMIN/LIMMAX; paftada kâğıt sınırı), Pencere (`Pencere <` ile iki köşe) |
| Kaydırma | Ortala ya da X/Y mm |
| Ölçek | Kâğıda sığdır ya da çizimin ölçek listesi (`SCALELISTEDIT`) / özel 1:N; listeden ölçek seçmek Kâğıda sığdır işaretini kaldırır; çizgi kalınlıklarını ölçekle |
| Çizim stili tablosu | Yok (renkli), `monochrome.ctb`, `grayscale.ctb` ve kendi eklediğiniz tablolar |
| Gölgeli görünüm | Görüntülendiği gibi, tel kafes, gizli çizgi, tarama; kalite ve DPI (ayar saklanır; bkz. sınırlar) |
| Seçenekler | Saydamlığı yazdır (varsayılan kapalı, AutoCAD gibi), PDF katmanları (varsayılan açık), Nesne çizgi kalınlıkları, varsayılan kalınlık, kâğıt alanını en son çiz, kâğıt alanı nesnelerini gizle, çerçeve, antet (proje / pafta / çizen) |
| Kısmi önizleme | Kâğıt, yazdırılabilir alan (kesikli) ve çizimin yeri (mavi; sığmıyorsa kırmızı); alan, kâğıt, ölçek ve uyarılar. Uyarılar (kırpma, eksik altlık, eksik karakter) çıktı bitince sonuç iletisinde yeniden yazılır |

"Sayfa ayarına kaydet" ayarları geçerli paftanın (ya da modelin) sayfa ayarı yapar. "Önizleme…" tam önizlemeyi açar ve
kapatınca diyaloğa döner.

### Görünüm pencereleri

<!-- geliştirici -->`src/plot/vpview.js` (ekran ve çizdirme ortak). <!-- /geliştirici -->Çıktıda uygulananlar: bakış hedefi, görünüm burulması (DXF 51, derece), dikdörtgen olmayan kırpma
sınırı (340 + bayrak 0x10000), kapalı pencere (0x20000) ve pencere çerçevesi (kendi katmanında; o katman yazdırılmıyorsa basılmaz).

### Yazılar, çizgiler, noktalar

- Alan Ekran, Sınırlar ya da Pencere ise kâğıtta yer kalsa da alanın dışı basılmaz (AutoCAD gibi).
- Paftada kâğıt alanı varsayılan olarak pencerelerden sonra basılır (AutoCAD ve ekrandaki sıra).
- Altlık resimler (`IMAGE`, sahte renk haritası) PLOT, önizleme ve proje paketinde de basılır; kendi soluklaştırmaları her zaman geçerlidir.
- Yazılar PDF'te aranabilir ve kullanılan her karakter gömülüdür: Latin, Türkçe, Kiril, Yunan ve simgeler Liberation Sans 2.1.5 (SIL OFL 1.1) alt kümesiyle
  (`src/plot/basefont.js`; genişlikleri Helvetica ile aynı, büyük harf yüksekliği yazı yüksekliğine eşitlenir). Onda olmayan
  karakterler (çizimde ve antette) için masaüstünde sistem yazı tipi seçilir (`src/ext/plotfont.js`, PUBLISH ile ortak; gerekirse en çok
  4 yazı tipi); web'de karakter tuvalde çizilip Type 3 yazı tipi olarak gömülür (`src/plot/canvasfont.js`). Arapça harfler birleşik
  biçimde, Arapça ve İbranice sağdan sola basılır (`src/plot/bidi.js`). Bulunamayan karakterler "?" olur ve uyarı verilir.
  Kalın Liberation Sans Bold ile, italik 12° eğimle basılır (gömülü sistem yazı tipinde yalnız italik).
- SHX stilli yazı ekrandaki gibi tek çizgili, nesnenin çizgi kalınlığıyla basılır; üstünde görünmez, aranabilir yazı bulunur.
- Tarama çizgileri nesne / katman kalınlığıyla basılır. Kâğıtta 0,05 mm'den sık tarama dolu alan olur; çok büyük taramanın yalnız
  görünen çizgileri üretilir. Genişlikli polyline düz uçlu ve gönyeli köşelidir; blok ölçeği genişliği
  de ölçekler. Nokta işaretleri PDMODE / PDSIZE'a uyar.
- Yay, çember, elips ve yay parçalı polyline kâğıtta en çok yaklaşık 0,02 mm sapacak incelikte basılır (`src/plot/smooth.js`); tarama sınırı ve
  dikdörtgen olmayan pencere kırpması da böyledir. Kullanıcının çizdiği çokgen (köşe açısı 3,75°'den büyük) değişmez.
- Antette çizim adı boş bırakılırsa çıktı anındaki dosya adı basılır; sayfa ayarına yazılmaz, "Farklı kaydet"ten sonra yeni ad çıkar.
- Alanlar (FIELD) yazı tipi seçiminden önce güncellenir. Pafta PDF'inin başlığı "çizim - pafta" olur.
- Çizilecek nesne yoksa PUBLISH boş sayfa üretir. LTSCALE ve PSLTSCALE pafta açıkken de çizimin tümünü etkiler.
- İnç kâğıtlı paftada pencere ölçeği, antet ölçeği ve ek açıklama boyu ekranda da kâğıt birimine göre hesaplanır.
- Tasarım merkezinden alınan pafta sayfa ayarını ve kırpma sınırını (VPCLIP) korur.
- 5080 mm'den uzun sayfalarda PDF `/UserUnit` kullanır (PDF 1.6): ölçü gerçek kalır.

### Vektörel yazdırma

Kâğıda giden çizim, PDF dosyasıyla aynı içerik akışından üretilir. <!-- geliştirici -->`src/plot/svg.js` bu akışı SVG'ye çevirir (yalnız
`pdf.js`'nin kullandığı işleçler).<!-- /geliştirici --> Masaüstünde SVG, ana süreçte gizli ve betiksiz bir pencerede açılır ve
kâğıt ölçüsünde (mikron) yazdırılır. Yazıcı diyalogda seçildiyse sistem diyaloğu açılmaz.
"Sistem yazdırma diyaloğu" seçilirse işletim sistemi diyaloğu gelir. Web sürümünde gizli bir iframe ile tarayıcı
yazdırması başlar (`@page` kâğıt ölçüsü, kenar boşluğu sıfır). Ağ erişimi yoktur.

Yazıcıların yazdırılamayan kenarı 5 mm kabul edilir. Dosya cihazlarında (PDF, SVG) kenar sıfırdır. Çerçeve ya da antet
açıksa kenar en az 10 mm olur. Paftada da "Çerçeve" bu payı ayırıp çerçeveyi çizer; dışına taşan nesne kesilir ve uyarı verilir. Antet yalnız modelde çizilir,
paftada pay ayırmaz.

## Tam ve kısmi önizleme (Ü4.5)

`PREVIEW` geçerli sayfa ayarıyla kâğıda gidecek çizimi gösterir: yakınlaştır, uzaklaştır, sığdır, 1:1, Yazdır. SVG bir
`<img>` içinde gösterilir (betik çalışmaz). PLOT penceresinden açılınca kopya sayısı da taşınır. Kısmi önizleme "Ters çevir" açıkken dönmüş yerleşimi gösterir.

## -PLOT

İstemler AutoCAD sırasındadır; her adımda Enter varsayılanı alır.

```
Ayrıntılı yazdırma yapılandırması? [Evet/Hayır] <Hayır>:
Pafta adını girin ya da [?] <Model>:
```

"Hayır" (kısa yol):

```
Sayfa ayarı adını girin ya da [?] <>:           (Enter: paftanın geçerli ayarı)
Çıktı cihazı adını girin ya da [?] <pdf>:
Çıktı dosyaya yazılsın mı? [Evet/Hayır] <Hayır>:   (yalnız yazıcıda)
Dosya adını girin <…>:                             (PDF, SVG ya da "dosyaya yaz: Evet")
Sayfa ayarı değişiklikleri kaydedilsin mi? [Evet/Hayır] <Hayır>:
Yazdırılsın mı? [Evet/Hayır] <Evet>:
```

"Evet" (ayrıntılı):

```
Çıktı cihazı adını girin ya da [?] <pdf>:       ("DWG To PDF.pc3" VoltCAD PDF cihazıdır)
Kâğıt boyutunu girin ya da [?] <A3>:            (A1, ANSI_B, 600x900, "ISO full bleed A3 (420.00 x 297.00 MM)")
Kâğıt birimi [İnç/Milimetre] <Milimetre>:
Çizim yönü [Dikey/Yatay] <Yatay>:
Ters çevrilmiş yazdır? [Evet/Hayır] <Hayır>:
Yazdırma alanı [Ekran/Tümü/Sınırlar/Pencere(/pAfta)] <Tümü>:
Sol alt köşeyi belirtin:  Sağ üst köşeyi belirtin:   (Pencere seçilince)
Yazdırma ölçeği (gerçek ölçek 1:50 ya da kâğıt birimi=çizim birimi) [Sığdır] <Sığdır>:
Yazdırma kaydırması (x,y mm) [Ortala] <Ortala>:
Çizim stilleriyle yazdır? [Evet/Hayır] <Evet>:
Çizim stili tablosu adını girin ya da [?] (. = yok) <monochrome.ctb>:
Çizgi kalınlıklarıyla yazdır? [Evet/Hayır] <Evet>:
Gölgeli yazdırma ayarı [Ekrandaki gibi/Tel kafes/Gizli çizgi/Render] <Ekrandaki gibi>:   (yalnız modelde)
Çizgi kalınlıklarını ölçekle? [Evet/Hayır] <Hayır>:                                      (yalnız paftada)
Önce kâğıt alanı yazdırılsın mı? [Evet/Hayır] <Hayır>:                                   (yalnız paftada)
Kâğıt alanı nesneleri gizlensin mi? [Evet/Hayır] <Hayır>:                                (yalnız paftada)
Çıktı dosyaya yazılsın mı? / Dosya adını girin / Sayfa ayarı kaydedilsin mi? / Yazdırılsın mı?   (kısa yoldaki gibi)
```

İngilizce anahtar sözcükler alt çizgiyle (`_Yes`, `_Extents`, `_Fit`, `_Center`) her dilde çalışır.

AutoCAD'den farklar:

- `1:50` gerçek ölçektir (metre çizimde de 1:50 basılır). `1=0.05` yazımı AutoCAD gibi kâğıt birimi = çizim birimidir.
- "View" alanı ve "Visual styles" gölgeleme seçeneği yoktur.
- Yazıcı için "dosyaya yaz: Evet" PLT değil PDF dosyası üretir.
- Masaüstünde dosya, yalnız daha önce onaylanmış bir yola sorulmadan yazılır. Yeni bir yolda kaydetme penceresi o yolla
  açılır (güvenlik kuralı); bu yüzden ilk çalıştırma gözetimsiz olamaz.
- Betik (.scr) dosyasında boşluk Enter sayılır; boşluklu cihaz, kâğıt ve dosya adlarını LISP ile verin:
  `(command "-PLOT" "_Y" "Model" "DWG To PDF.pc3" …)`.

## Çizim sınırları (LIMITS)

`LIMITS` (`SINIRLAR`) iki köşe sorar; modelde çizim sınırlarını (LIMMIN/LIMMAX), paftada pafta sınırlarını değiştirir. Geri
alınabilir. "Sınırlar" yazdırma alanı bunu kullanır. DWG/DXF başlığından okunur, .vcad'de saklanır.
AutoCAD'in ON/OFF (LIMCHECK) seçeneği yoktur. Sınır yoksa tümü yazdırılır ve uyarı verilir (diyalog, `-PLOT`, `PREVIEW`).

## Sayfa ayarı modeli (Ü4.2)

<!-- geliştirici -->`src/plot/pagesetup.js`.<!-- /geliştirici --> Belgede `doc._pageSetups = {v: 1, named: {ad: ayar}, current: {'Model' | pafta adı: ayar}}`;
.vcad'de saklanır. <!-- geliştirici -->Ayar alanları:<!-- /geliştirici -->

<!-- geliştirici -->`name, device ('pdf' | 'svg' | 'system' | 'printer:<ad>'), paper, custom [w, h] mm, units ('mm' | 'in'), landscape,
upsideDown, area ('display' | 'extents' | 'limits' | 'window' | 'layout' | 'view'), window, view, scale ('fit' | N),
lwScale, transparency, pdfLayers, center, offset [x, y] mm, styleTable, plotStyles, plotLw, lineMm, paperspaceLast, hidePaperspace, shade,
quality, dpi, frame, titleBlock, fitPad, margins, title {project, drawing, author}`<!-- /geliştirici -->

Adlandırılmış ayarda ayrıca `model` (true: model ayarı, false: pafta ayarı) bulunur. Dosyadan grup 70'in 1024 bitinden okunur, "Ekle…"
ve "Yeni…" açık sekmenin türünü yazar, düzenleme türü değiştirmez. Alanı olmayan eski .vcad ayarında tür çizim alanından tahmin edilir.

AutoCAD dosyasından okunan ayarda "Varsayılan" kalınlık 0,25 mm'dir (LWDEFAULT'un ilk değeri; VoltCAD'in kendi ayarı kaydın XDATA'sından gelir).
Paftanın kaydı yoksa varsayılan: kâğıt = paftanın kendi boyutu (katalogda birebir yoksa sığan en küçük A, A0'dan büyükse özel), alan = pafta, ölçek 1:1, çerçeve/antet/pay yok. Modelin varsayılanı eski çıktıdır. STYLESMANAGER'da etkin tablo seçiliyse iki varsayılan da o tabloyla açılır.

Paftada ölçü birimi çizimin INSUNITS değeri değil, sayfa ayarının kâğıt birimidir (`units`: mm → 1, inç → 25,4): 1:1, bir
kâğıt birimini bir mm (ya da inç) basar. PLOT, önizleme ve PUBLISH birimi aynı işlevle çözer (`resolvePaperUnits`): dosyadan gelen inç kodu, sınırları 70 birimden
büyük paftada unutulmuş sayılır ve mm olur; `-PLOT`'ta seçilen inç (`unitsSet`) değişmez. Alan "Pafta" ve "Ortala" kapalıyken kâğıt alanının (0,0) noktası yazdırılabilir
alanın köşesine (+ kaydırma) gelir; "Ortala" açıkken pafta sınırları kâğıda ortalanır. Paftanın dışına taşan nesne paftayı kaydırmaz: kesilir ve uyarı verilir. "Tümü" kâğıt nesneleriyle birlikte
görünüm pencerelerini de kapsar. Yeni çizim yüklenince önceki çizimin ayarları silinir.

### DXF / DWG bağlantısı

<!-- geliştirici -->Bağlı: `src/dxf2004.js` LAYOUT ve PLOTSETTINGS kayıtlarını bu işlevlerle yazar, `src/dxf/tableprops.js` DXF metninden okur, kaynak
yaması (`src/dxf/patchwriter.js`) yalnız değişen grupları değiştirir.<!-- /geliştirici --> Çizim birimi değişince model ayarlarının ölçek grupları da yenilenir. AutoCAD'de karşılığı olmayan alanlar (çerçeve, antet, başlık
metinleri, SVG çıktısı, çizgi kalınlığı) kaydın `VOLTCAD` XDATA'sındadır.


- `pageSetupToPlotSettings(ayar, {unitMm, isModel, paperSpace})` → `[[kod, değer], …]`: AcDbPlotSettings alt sınıf grupları
  (1, 2, 4, 6, 40–49, 140–143, 70, 72–78, 7, 147–149). DXF yazarı kayıtlı ayarı olan her LAYOUT nesnesinde A3 şablonu yerine bunu yazar.
- `pageSetupFromPlotSettings(gruplar | nesne, {unitMm, paperSpace})` → ayar. <!-- geliştirici -->`[[kod, değer]]`, `{kod: değer}` ya da
  `src/dwg/r2000.js` LAYOUT nesnesi (`pageName, printer, plotFlags, mLeft … plotOrigin, winMin, winMax, realUnits,
  drawUnits, styleSheet, scaleType`) kabul edilir.<!-- /geliştirici -->
- `docPageSetups(doc)` / `setDocPageSetups(doc, veri)`: belge deposu.
- Yükleme kancası (`src/ext/plot.js`): `db.layouts[i]` PLOTSETTINGS alanları taşıyorsa (ya da `plotSettings`
  nesnesi) o paftanın sayfa ayarı otomatik kurulur. <!-- geliştirici -->DXF'te bu alanlar ham metinden gelir; DWG'de libredwg vermez.<!-- /geliştirici -->
- Model için `unitMm` = 1 çizim biriminin mm karşılığı; pafta için `paperSpace: true`. Ölçek: 143/142 = N · kâğıtMm / unitMm
  (kâğıtMm: grup 72 = 0 → 25,4). Standart ölçek 16 yalnız bu oran 1 iken yazılır.
- Kenar boşlukları (40–43) ortamın kenarlarıdır; grup 73'e göre çizimin kenarlarına döndürülür. "Kâğıt alanını en son çiz"
  bayrağı 512'dir.
- Kanonik ortam adı: `canonicalMediaName(kâğıt, {fullBleed, landscape})` / `paperFromMediaName(ad)` (`src/plot/papers.js`).
- Döndürme (73): ISO ortamları yatay, ANSI/ARCH ortamları dikey kabul edilir; istenen yön buna göre 0/1, ters çevirme +2.

## Eklenti API'si

```js
registerPlotStyleTable({ name: 'acad.ctb', kind: 'ctb', colorMode: 'color', styleFor: (p, { doc, layer }) => ({ color: '#000000', lw: 0.35 }) })
```

CTB/STB birimi ([plotstyles.md](plotstyles.md)) tablolarını bununla ekler. `pdf.js` seçenekleri: `paperSize, margins, fitPad, center,
offset, upsideDown, lwScale, colorMode ('color' | 'mono' | 'gray'), plotStyle(p, ctx), plotHidden`; hepsi isteğe bağlı.
`plotPage(doc, opts)` sayfayı çözülmemiş içerik akışıyla (`content`) döndürür.

`app.plotSetup = {current(name), set(name, ayar), run(ayar, name)}`: diğer birimler (PUBLISH) için.

## Bilinen sınırlar

- Katmanın "Yazdırma" bayrağı DXF 2004 ve DWG R2000 kaydında yazılır (290). Sayfa ayarları DXF'te gidip gelir (model, paftalar ve
  adlandırılmış ayarlar). DWG R2000 kaydında yalnız LAYOUT içindeki ayar yazılır; bu alanlar okunamadığından DWG'den
  geri okunmaz.
- Hiç ayarlanmamış sayfa ayarı (yazıcı adı boş ya da modelde `none_device`) okunmaz: VoltCAD'in varsayılanı geçerli kalır.
- Gölgeli / gizli çizgi / tarama yazdırması yok; ayar saklanır, çizim tel kafes basılır (diyalog uyarır).
- TrueType stillerinin ailesi PDF'e geçmez: yazı Liberation Sans ya da kapsayan sistem yazı tipiyle basılır.
- Arapça, Çince… için sistem yazı tipi yalnız masaüstünde okunur; web'de bu karakterler PDF'e ince noktalı resim olarak gömülür
  (aranır, çok büyütülünce kenarı pürüzlenir). Arapça'da yalnız Unicode sunum biçimleri kullanılır (OpenType kuralları, hareke
  yerleşimi ve kaşida yok); satır yönü soldan sağadır.
- Üstten bakmayan (3B yönlü) görünüm pencereleri üstten görünüşle çizdirilir.
- XLINE ve RAY çizdirilen pencereye (paftada görünüm penceresine) kırpılarak basılır.
- `view` alanı (adlandırılmış görünüm) henüz bağlı değil; ekran görünümü (yoksa tümü) kullanılır ve uyarı verilir.
- "Kâğıt alanı nesnelerini gizle" AutoCAD'deki gibi nesneleri çıktıdan çıkarmaz: 3B gizli çizgi (HIDE) seçeneğidir. VoltCAD gizli çizgi yazdırmadığı için çıktıyı değiştirmez, dosyada saklanır.
- `monochrome.ctb` ve `grayscale.ctb` yerleşiktir; kendi CTB/STB dosyalarınız için: [plotstyles.md](plotstyles.md).
- `PLOT` saydamlığı yalnız **Saydamlığı yazdır** işaretliyken uygular (AutoCAD gibi, başta kapalı). `PUBLISH` sayfa ayarındakini değil kendi saydamlık seçeneğini kullanır (başta açık).
- Gradyan taramalar SVG yazdırmada düz gri tonla gösterilir (PDF dosyasında gradyan korunur). Siyah-beyazda ve sabit renk veren tabloda gradyan yerine düz dolgu basılır.
- Yazıcının gerçek yazdırılamayan kenarı sorgulanmaz (5 mm kabulü).
- <!-- geliştirici -->Çekirdekteki eski "Ölçekli PDF" diyaloğu `src/main.js` içinde duruyor. <!-- /geliştirici -->`PLOT`, Ctrl+P, **Dosya → Yazdır / ölçekli PDF…** ve üst çubuktaki **Dışa aktar ▾ → Ölçekli PDF / yazdır…** aynı pencereyi açar.
