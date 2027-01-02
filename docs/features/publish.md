# Yayınlama (PUBLISH / YAYINLA): çok sayfalı PDF, PDF katmanları, saydamlık, görüntü, Unicode yazı tipi

**Dosyalar:** `src/plot/publish.js` (sayfa listesi, sayfa ayarı, yayın işi, DSD, JPEG çözücü — DOM'suz), `src/plot/png.js` (PNG çözücü: 1–16 bit, geçişmeli, tRNS), `src/ext/publish.js` (komut ve diyalog), `src/pdf.js` (PDF katmanları, saydamlık, raster görüntü, gömülü yazı tipi, üst bilgi), `src/ttf.js` (TrueType okuma, alt küme, PDF gömme parçaları), `electron/ipc/fonts.cjs` (sistem yazı tipi okuma, ad alanı `fonts`), `src/plot/layerprops.js` (DXF çizdirme bayrağı ve saydamlık), `src/quietload.js` (ikinci çizimi geçerli çizimi etkilemeden yükleme; KARŞILAŞTIR ile ortak). Testler: `tests/publish.test.js`, `tests/publish-ext.test.js`, `tests/fonts-ipc.test.js`.

Plan: `docs/arastirma/2026-12-21-urunlesme-plani.md` §3.5 ve §8.1 Ü4.6.

## Komutlar

| Komut | İş |
|---|---|
| `PUBLISH`, `YAYINLA` | Seçilen paftaları PDF olarak yazar |

## Kullanım
`PUBLISH` ya da `YAYINLA` yazın (**Dosya** menüsünde de "Yayınla: tüm paftalar tek PDF…"). Diyalog:

- **Sayfa listesi.** Açılışta geçerli çizimin paftaları gelir (pafta yoksa Model). "Sayfa eklerken Model'i de ekle" işaretliyse Model de eklenir (AutoCAD *Include model when adding sheets*). "Çizim ekle…" başka bir DWG/DXF dosyasını açmadan okur ve sayfalarını listeye ekler; geçerli çizim değişmez. Masaüstünde eklenen çizimler her yayında diskten yeniden okunur (kayıtlı son hâl basılır); okunamazsa eklendiği andaki hâli uyarıyla basılır. Web sürümü diske yeniden erişemez: dosya değiştiyse yeniden ekleyin. Eklenen çizimin dış referansları kendi klasörüne göre yüklenir, bulunamayanlar bildirilir. Aynı adlı iki çizim PDF'te "plan" ve "plan (2)" olarak ayrılır. Eklenen çizimde tarih ve dosya adı alanları yayın anında o çizime göre güncellenir; proje bilgisi ve özel alanlar dosyadaki değerleriyle kalır.
- **Resim ve PDF altlıkları.** Eklenen çizimin altlıkları o çizimin klasörüne göre bulunur ve basılır; açılmamış paftalardaki altlıklar da beklenir. Bulunamayan ya da okunamayan dosya, yayından sonra adıyla bildirilir; yerine çerçevesi basılır. Yalnız basılan sayfalarda görünen altlıklar bildirilir. `.vcad` projesi listeye eklenemez: projeyi açıp kendi sekmesinde yayınlayın ya da DXF / DWG olarak kaydedip o dosyayı ekleyin.
- **Sıra.** ↑ / ↓ düğmeleri; PDF'teki sayfa sırası listedeki sıradır. × listeden çıkarır, onay kutusu sayfayı bu yayından dışarıda bırakır.
- **Sayfa ayarı (sayfa başına).** Kâğıt (Otomatik, A4…A0), yön (Otomatik / Yatay / Dikey), ölçek (Otomatik, Sığdır, 1:N). Pafta için "Otomatik" kâğıt, PLOT'taki gibi paftanın kendi boyutudur (dosyada güvenilir boyut yoksa içeriği alan en küçük kâğıt; PLOT o paftada A3 önerir). Paftanın dışına taşan nesne kâğıdı büyütmez: kesilir ve uyarı verilir. Kayıtlı sayfa ayarı ya da listede seçilen ölçek yüzünden kâğıda sığmayan sayfalar da yayından sonra adıyla bildirilir (eklenen çizimlerde de). Pafta kâğıda hem eni hem boyuyla sığıyorsa ölçek 1:1'dir; sığmıyorsa sığdırılır. Model için "Otomatik" A3, kapsama sığdırma, 10 mm çerçeve.
- **Paftanın sayfa ayarı (PAGESETUP).** Seçenek açıkken (varsayılan) sayfa ayarı kayıtlı pafta ya da model, PLOT ile aynı sonucu verir (`src/plot/layoutpage.js`): kâğıt, ölçek, kaydırma, çizim stili tablosu, çizgi kalınlığı. Listede seçilen kâğıt, yön ve ölçek önceliklidir; "Siyah-beyaz" ve varsayılan kalınlık yalnız ayarı olmayan sayfalarda geçerlidir. Alanı "Ekran" olan ayar yalnız ekrandaki sekmede ekran görünümünü basar; ötekilerde tümü basılır ve uyarı verilir. Antette tarih ve boş bırakılmış çizim adı PLOT gibi doldurulur. Kâğıt ölçüsü paftanın kâğıt birimindedir (INSUNITS değil). A0'dan büyük pafta küçültülmez, kendi boyutunda sayfa olur. "Çizim ekle…" ile eklenen çizimin sayfa ayarları da dosyasından okunur. Proje paketi ve rapor kitabı da aynı hesabı kullanır.
- **Satır başına sayfa ayarı.** "Sayfa ayarı" sütununda çizimin adlandırılmış ayarı seçilebilir; paftanın kendi ayarının yerine geçer. DSD'nin `Setup=` alanıyla gidip gelir (`ad|çizim` yazımında yalnız ad kullanılır, ayar o çizimden alınmaz). Çizimde yoksa paftanın ayarı kullanılır ve uyarı verilir.
- **Ortak ayarlar.** Siyah-beyaz, nesne çizgi kalınlıkları, varsayılan kalınlık.
- **Çıktı.** Tek çok sayfalı PDF ya da sayfa başına ayrı PDF (hepsi tek ZIP içinde; her PDF yalnız kendi kullandığı glifleri gömer). Yer imleri: çizim → sayfa ağacı.
- **PDF katmanları.** Her çizim katmanı PDF'te açılıp kapatılabilen bir katman (OCG) olur. Birden çok çizim yayınlanınca katman paneli çizim adına göre gruplanır ("Pano / DUVAR").
- **Saydamlık.** Katman saydamlığı (%0–90) ve nesne saydamlığı (DXF 440) PDF'e geçer (ExtGState `/CA` `/ca`). DXF'te ikisi de dosyadan okunur; DWG'de aşağıdaki sınırlamalara bakın. Kapalıyken her şey opak basılır (AutoCAD *Plot transparency* kapalı gibi).
- **Görüntüler.** IMAGE (altlık resim) nesneleri raster olarak gömülür. PNG ve JPEG `data:` kaynakları tarayıcıdan bağımsız çözülür (JPEG yeniden sıkıştırılmadan); EXIF yönü 1 olmayan JPEG (ör. dik çekilmiş telefon fotoğrafı) ve diğer yerel kaynaklar (blob) tuvalle okunur, uzun kenar en çok 4096 piksel. Ağdan görüntü çekilmez. Çözülemeyen görüntünün yalnız çerçevesi basılır. Birden çok sayfada geçen aynı görüntü (ör. logo) dosyaya bir kez yazılır.
- **Çizdirilmeyen katmanlar.** "Çizdirilmeyen katmanları atla" açıkken çizdirme bayrağı kapalı (DWG/DXF'te LAYER 290 = 0, VoltCAD'de `plot = false`) katmanlar ve `DEFPOINTS` basılmaz; bu katmanlardaki bloklar içindekilerle birlikte atlanır. Kapalıyken hepsi basılır.
- **Yazı tipi (Unicode).** Aşağıya bakın.
- **PDF bilgileri.** Başlık, yazar, konu, anahtar sözcükler; oluşturma tarihi otomatik.
- **DSD.** "Listeyi kaydet (DSD)…" AutoCAD yayın listesi biçiminde yazar (sayfa adı, çizim yolu, pafta). VoltCAD'e özgü ayarlar `VoltCAD_*` anahtarlarında durur; AutoCAD bunları yok sayar. "Liste yükle (DSD)…" AutoCAD'in yazdığı DSD'yi de okur. Çıktı türü (`Type` 5: sayfa başına PDF, 6: tek PDF) ve yer imi seçeneği de taşınır. Çizimler tam yolla eşlenir: aynı adlı ama başka klasördeki çizim ayrı çizimdir (yol bilinmeyen web sürümünde ad yeterlidir). Başka çizimler masaüstünde yalnız daha önce açılmış (güvenilir) yollardan okunur; açılamayanlar ⚠ ile işaretlenir ve "Çizim ekle…" ile yeniden eklenir.

Liste, seçenekler ve PDF bilgileri proje verisinde (`.vcad`) saklanır. Liste ve PDF bilgileri çizimin kimliğiyle (yol, belge UID'si) birlikte tutulur: başka çizim açılınca sıfırdan başlar, aynı çizimde sonradan eklenen paftalar listeye girer, yeniden adlandırılan pafta kendi satırını (dahil, ayar, sıra) korur. Çıktı seçenekleri son kullanılan değerlerdir. Komut inceleme modunda yasaktır (plot ile aynı sınıf).

## Unicode yazı tipi gömme
> Aşağıda "Helvetica" ve "Symbol", bu kodlamalarla yazılan temel yazı tipidir; ikisi de Liberation Sans alt kümesi olarak gömülür (bkz. plot.md "Yazılar").

Helvetica kodlaması Türkçe karakterleri zaten doğru basar (cp1254 + `/Differences`: Ğ, İ, Ş, ğ, ı, ş). Kiril, Yunanca (Symbol'de olmayanlar), Arapça, Çince gibi karakterler Helvetica'da yoktur; eskiden "?" basılıyordu. Şimdi:

- **Kip.** "Gerektiğinde göm" (varsayılan): yalnız Helvetica / Symbol'ün basamadığı karakter içeren yazılar gömülü yazı tipiyle yazılır; Latin ve Türkçe yazılar değişmez (dosya küçük kalır). "Bütün yazıları gömülü yazı tipiyle yaz": bütün çizim yazıları gömülü yazı tipiyle (genişlikler yazı tipinin kendi ölçüleri). "Gömme": eski davranış.
- **Yazı tipi kaynağı.** Masaüstünde sistem yazı tipleri listelenir (Windows `Fonts`, macOS `/Library/Fonts` …, Linux `/usr/share/fonts` …); geniş kapsamlı olanlar önde (Arial Unicode, Noto Sans, DejaVu Sans, Segoe UI, Arial…). "Otomatik", çizimdeki Latin dışı karakterlerin tümünü kapsayan ilk gömülebilir yazı tipini (yoksa en çoğunu kapsayanı) seçer; listeden seçilen yazı tipi bu cihazda hatırlanır ve "Otomatik" seçilince unutulur. Web sürümünde "Yazı tipi dosyası…" ile bir `.ttf` / `.ttc` seçilir. Oluşturucu dosyayı yol ile değil, ana sürecin verdiği kimlikle ister; yalnız yazı tipi klasörleri taranır.
- **Lisans.** Yazı tipinin gömme izni okunur: "restricted license" ve "bitmap only" yazı tipleri gömülmez (uyarı verilir); "no subsetting" bitli yazı tipi alt küme yapılmadan bütün glifleriyle gömülür.
- **PDF yapısı.** Type0 / CIDFontType2, `Identity-H`, `CIDToGIDMap /Identity`, `FontFile2` alt kümesi (kullanılmayan glifler boşaltılır, bileşik glif parçaları eklenir, glif numaraları korunur), `/W` genişlikleri ve `ToUnicode` CMap'i (kopyala-yapıştır ve arama doğru çalışır). Alt küme adı `ABCDEF+PostScriptAdı` biçimindedir.
- **Eksik glif.** Gömülü yazı tipinde olmayan karakter Helvetica / Symbol'e düşer; orada da yoksa "?" olur. Yayından sonra kullanılan yazı tipinde bulunmayan karakterler listelenerek uyarı verilir. Seçilen yazı tipi yetmezse kalan karakterler için en çok dört yazı tipi daha gömülür. Sistem yazı tipi bulunamazsa ya da web sürümünde PLOT'taki yol izlenir: gömülü Liberation Sans, sonra tuvalde çizilen karakter; "?" yalnız bunlarda da olmayan karakterde (ya da gömme kapalıyken) çıkar.
- **Desteklenmeyenler.** CFF tabanlı OpenType (`.otf`), dikey yazı, OpenType biçimlendirme kuralları (Arapça yalnız Unicode sunum biçimleriyle), SHX yazı tiplerinin gömülmesi.

## Geliştirici notları
- `plotPdf` / `plotPdfMulti` sayfa seçenekleri (hepsi isteğe bağlı; verilmezse çıktı eskisiyle bayt bayt aynıdır): `ocg`, `ocgGroup`, `transparency`, `images`, `resolveImage(src, prim)`, `font` (`EmbeddedFont`), `fontMode` (`'auto'|'always'`), `skipLayer(layer, doc)`.
- `buildPdf` ek girdileri: `pages[i].ocgs`, `pages[i].extG`, `opts.fonts`, `opts.meta`. OCG kullanılınca dosya PDF 1.5 olur.
- Eklenti kancaları (`src/ext-api.js`): `registerPdfImageResolver(async (src, prim) => {w, h, rgb|rgba|jpeg} | null)` — ör. OLE2FRAME önizleme bitmap'ini `img` ilkeline bağlayan modül; `registerPdfPrimEmitter(type, fn)` — eklentinin özel ilkel türü için PDF işleçleri; `registerPublishSource({id, label, sheets(host)})` — diyaloğa ek sayfa kaynağı (ör. sekmelerdeki açık çizimler; şimdilik böyle bir kaynak kayıtlı değildir, açık çizimler de "Çizim ekle…" ile dosyadan eklenir).
- Saf modüller DOM kullanmaz; testler kendi ürettiği TrueType yazı tipiyle (`tests/_ttf-fixture.js`) ve PNG/JPEG baytlarıyla çalışır.

## Sınırlamalar
- DWG'de katman saydamlığı okunamaz ; nesne saydamlığı yalnız ayrıştırıcı geçerli bir alfa baytı verirse kullanılır. DXF'te ikisi de ham dosyadan okunur.
- Blok içindeki nesnelerin kendi saydamlığı kullanılmaz: eklemenin (INSERT) ya da içerik katmanının saydamlığı geçerlidir.
- DXF 2004 kaydı katmanın çizdirme bayrağını (290), katman saydamlığını (`AcCmTransparency`) ve nesne saydamlığını (440) yazar. DWG R2000'de nesne saydamlığı yoktur.
- CTB/STB çizim stili tablosu yalnız paftanın sayfa ayarından (PAGESETUP) gelir; yayın listesinin kendi seçeneği renkli / siyah-beyazdır ([plotstyles.md](plotstyles.md)).
- Arka planda yayınlama, DWF/DWFx çıktısı, şifreli PDF, PDF/A yok.
- OLE nesneleri önizleme resmiyle basılır (`src/ole/pdfimage.js`), PNG önizleme de girer ([ole](ole.md)).
