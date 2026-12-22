# Yayınlama (PUBLISH / YAYINLA): çok sayfalı PDF, PDF katmanları, saydamlık, görüntü, Unicode yazı tipi

**Dosyalar:** `src/plot/publish.js` (sayfa listesi, sayfa ayarı, yayın işi, DSD, PNG/JPEG çözücü — DOM'suz), `src/ext/publish.js` (komut ve diyalog), `src/pdf.js` (PDF katmanları, saydamlık, raster görüntü, gömülü yazı tipi, üst bilgi), `src/ttf.js` (TrueType okuma, alt küme, PDF gömme parçaları), `electron/ipc/fonts.cjs` (sistem yazı tipi okuma, ad alanı `fonts`). Testler: `tests/publish.test.js`, `tests/fonts-ipc.test.js`.

Plan: `docs/arastirma/2026-12-21-urunlesme-plani.md` §3.5 ve §8.1 Ü4.6.

## Kullanım
`PUBLISH` ya da `YAYINLA` yazın (Dışa aktar menüsünde de "Yayınla (PUBLISH)"). Diyalog:

- **Sayfa listesi.** Açılışta geçerli çizimin paftaları gelir (pafta yoksa Model). "Sayfa eklerken Model'i de ekle" işaretliyse Model de eklenir (AutoCAD *Include model when adding sheets*). "Çizim ekle…" başka bir DWG/DXF dosyasını açmadan okur ve sayfalarını listeye ekler; geçerli çizim değişmez.
- **Sıra.** ↑ / ↓ düğmeleri; PDF'teki sayfa sırası listedeki sıradır. × listeden çıkarır, onay kutusu sayfayı bu yayından dışarıda bırakır.
- **Sayfa ayarı (sayfa başına).** Kâğıt (Otomatik, A4…A0), yön (Otomatik / Yatay / Dikey), ölçek (Otomatik, Sığdır, 1:N). Pafta için "Otomatik" kâğıt, pafta sınırlarını alan en küçük A kâğıdıdır ve pafta kâğıda sığıyorsa ölçek 1:1'dir (eski PUBLISH ile aynı kural). Model için "Otomatik" A3, kapsama sığdırma, 10 mm çerçeve.
- **Ortak ayarlar.** Siyah-beyaz, nesne çizgi kalınlıkları, varsayılan kalınlık.
- **Çıktı.** Tek çok sayfalı PDF ya da sayfa başına ayrı PDF (hepsi tek ZIP içinde; her PDF yalnız kendi kullandığı glifleri gömer). Yer imleri: çizim → sayfa ağacı.
- **PDF katmanları.** Her çizim katmanı PDF'te açılıp kapatılabilen bir katman (OCG) olur. Birden çok çizim yayınlanınca katman paneli çizim adına göre gruplanır ("Pano / DUVAR").
- **Saydamlık.** Katman saydamlığı (%0–90) ve DXF 440 biçimindeki nesne saydamlığı PDF'e geçer (ExtGState `/CA` `/ca`). Kapalıyken her şey opak basılır (AutoCAD *Plot transparency* kapalı gibi).
- **Görüntüler.** IMAGE (altlık resim) nesneleri raster olarak gömülür. PNG ve JPEG `data:` kaynakları tarayıcıdan bağımsız çözülür (JPEG yeniden sıkıştırılmadan); diğer yerel kaynaklar (blob) tuvalle okunur, uzun kenar en çok 4096 piksel. Ağdan görüntü çekilmez. Çözülemeyen görüntünün yalnız çerçevesi basılır.
- **Çizdirilmeyen katmanlar.** "Çizdirilmeyen katmanları atla" açıkken çizdirme bayrağı kapalı (`plot = false`) katmanlar ve `DEFPOINTS` basılmaz.
- **Yazı tipi (Unicode).** Aşağıya bakın.
- **PDF bilgileri.** Başlık, yazar, konu, anahtar sözcükler; oluşturma tarihi otomatik.
- **DSD.** "Listeyi kaydet (DSD)…" AutoCAD yayın listesi biçiminde yazar (sayfa adı, çizim yolu, pafta). VoltCAD'e özgü ayarlar `VoltCAD_*` anahtarlarında durur; AutoCAD bunları yok sayar. "Liste yükle (DSD)…" AutoCAD'in yazdığı DSD'yi de okur. Başka çizimler masaüstünde yalnız daha önce açılmış (güvenilir) yollardan okunur; açılamayanlar ⚠ ile işaretlenir ve "Çizim ekle…" ile yeniden eklenir.

Liste, seçenekler ve PDF bilgileri proje verisinde (`.vcad`) saklanır. Komut inceleme modunda yasaktır (plot ile aynı sınıf).

## Unicode yazı tipi gömme
Helvetica (PDF standart yazı tipi) Türkçe karakterleri zaten doğru basar (cp1254 + `/Differences`: Ğ, İ, Ş, ğ, ı, ş). Kiril, Yunanca (Symbol'de olmayanlar), Arapça, Çince gibi karakterler Helvetica'da yoktur; eskiden "?" basılıyordu. Şimdi:

- **Kip.** "Gerektiğinde göm" (varsayılan): yalnız Helvetica / Symbol'ün basamadığı karakter içeren yazılar gömülü yazı tipiyle yazılır; Latin ve Türkçe yazılar değişmez (dosya küçük kalır). "Bütün yazıları gömülü yazı tipiyle yaz": bütün çizim yazıları gömülü yazı tipiyle (genişlikler yazı tipinin kendi ölçüleri). "Gömme": eski davranış.
- **Yazı tipi kaynağı.** Masaüstünde sistem yazı tipleri listelenir (Windows `Fonts`, macOS `/Library/Fonts` …, Linux `/usr/share/fonts` …); geniş kapsamlı olanlar önde (Arial Unicode, Noto Sans, DejaVu Sans, Segoe UI, Arial…). "Otomatik" ilk gömülebilir öncelikli yazı tipini seçer; seçim bu cihazda hatırlanır. Web sürümünde "Yazı tipi dosyası…" ile bir `.ttf` / `.ttc` seçilir. Oluşturucu dosyayı yol ile değil, ana sürecin verdiği kimlikle ister; yalnız yazı tipi klasörleri taranır.
- **Lisans.** OS/2 `fsType` okunur: "restricted license" ve "bitmap only" yazı tipleri gömülmez (uyarı verilir); "no subsetting" bitli yazı tipi alt küme yapılmadan bütün glifleriyle gömülür.
- **PDF yapısı.** Type0 / CIDFontType2, `Identity-H`, `CIDToGIDMap /Identity`, `FontFile2` alt kümesi (kullanılmayan glifler boşaltılır, bileşik glif parçaları eklenir, glif numaraları korunur), `/W` genişlikleri ve `ToUnicode` CMap'i (kopyala-yapıştır ve arama doğru çalışır). Alt küme adı `ABCDEF+PostScriptAdı` biçimindedir.
- **Eksik glif.** Gömülü yazı tipinde olmayan karakter Helvetica / Symbol'e düşer; orada da yoksa "?" olur. Gömülecek yazı tipi bulunamazsa ve çizimde Latin dışı yazı varsa yayından sonra uyarı gösterilir.
- **Desteklenmeyenler.** CFF tabanlı OpenType (`.otf`), dikey yazı, sağdan sola sıralama (Arapça/İbranice glifler basılır ama mantıksal sırayla), birleşik harf biçimlendirmesi (shaping), SHX yazı tiplerinin gömülmesi.

## Geliştirici notları
- `plotPdf` / `plotPdfMulti` sayfa seçenekleri (hepsi isteğe bağlı; verilmezse çıktı eskisiyle bayt bayt aynıdır): `ocg`, `ocgGroup`, `transparency`, `images`, `resolveImage(src, prim)`, `font` (`EmbeddedFont`), `fontMode` (`'auto'|'always'`), `skipLayer(layer, doc)`.
- `buildPdf` ek girdileri: `pages[i].ocgs`, `pages[i].extG`, `opts.fonts`, `opts.meta`. OCG kullanılınca dosya PDF 1.5 olur.
- Eklenti kancaları (`src/ext-api.js`): `registerPdfImageResolver(async (src, prim) => {w, h, rgb|rgba|jpeg} | null)` — ör. OLE2FRAME önizleme bitmap'ini `img` ilkeline bağlayan modül; `registerPdfPrimEmitter(type, fn)` — eklentinin özel ilkel türü için PDF işleçleri; `registerPublishSource({id, label, sheets(host)})` — diyaloğa ek sayfa kaynağı (ör. çoklu çizim sekmesi gelince açık diğer çizimler).
- Saf modüller DOM kullanmaz; testler kendi ürettiği TrueType yazı tipiyle (`tests/_ttf-fixture.js`) ve PNG/JPEG baytlarıyla çalışır.

## Sınırlamalar
- Adlandırılmış sayfa ayarı (PAGESETUP, Ü4.2) henüz yok: sayfa ayarı yayın listesinde tutulur.
- CTB/STB çizim stili tabloları (Ü4.4) yok: yalnız renkli / siyah-beyaz.
- Arka planda yayınlama, DWF/DWFx çıktısı, şifreli PDF, PDF/A yok.
- OLE nesneleri: `src/ole/` önizleme bitmap'i `img` ilkeli olarak üretirse kendiliğinden basılır; bu bağlantı OLE biriminde yapılacak.
- Ana menüdeki eski "Tüm paftalar → çok sayfalı PDF" öğesi henüz eski hızlı yolu çağırıyor (bağlantı noktası: `src/main.js` menü öğesi `editor.run('PUBLISH')` olmalı).
