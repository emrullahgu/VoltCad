# Büyük dosya performansı (perf)

**Ne yapar:** Davranışı değiştirmeden büyük çizimlerde (≈300 bin nesne) açılış, yakın görünüm çizimi, çizim bilgisi (seçimi kaldırma) ve toplu silme/geri alma sürelerini kısaltır. Sonuçlar birebir aynıdır: ilkel koordinat/kutu parmak izi değişmedi; sentetik dosyanın x1/x4/x16/x64 tuval görüntülerinde ve pafta penceresi içinde **0 farklı piksel** (ızgara yolu ↔ düz `doc.order` döngüsü). `samples/example_2018.dwg` yalnız 65 nesne içerdiğinden ızgara yolu orada hiç devreye girmez (eşitlik kendiliğinden sağlanır). Bilinçli tek davranış düzeltmesi: **SİL geri alınınca nesneler çizim sırasındaki eski yerlerine döner** (önceden sona ekleniyor, tarama/dolgu gibi alttaki nesneler üstteki çizgileri örtebiliyordu).

<!-- geliştirici -->

**Araçlar (komut satırı):**
- `python3 tools/make_big_dxf.py /tmp/voltcad-big.dxf 300000` — ezdxf ile karma sentetik DXF (LINE, LWPOLYLINE, CIRCLE, ARC, TEXT, MTEXT, öznitelikli INSERT, HATCH, ELLIPSE, SPLINE, POINT, SOLID, DIMENSION; 24 katman, kesikli çizgi tipleri). Tohumlu, tekrarlanabilir; dosya depoya eklenmez. ezdxf `recover`: 0 hata.
- `PERF_CACHE=1 node --expose-gc tools/perf-bench.mjs /tmp/voltcad-big.dxf 3` — ayrıştırma, `doc.load`, bellek, ızgara sorgusu, extents, taşı/kopyala/sil/geri al (çizim sırasının aynen geri gelip gelmediği dahil) ve parmak izi. Profil: `--cpu-prof` ekleyin.
- `node tools/perf-browser.cjs /tmp/voltcad-big.dxf [--trace] [--profile] [--shot a.png]` — Playwright + Chromium: açılış, ilk çizim, x1…x64 tam çizim (raster dahil), kaydırma/yakınlaştırma kare süreleri, özellik paneli, JS yığını (CDP). `--trace` Chrome izleme dosyası yazar.
- `python3 tools/perf-pixdiff.py önce.png sonra.png [fark.png]` — piksel farkı.

**Yapılanlar (src/perf.js + çekirdekte küçük değişiklikler):**
- `extents()`: aynı aykırı-dışlama algoritması; sıralama yerine Floyd–Rivest seçimi (yüzdelikler) ve tipli diziler. NaN/±∞ görülürse özgün algoritmaya düşer.
- `doc.load`: geçici 1000 mm ızgaraya ekleme kaldırıldı; ızgara yüklemeden sonra tek seferde (reindex) kurulur.
- Çizim: görünüm çizimin küçük bir bölümünü kapsıyorsa adaylar uzamsal ızgaradan alınır, kimlik→konum dizini (Int32Array, her adayda `order[konum] === kimlik` doğrulanır) ile **çizim sırasında** sıralanır; aksi halde `doc.order` aynen dolaşılır. Izgara yolu koşulları (yalnız hız eşikleri, ölçümle seçildi; çizim sonucu eşiklerden bağımsızdır): ≥ 4096 öğe, görünümün kapladığı hücre sayısı × 4 ≤ dolu hücre sayısı, aday sayısı ≤ öğe sayısı / 3. Adaylar bir üst kümedir; çizim döngüsündeki kutu testi aynen uygulanır.
- `doc.load` sırasında (yükleme kancaları dahil) `doc.grid` boştur (`null`); `query()` gerekirse ızgarayı o anda kurar, silme yolları boş ızgarayı tolere eder.
- Toplu silme (`_applyChanges`): ≥64 ardışık silme tek geçişte; tek tek `indexOf+splice` ile bulunacak konumlar Fenwick ağacıyla aynen hesaplanır (O(m·N) → O(N + m log N)). Silinen her öğenin sıradaki konumu (`change.index`) artık her iki yönde (işlem/yinele ve geri al) kaydedilir.
- Toplu ekleme (`placeInserted`): ≥64 ardışık yeni öğe (ör. 20 bin nesnelik SİL'in geri alınması) önce sona eklenir, sonra tek tek `splice(konum, 0, kimlik)` ile oluşacak sıraya tek geçişte taşınır (sondan başa, Fenwick ağacında k. boş yuva; O((N+m) log(N+m))). Hepsi sona eklemeyse (kopya, yeni çizim) dizi hiç taşınmaz.
- `transformIds(kopya)`: zaten taze olan kopyalar için ikinci `structuredClone` atlandı. `tess` içinde nokta dönüşümü ara dizi ayırmadan; yazı genişliği ölçüm önbelleği (dize → genişlik, 50 bin girdi).

**Önce → sonra** (Chromium headless, yazılımsal raster, 1600×900; 315 099 öğe, 70,9 MB DXF):

| Ölçüm | Önce | Sonra |
|---|---|---|
| Açılış toplamı (ayrıştırma + doc.load + ilk çizim) | 24,3–26,5 sn | 21,4 sn |
| Ayrıştırma (libredwg işçisi + aktarım) | 18,3–20,3 sn | 18,1–18,3 sn (değişmedi) |
| doc.load (tarayıcı / Node en iyi) | 3,8–4,1 sn / 3,83 sn | 2,2–2,35 sn / 1,70 sn |
| extents() (Node) · seçimi kaldırma (özellik paneli) | 840 ms · 708 ms | 125 ms · 116 ms |
| Tam çizim x1 / x4 / x16 / x64 (raster dahil, medyan aralığı) | 513–617 / 197–218 / 98–100 / 81–88 ms | 556–573 / 135–143 / 19–33 / 3,3–3,5 ms |
| Yakınlaştırma sonrası duruşta tam çizim | 122–152 ms | 47–48 ms |
| 20 bin sil / 20 bin kopyanın geri alınması (Node) | 5 703 / 9 562 ms | 205 / 49 ms |
| JS yığını (açılış sonrası) | +443 MB | +443 MB (değişmedi) |

Bağımsız gözden geçirme ölçümü (Node, 126 107 öğelik sentetik DXF, `tools/perf-bench.mjs`): 20 bin sil 94–99 ms, geri al 130–134 ms — konuma göre geri yüklemeyle (sıra aynen geri gelir) süre, düzeltme öncesindeki sona ekleme süresiyle aynı kaldı; tek tek `splice` ile aynı işlem O(m·N) olurdu.

**Kabuller ve sınırlamalar:** Ayrıştırma süresinin tamamı libredwg'dedir (Node: `dwg_read_data` ≈ 7,7–8 sn, `convert` ≈ 10–11 sn, postMessage kopyası ≈ 2,5 sn) ve bu çalışmada değiştirilmedi. Tümünü göster (x1) çizimi raster ağırlıklıdır (Skia yol çizimi ≈ %75); görüntüyü değiştirmeden belirgin kazanç yoktur, kaydırma sırasında mevcut önbellek-görüntü yolu kullanılmaya devam eder. Tipli dizi (Float64Array) ilkel noktaları için denendi ve **kullanılmadı**: 488 bin dizide nesne başı ek yük nedeniyle bellek 189 MB → 410 MB çıkıyor (Float32Array 249 MB ve yakalama hassasiyetini bozar). Sayılar makineye göre değişir; yalnız aynı makinedeki önce/sonra karşılaştırması anlamlıdır. Not: libredwg `*Model_Space` blok kaydı model varlıklarını (aynı nesneler) da taşır; .vcad kaydında yinelenmeleri ayrı bir iyileştirme konusudur.

## Günlük işlemler (50 bin / 200 bin / 500 bin nesne)

**Ölçüm düzeneği:** `tools/perf/uygulama.mjs` gerçek uygulamayı (main.js + bütün ext modülleri, Skia tuvali) Node'da açar. Dosyalar depoya eklenmez:
`node tools/make_big_dxf.mjs x.dxf 200000` → `node --max-old-space-size=9000 tools/perf/ayristir.mjs x.dxf` → `node --expose-gc --max-old-space-size=9000 tools/perf/olc.mjs x.dxf.v8 [yalnız=…] [--profil] [--json=…]`. Tek konu, işlemci süresiyle: `ac.mjs` (açılış kancaları), `islem.mjs` (toplu düzenleme), `kayit.mjs` (DXF kaydı).

**Yapılanlar:**
- **Ekran yüzeyi** (`src/render/surface.js`, 5000 nesneden sonra): tam çizim ~40 ms'lik dilimlere bölünür (yarım çizim görünmez, o arada eski görüntü durur). Seçim çizgisi ayrı katmandadır; çizilen/silinen nesnenin yalnız bölgesi hemen yamalanır, kesin çizim ardından gelir. Tıklama, seçim, Esc, komut başlatma çizimi yeniden istemez (`softRequest`); görünümü değiştiren kod `request()` çağırmayı sürdürür. Bitmiş görüntü tek geçişli çizimle piksel piksel aynıdır (test).
- **Açılış ve kayıt:** "varlık değişti mi" izi dizgi kurmadan hesaplanır (`src/dxf/fingerprint.js`; DXF kaynak yaması ve DWG yerinde kayıt). Dosyaya yazılan kalıcı özet (`contentHash`) aynı değerleri verir.
- **DXF kaydı** (`src/dxf/keepstub.js`, 2000 nesneden sonra): DXF'ten açılan çizimde değişmeyen yalın nesnenin (çizgi, daire, yay, polyline, yazı, tarama, öznitelikli blok…) kaydı zaten kaynaktan aynen yazılır; artık baştan üretilip atılmaz, yalnız başlığı (tür, tanıtıcı, sahip) üretilir. Çıktı bayt bayt aynıdır (`tests/perf-dxfkayit.test.js`: örnek dosyalar + rastgele düzenleme). Beklenmeyen durumda çizim eski yolla baştan yazılır. Eklenti verisi taşıyan nesne, ölçü ve blok tanımı içeriği eski yoldadır.
- **.vcad:** 512 MB dizgi sınırını aşan proje bayt olarak yazılır ve parça parça okunur (`src/bigjson.js`). Önceden yaklaşık 500 bin nesnede kayıt ve otomatik kayıt "Invalid string length" hatasıyla düşüyordu. Otomatik kayıt / kurtarma metni aralıklı üretilir, çizimi dondurmaz.
- **Düzenleme:** varlık kopyası (`src/fastclone.js`), Özellikler paletindeki çizim boyutu (düzenleme durunca), ilişkili tarama denetimi (yalnız taramaya bağlı nesneler).

**Önce → sonra** (aynı makine, sn; olaydan ilk karenin bitişine kadar geçen süre. Makine başka işlerle paylaşıldığından ±%30 oynar):

| İşlem | 50 bin | 200 bin | 500 bin |
|---|---|---|---|
| Aç (ayrıştırma hariç) + ilk çizim | 4,7 → 3,4 | 16,7 → 9,9 | 21,0 → 16,0–18,7 |
| Tıkla-seç | 0,58 → 0,05 | 1,55 → 0,07 | 3,6 → 0,2 |
| Esc | 0,51 → 0,01 | 1,55 → 0,01 | 3,5 → 0,01 |
| Tümünü seç | 1,9 → 0,4 | 5,5 → 1,5 | 12,9 → 4,2 |
| Çizgi çiz (uzak görünüm) | 0,53 → 0,08 | 2,0 → 0,12 | 5,6 → 0,9 |
| LINE + 20 yakalama hareketi | 1,8 → 0,15 | 3,8 → 0,2 | 7,6 → 0,4 |
| Çizimin ~⅓'ünü taşı / geri al | 2,5 / 1,4 → 1,4 / 0,8 | 9,3 / 4,6 → 4,4 / 1,8 | 23,0 / 11,7 → 13,6–16,7 / 5,3–6,1 |
| Katman kapat | 0,6 → 0,08 | 2,3 → 0,09 | 4,8 → 0,2 |
| Kaydırma sonrası en uzun donma | 0,51 → 0,11 | 1,5 → 0,3 | 3,0 → 0,3 |
| Sekmeye dönüşte en uzun donma | 0,53 → 0,2 | 1,5 → 0,3 | ölçülemedi → 0,3 |
| Kaydet DXF 2004 | 6,3 → 4,1 | 32,7 → 16,9 | 34,1 → 29,7 |
| Kaydet .vcad | 1,2 → 1,1 | 5,9 → 3,8 | **hata** → 14,0 |
| Yığın (açılış sonrası) | 88 → 85 MB | 329 → 317 MB | 728 → 728 MB |

**DXF kaydının işlemci süresi** (aynı süreçte dönüşümlü ölçüm, `tools/perf/kayit.mjs`; makine doluyken duvar saatinden güvenilir): 50 bin nesne 3,1 → 2,2 sn, 200 bin nesne 12,3 → 9,8 sn (%20–28 az). Yukarıdaki tablo bu adımdan öncedir.

**Komutla toplu düzenleme** (200 bin nesne, 67 bin seçili; dolu makinede duvar saati, ilk kareye kadar): MOVE / COPY / ROTATE sürükleme önizlemesi 10 kare 0,07–0,17 sn; ikinci noktadan sonra 6–9 sn; SİL 4,3 sn, geri al 1,1–3,7 sn. İşlemci süresi (`tools/perf/islem.mjs`, 60 bin nesne): taşı 2,0–2,6, kopyala 2,5–2,7, sil 1,1–1,2, geri al 0,5–1,3 sn. Süre nesne kopyası, ilkel üretimi ve geri alma kaydına dağılmıştır; tek bir darboğaz kalmadı.

**Kalan sınırlar:** Elle kayıt (DXF, .vcad) ve `doc.load` ana iş parçacığındadır; büyük çizimde pencere bu süre boyunca yanıt vermez. Uzak görünümde tam çizimin toplam işi azalmadı (dilimlendiği için biraz uzayabilir): kesin görüntü 200 binde ~2 sn, 500 binde ~4 sn sonra gelir. 200 bin nesnelik DXF'in işçideki ayrıştırması ~14 sn'dir (libredwg) ve değişmedi. Bellek azalmadı. Pafta görünümünde bölge yaması yoktur. Süreler Node + yazılımsal raster içindir; Electron/GPU'da ve gerçek müşteri çizimlerinde ölçülmedi.

## Büyük proje

60 pano, 3000 devre, 12 bin sembol, 3000 etiketli güzergâh; çizim DXF'ten açılmış gibi (güzergâhın devresi etiketinden bulunur). Süreler Node'da, profil kaydı açıkken ölçüldü; tarayıcı yerleşimi ve boyama dahil değildir.

| İşlem | Önce | Sonra |
|---|---|---|
| BOYUTLANDIR sonucu CSV | 41,9 sn | 3,7–4,0 sn |
| KURALDENETIM (yalnız cetvel) | 5,3 sn | 1,4–1,7 sn |
| KURALDENETIM yinelenince (yük akışı, harmonik ağ, dengesiz akış açık) | 7,2–9,9 sn | 1,7–2,1 sn |
| ONKONTROL · TESISATDENETIM | 4,2 · 3,6 sn | 1,4–1,9 · 1,1 sn |
| PANO penceresi art arda iki kez açılır · tuş başına | 3,3 · 0,16 sn | 0,7 · 0,06 sn |
| Çizim temizliği (100 bin çizgi) | 3,6–6,3 sn | 2,1 sn |
| Etüt sekmeleri açıkken yığın · çizim kapanınca | 691 · 597 MB | 372 · 103 MB |

- **Sayı yazımı:** seçenekli `toLocaleString` her çağrıda yeni biçimleyici kurar. Satır ya da aday başına sayı yazan kod `localeNum()` (`src/i18n.js`) kullanır; yazı aynıdır.
- **Güzergâhın devresi:** kutusu en yakın etiketten uzak olan etikette parçalara bakılmaz. Çok pano birden güncellenirken çizim bir kez okunur (`drawingSnap`).
- **Etüt önbelleği:** yük akışının birkaç modu ve harmonik ağın taramalı / taramasız sonucu birbirini silmez; başka çizim yüklenince önbellek ve gizli sekmenin tablosu bırakılır (`src/ui/studytab.js`). Anahtar çizim nesnesini, metin dillerini, katalog sürümünü ve (harmonik ağda) `HARMONIK` girdisini de içerir: bunlardan biri değişince sonuç yeniden hesaplanır.
- **Uzun tablolar:** yük akışı ve dengesiz akış tabloları 200'er satır kurulur; kalanı kaydırınca ya da son satırdaki düğmeyle eklenir.
- **Canlı kural denetimi:** son denetim 0,3 sn'den uzun sürdüyse yeniden denetim, süresinin 4 katı (en çok 15 sn) düzenleme yapılmayınca başlar. O ana dek eski bulgular `MESAJLAR` paletinde işaretlidir.

Süre değil işlem sayısı sınanır: `tests/hiz-islem.test.js`, `tests/hiz-etut.test.js`. **Kalan:** harmonik ağın frekans taraması bu projede ilk açılışta ve her değişiklikten sonra ~2 sn, dengesiz akış ~1,5 sn sürer; ikisi de ana iş parçacığındadır.
