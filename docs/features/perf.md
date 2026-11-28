# Büyük dosya performansı (perf)

**Ne yapar:** Davranışı değiştirmeden büyük çizimlerde (≈300 bin nesne) açılış, yakın görünüm çizimi, çizim bilgisi (seçimi kaldırma) ve toplu silme/geri alma sürelerini kısaltır. Sonuçlar birebir aynıdır: ilkel koordinat/kutu parmak izi değişmedi; sentetik dosyanın x1/x4/x16/x64 tuval görüntülerinde ve pafta penceresi içinde **0 farklı piksel** (ızgara yolu ↔ düz `doc.order` döngüsü). `samples/example_2018.dwg` yalnız 65 nesne içerdiğinden ızgara yolu orada hiç devreye girmez (eşitlik kendiliğinden sağlanır). Bilinçli tek davranış düzeltmesi: **SİL geri alınınca nesneler çizim sırasındaki eski yerlerine döner** (önceden sona ekleniyor, tarama/dolgu gibi alttaki nesneler üstteki çizgileri örtebiliyordu).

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
