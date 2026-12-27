# Raster resimler: IMAGE, eksik resim listesi, IMAGECLIP, IMAGEADJUST (Ü2.4)

DXF ve DWG çizimlerindeki dosya başvurulu resimler (vaziyet planı, taranmış pafta, logo) ekranda ve çıktıda gösterilir, kayıtta korunur. Resim çizime gömülmez: çizim yalnız dosyanın **yolunu** taşır (AutoCAD gibi).

> **Doğrulama durumu:** <!-- geliştirici -->Bilgisayardaki örnek çizimlerde gerçek IMAGE nesnesi yok. IMAGE sınamaları, kamuya açık DXF başvurusuna göre elle kurulan sentetik çizimle yapıldı (`tests/raster-fixture.js`).<!-- /geliştirici --> DWG kayıt düzeni aynı yapıdaki gerçek WIPEOUT kayıtlarıyla (`samples/example_2000.dwg`) doğrulandı. **Yazılan DXF ve DWG dosyaları AutoCAD'de açılarak denenmedi.** Electron penceresinde görsel deneme de yapılmadı.

## Komutlar

| Komut | Takma adlar | İşlev |
|---|---|---|
| `IMAGEATTACH` | `IMAGE`, `RESIM`, `-IMAGEATTACH`, `RESIMBAGLA` | Resim dosyasını başvuru olarak ekler (PDF seçilirse [PDF altlığı](pdf-altlik.md)): dosya → yol türü (tam / göreli / yalnız ad) → sol alt köşe → genişlik |
| `IMAGECLIP` | `ICL`, `RESIMKIRP` | Kırpma: Aç, Kapat, Sil, Yeni sınır (dikdörtgen, çokgen, ters) |
| `IMAGEADJUST` | `IAD`, `RESIMAYAR` | Parlaklık, karşıtlık, soldurma (0–100) |
| `-IMAGE` | `IMAGELIST`, `RESIMLISTE` | Resim listesini (Dış referanslar paleti) açar |
| `IMAGEFRAME` | – | Sistem değişkeni: 0 çerçeve yok, 1 ekranda ve çıktıda, 2 yalnız ekranda |

- Çizime **sürükleyip bırakılan** resimde de aynı pencere açılır.
- 6 milyon pikselden büyük resim uzaktan küçültülmüş kopyasıyla çizilir; yakınlaşınca özgünü kullanılır.
- Ekleme penceresinde **Çizime göm** seçilirse resim `.vcad` içinde saklanır, DXF/DWG'ye resim olarak yazılmaz. Web sürümünde varsayılan budur; TIFF gömülemez. Eski gömülü altlık penceresi `ALTLIK` komutundadır.
- Taranmış planı iki noktadan ölçeklemek için `ALTLIKOLCEK`, çizgiye çevirmek için `RESIMCIZGI` ([pdf-altlik](pdf-altlik.md)).
- Özellikler paletinde resmin parlaklık, karşıtlık, soldurma ve kırpma durumu değiştirilebilir.
- Resim parçalanamaz (`EXPLODE`).

## Eksik resimler

Çizim açılınca resimler arka planda aranır; açılış beklemez. Bulunamayan varsa tek satırlık bildirim çıkar ve resmin yerinde çerçeve ile kayıtlı yol görünür. **Dış referanslar** paletinde (`XREF`) her resmin durumu, kayıtlı yolu ve bulunduğu yol listelenir, eksikler öndedir:

- **Gözat…** dosyayı gösterir; kayıtlı yol (önceki yol türü korunarak) değişir.
- **Yol…** yolu elle ya da yol türüyle değiştirir.
- **Yeniden yükle**, **Seç**, **Ayır** (bütün örnekler ve tanım silinir).
- **Eksik resimleri klasörde ara…** seçilen klasörü kalıcı arama klasörü yapar.

Yol değişikliği ve ayırma, aynı tanımı kullanan bütün resimlerde (model, paftalar, bloklar) tek adımda geri alınır.

Arama sırası: çizimin yanındaki göreli yol → çizimin klasöründe aynı ad → kayıtlı tam yol → dış referansın klasörü ve arama klasörleri. Dış referansın içindeki göreli yollu resim önce o referansın klasöründe aranır; aynı göreli yolu kullanan iki referans kendi resimlerini gösterir.

Web sürümünde dosya sistemi okunamaz; resimler **Gözat…** ile seçilir ve yalnız o oturumda gösterilir.

## Güvenlik ve gizlilik

Resim yolu çizim dosyasından gelir, yani güvenilmez:

- `http(s):`, `file:` gibi adresler, `\\?\`, `\\.\`, aygıt adları ve NTFS ek akışları hiç okunmaz.
- Ağ yolu (`\\sunucu\paylaşım`) kendiliğinden **açılmaz**: Windows böyle bir yolu açarken oturum bilgisini o sunucuya gönderir. İki istisna var: çizimin kendisi aynı paylaşımdan açılmıştır ya da kullanıcı o klasörden pencereyle dosya seçmiştir. Yerel klasördeki bağlantı (junction / symlink) ağa çıkıyorsa da okunmaz.
- Dosyanın içeriği de resim olmalıdır; uzantısı `.png` olan başka dosya arayüze verilmez.
- Sınırlar: dosya başına 64 MB, çizim başına 768 MB, 120 milyon piksel, 2000 farklı dosya.
- Asıl denetim ana süreçtedir (`electron/ipc/images.cjs`).

## Biçimler

PNG, JPEG, BMP, GIF, WebP ve TIFF. TIFF kendi çözücümüzle açılır (şerit düzeni; sıkıştırmasız, PackBits, LZW, Deflate, CCITT Grup 4). Karo düzenli, JPEG sıkıştırmalı, CMYK, Grup 3 ve BigTIFF dosyaları açılmaz. PDF için [pdf-altlik](pdf-altlik.md). ECW, MrSID ve JPEG 2000 desteklenmez; bu dosyalar "Okunamadı" ya da "Engellendi" olarak listelenir ama çizimdeki kayıtları korunur.

JPEG'in EXIF yönü uygulanmaz (AutoCAD gibi ham piksel düzeni kullanılır); PDF'te de ekrandaki gibi basılır. Dik çekilmiş fotoğraf yan görünürse resmi `ROTATE` ile çevirin.

## Kayıt

| Yol | Sonuç |
|---|---|
| DXF, kaynak yaması (`dxfpatch.md`) | Dokunulmayan çizimde bayt bayt aynı. Değişen IMAGE yazılır; IMAGEDEF, sözlük, reaktörler yerinde kalır, yalnız değişen grup düzenlenir. Ters kırpma (290) R2010+ dosyada korunur |
| DXF, tam yazım (2004) | IMAGE, IMAGEDEF, IMAGEDEF_REACTOR, ACAD_IMAGE_DICT, RASTERVARIABLES yazılır. Kullanılmayan tanımlar da korunur |
| DWG, R2000'e dönüştürme | İki yazıcı da (LibreDWG çatalı ve yerleşik yedek) IMAGE ve bağlı nesneleri yazar |
| DWG, yerinde kayıt | Değişmeyen resim bayt bayt kalır. Resim, resim yolu ya da çerçeve ayarı **değiştiyse yerinde kayıt yapılmaz**, nedeni gösterilir ve yedek yazıcı önerilir |
| `.vcad` | Bütün alanlar |

- Ters kırpma DXF 2004 ve DWG R2000'de yoktur: aynı görünümü veren tek çokgene çevrilir ve kayıp raporunda "dönüştürülen" sayılır.
- Tanımı (IMAGEDEF) çözülemeyen resim çerçeve olarak yazılır ve raporda görünür.
- Çizim sırası korunur.
- Başka çizimden yapıştırılan ya da dış referansla gelen resim aynı adı taşıyıp başka dosyayı gösteriyorsa bu çizimin tanımı değişmez; gelen resmin tanımı `ad_2` olarak yazılır.
- Ayrılan (`Ayır`) resmin tanımı ve yolu hiçbir kayıt yolunda dosyada kalmaz. Yalnız silinen resmin tanımı ise AutoCAD'deki gibi dosyada kalabilir.
- Masaüstünde çizim başka klasöre "Farklı kaydet" ile yazılınca göreli resim yolları yeni klasöre göre yenilenir. Bu değişiklik geri alma adımı değildir.

## Çıktı

PDF, yazdırma önizlemesi, SVG çıktısı ve sistem yazıcısı resmi kırpması, parlaklığı, karşıtlığı ve soldurmasıyla basar. Resimler çizim stili tablosundan etkilenmez: siyah-beyaz çıktıda da renkli kalır. Çok sayfalı yayında **Görüntüleri çizdir** kapatılabilir. SVG ve sistem yazıcısında sayfa başına 96 MB'ı aşan resimler atlanır ve bildirilir; bu durumda PDF kullanın.

Parlaklık ve karşıtlık doğrusal yaklaşımdır; AutoCAD'in kesin formülü yayımlanmadığı için tonlar biraz farklı olabilir.

## Mimari

| Dosya | Görev |
|---|---|
| `src/raster/image.js` | Model: `e._idef` tanımı, kırpma, piksel ↔ dünya, yeni resim |
| `src/raster/read.js` | DXF metninden ve LibreDWG belgesinden okuma (dönüştürücünün bozuk kırpma dizisi düzeltilir) |
| `src/raster/dxfimage.js`, `dxfpatch.js` | DXF yazımı; kaynak yaması kuralları |
| `src/raster/paths.js`, `electron/ipc/images.cjs` | Yol kuralları ve dosya okuma |
| `src/raster/store.js`, `state.js`, `tiff.js` | Eşzamansız yükleyici, durum, TIFF çözücü |
| `src/raster/prims.js` | Çizim ilkelleri (`t: 'img'`, `raster: true`, `clips`, `adj`) |
| `src/raster/svgimage.js` | Önizleme / SVG / yazıcı için gömülü görüntü ve güvenlik denetimi |
| `src/raster/edit.js` | Yol değiştirme, ayırma |
| `src/ext/images.js`, `src/ext/xref.js` | Komutlar ve palet |

Testler: `tests/raster-save.test.js`, `tests/raster-audit.test.js` (AUDIT benzeri tanıtıcı / başvuru denetimi), `tests/raster-display.test.js`, `tests/raster-tiff.test.js` (örnekler `tools/make-tiff-fixtures.py` ile Pillow / libtiff'ten üretildi).
