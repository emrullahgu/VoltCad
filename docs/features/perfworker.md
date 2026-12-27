# İşçide geometri (GEOMWORKER) — büyük dosya açılışında tesselasyonun ayrıştırma işçisine taşınması

Kod: `src/perfworker.js` (saf mantık: paketleyici, akış, birleştirici, çözücü) · `src/ext/perfworker.js` (GEOMWORKER sistem değişkeni, PERFWORKER bilgi komutu) · çekirdekte küçük kancalar: `src/parser.worker.js`, `src/main.js` (`openBuffer`), `src/document.js` (`_build`, `reindex`, `load`), `src/geometry.js` (yazı ölçüm kaydı) · testler `tests/perfworker.test.js` · ölçüm `tools/perf-geomworker.mjs`, `tools/make_big_dxf.mjs`.

## Ne yapar
DWG/DXF açılırken ayrıştırma işçisi (libredwg) çizimi ana iş parçacığına gönderir. Ana iş parçacığı bu büyük iletiyi çözerken (structured clone) işçi boşta kalıyordu; ardından `doc.load` 300 bin nesnenin **tesselasyonunu** (çizgi/yay/daire/yazı/tarama ilkelleri), **sınır kutularını** ve **çizim sınırlarını** (aykırı dışlamalı `robustExtents`) tek başına hesaplıyordu.

<!-- geliştirici -->Artık işçi, çizimi gönderdikten hemen sonra aynı `geometry.js` kodunu aynı girdiyle çalıştırıp ilkelleri **parça parça** üretir ve tipli dizilerle (Transferable, kopyasız) gönderir.<!-- /geliştirici --> Varsayılan (GEOMWORKER=2) ana iş parçacığı tüm modelin gelmesini bekler; GEOMWORKER=1'de hazır olduğu anda (çizim iletisi çözüldü) işçiye "dur" der, işçi o ana kadar hazırladığını son parçayla kapatır. `doc.load` hazır gelen nesnelerin ilkellerini yalnızca **çözer** (tesselasyon yapmaz), kalanları her zamanki gibi kendisi hesaplar. Sonuç ana iş parçacığı yoluyla **birebir aynıdır** (aşağıya bakın).

## Komutlar ve sistem değişkeni
| Komut / değişken | Takma ad | İş |
|---|---|---|
| `GEOMWORKER` (sistem değişkeni; `SETVAR`, LISP `getvar/setvar` ile de) | `GEOISCI` | **0**: kapalı — eski yol, her şey ana iş parçacığında (yedek yol / özellik bayrağı). **1**: uyarlamalı — ana taraf hazır olduğu anda işçinin o ana kadar hazırladığı nesneleri alır, kalanları kendisi hesaplar; bekleme en çok bir parça süresi (≈40 ms). **2** (varsayılan): ana taraf işçinin tüm modeli bitirmesini bekler; sınırlar da işçiden gelir. Tarayıcıda ana iş parçacığının tesselasyonu işçininkinden ≈2 kat yavaş ölçüldüğü için en kısa açılışı bu verir (aşağıdaki tablo). İki parça arasında 10 sn'den uzun sessizlik olursa yedek yola geçilir. Değer tarayıcıda (`localStorage`) saklanır, çizime/DXF'e yazılmaz. |
| `PERFWORKER` | `ISCIBILGI` | Son açılışın özeti: hazır alınan / üretilen nesne, işçinin ilerlediği kayıt, yazı ölçümü doğrulaması, işçi/kopya/bekleme/bağlama süreleri, parça sayısı, sınırların nereden geldiği, aktarılan bayt. |

Bu bir AutoCAD komutu değildir (AutoCAD'de karşılığı yok); adlandırma AutoCAD sistem değişkeni kuralına (büyük harf, tek sözcük) uyar.

<!-- geliştirici -->

## Yöntem
**Parçalı akış (işçi, `GeomPacker` + `streamGeometry`)**
1. Model alanı maskesi `doc.load` döngüsünün aynısıdır (`modelEntityMask`): pafta sahipli / `isInPaperSpace` nesneler ve VIEWPORT atlanır. Bağlam da aynıdır: blok adı → blok `Map`'i (sonraki aynı ad öncekini ezer), `parseStyles(db.styles)`, birim matris.
2. Her nesne için `tess` + `primsBBox`; kayıt bir `Float64Array` akışına yazılır: ilkel sayısı, kutu işareti (+4 değer), her ilkel için **biçim numarası** ve değerler. Biçim = ilkel nesnesinin `Object.keys` sırası + her değerin türü (`n` sayı, `s` dize tablosu, `t/f/z/u` sabitler, `a` sayı dizisi, `r` sayı dizilerinin dizisi, `x` diğer → structured clone "extras"). Biçim / dize / extras / ölçülen dize tabloları parçalar arasında ortaktır; her parça yalnız **yeni** girdileri taşır.
3. Parça: en çok 65 536 nesne ya da 40 ms (süre her nesneden sonra denetlenir). Her parçadan sonra işçi olay döngüsüne döner (`MessageChannel`; `setTimeout` iç içe çağrıda ≥4 ms'ye kısıldığı için) ve ana tarafın `geomStop` iletisini alabilir. Durunca boş bir **son parça** gönderilir. Yeni dosya ayrıştırması başlarken süren akış durdurulur (GEOMWORKER=2 dahil).
4. Tüm model paketlendiyse son parçada `robustExtents(kutular)` (perf.js'in aynı algoritması) gönderilir.

**Birleştirme ve çözme (ana iş parçacığı, `GeomAssembler` + `attachPrebuilt`)**
- Parçalar sırayla birleştirilir; sıra numarası, süreklilik (`from = önceki to`), konum tablosu boyu/tekdüzeliği, tür ve sürüm denetlenir. Herhangi bir sorun → işçi geometrisi hiç kullanılmaz (yedek yol).
- **Yazı ölçümü doğrulaması**: yazı genişliği `measureText` ile ölçülür (işçide `OffscreenCanvas`, ana tarafta Canvas; ikisi yoksa ortak tahmin). İşçinin ölçtüğü her dize ana tarafta da ölçülür; tek bir dizenin genişliği bile farklıysa (yazı tipi işçide yüklenmemiş vb.) ölçüme bağlı **tüm** nesneler ana tarafta yeniden hesaplanır.
- `CadDocument._build` her nesne için `takePrebuilt(e)` ile hazır `{prims, bbox}` alır (tek kullanımlık; yalnız `doc.load` süresince). Nesne değişmezleri `geometry.js`'teki anahtar sırasıyla kurulur (çok biçimli V8 gizli sınıfları ve `JSON`/`structuredClone` çıktıları aynı kalsın diye).
- `reindex`, işçinin sınırlarını yalnız şu koşullarda kullanır: tüm model işçide paketlendi, işçinin ürettiği her nesne alındı, yükleme boyunca hiçbir `_build` ana tarafta tesselasyon yapmadı (yükleme kancalarının eklediği / yeniden kurduğu nesneler dahil) ve kutulu öğe sayısı aynı. Aksi halde `extents(false)` her zamanki gibi hesaplanır.
- Çözme hatası (bozuk akış) → kalan tüm nesneler ana tarafta; işçi gelmezse (GEOMWORKER=1'de "dur"dan sonra 5 sn; 2'de iki parça arası 10 sn sessizlik) ya da çökerse → yedek yol; süre dolunca işçiye zorlamalı "dur" gönderilir, akış arka planda sürmez.

**Birebir aynılık**: işçi aynı JS kodunu aynı girdiyle çalıştırır (IEEE-754 işlemleri deterministik); sayılar `Float64Array`'de bit düzeyinde (−0 dahil) korunur; anahtar sırası ve değer türleri biçim tablosuyla aynen geri kurulur. Sınamalar her örnek dosyada ve sentetik karma çizimde ilkelleri (`isDeepStrictEqual` + anahtar sırası + `Object.is`), kutuları, çizim sırasını, uzamsal ızgara hücrelerini ve içeriklerini, `extents()`/`extents(false)`'u ve pafta belgelerini karşılaştırır. Ölçüm aracı üç modda da aynı parmak izini (ilkel koordinatları, kutular, sınırlar, ızgara) doğrular. Çizim (renderer) yalnız `it.prims`/`it.bbox`/ızgarayı okuduğundan bunların aynı olması **0 piksel fark** demektir.

**Kaynak/desen**: dxf-viewer (`DxfWorker.js`, `DynamicBuffer.js`, MPL-2.0) — sahneyi işçide hazırlayıp tipli dizileri Transferable aktarma **fikri**. Kod kopyalanmadı; biçim tablosu/akış/doğrulama VoltCAD'e özgüdür.

<!-- /geliştirici -->

<!-- geliştirici -->

## Ölçümler
**Node, gerçek iş parçacığı** (`tools/perf-geomworker.mjs`, `worker_threads`; 300 000 nesnelik sentetik DXF, `tools/make_big_dxf.mjs`; 5 tekrar medyanı; 16 mantıksal çekirdekli Windows makinesi, başka işler çalışırken). "Gönderim → doc.load bitti": işçinin çizimi göndermeye başladığı andan belge hazır olana kadar.

| GEOMWORKER | gönderim→doc.load bitti | ileti çözümü | bekleme | ana taraf `doc.load` | işçide hazır alınan |
|---|---|---|---|---|---|
| 0 (eski yol) | 3 285 ms | 1 919 ms | – | 1 361 ms | 0 |
| 1 | **2 860 ms (−425 ms, −%13)** | 1 906 ms | 21 ms | **849 ms (−%38)** | 293 376 / 300 000 |
| 2 | 2 883 ms | 1 754 ms | 81 ms | 832 ms | 300 000 |

Üç modda parmak izi aynı. Ayrıntı (tek iş parçacığı, `doc.load` içi): tüm model hazırken `doc.load` 1,43–1,77 sn → 0,74–1,0 sn; işçide paketleme 1,0–1,5 sn (ana tarafın ileti çözümüyle örtüşür); aktarım 173 MB tipli dizi (kopyasız).

**Tarayıcı** (Chromium tabanlı gömülü tarayıcı, `npx vite build` + `vite preview`, aynı 300 bin nesnelik 81 MB DXF; sayfa her ölçümde yeniden yüklendi; `openBuffer` süresi = ayrıştırma + aktarım + `doc.load`, ilk çizim hariç). Makinede başka işler çalıştığından gürültü yüksektir; paralel test koşusuyla çakışan ölçümler (28,7 / 24,7 sn) tabloya alınmadı.

| GEOMWORKER | açılış (`openBuffer`) | `doc.load` | işçi | bekleme | işçide hazır alınan |
|---|---|---|---|---|---|
| 0 (eski yol) | 21,9 / 21,9 sn | 4,57 / 4,74 sn | – | – | 0 |
| 1 | 21,1 / 21,2 sn | 3,31 / 3,58 sn | 1,12–1,13 sn, 23 parça | 80–86 ms | 130–133 bin (%44) |
| **2 (varsayılan)** | **20,1 / 20,6 sn (−1,3…−1,8 sn)** | **2,19 / 2,33 sn (−%52)** | 2,30–2,35 sn, 48 parça | 1,26–1,31 sn | 300 000, sınırlar işçiden |

Tarayıcıda işçi 300 bin nesnenin tamamını ≈2,3 sn'de hazırlarken ana iş parçacığının kendi `doc.load`'u ≈4,6 sn sürüyor (büyük çizim nesne ağacının çöp toplayıcı baskısı ve ana taraf `measureText` maliyeti); bu yüzden beklemek (2) almaktan (1) kârlıdır. Node'da iki iş parçacığı aynı hızda olduğundan 1 ile 2 eşittir. İşçinin yazı ölçümü (OffscreenCanvas) ana taraftaki Canvas ölçümüyle 33 872 dizenin tamamında aynı çıktı (doğrulama geçti). Toplam açılış süresi libredwg ayrıştırmasının gürültüsünü de taşır (varsayılan modda ek bir ölçüm: `doc.load` 2,21 sn, ayrıştırma bu kez 1,5 sn uzun sürdüğünden toplam 21,9 sn); karşılaştırma için `doc.load` satırı daha kararlıdır.

**Piksel eşitliği (tarayıcı)**: aynı dosya GEOMWORKER=2 ve 0 ile açılıp tümünü göster ×1, ×4, ×16 yakınlıkta tuval PNG'si alındı; SHA-256 özetleri üç yakınlıkta da **aynı** (`7c72aa50…`, `011cedaf…`, `02366d8f…`) → **0 farklı piksel**. Aynı sayfada iki kez çizim de aynı özeti verdi (çizim deterministik).

**Hedefle karşılaştırma (21,4 sn → < 14 sn)**: bu birimle **ulaşılamaz**. Açılışın ≈18 sn'si libredwg WASM ayrıştırmasındadır (`dwg_read_data` ≈8 sn + `convert` ≈10 sn; bkz. `perf.md`) ve işçi zaten bunun için meşguldür; taşınabilir kısımda (`doc.load`) kazanç Node'da ≈0,4 sn, tarayıcıda ≈1,3–1,8 sn'dir (≈%6–8). Hedef için libredwg `convert` JSON ağacı yerine doğrudan tipli dizi üretimi gerekir (araştırma belgesi §5 "DWG açılışının hızlanması").

<!-- /geliştirici -->

<!-- geliştirici -->

## Denenen ve kullanılmayanlar
- **Uzamsal ızgaranın işçide kurulması** (hücre → nesne listeleri CSR biçiminde, ana tarafta `Map<hücre, Set<kimlik>>`'e çevirme): ızgara Set'leri aktarılamaz; CSR'den yeniden kurmak ölçümde `grid.add` döngüsünden hızlı çıkmadı (300 bin öğe, 9 798 hücre: 167–248 ms ↔ 170–265 ms). Izgaranın pahalı kısmı olan **sınırlar** (`robustExtents`) işçiden alınıyor; ızgara ana tarafta aynen kurulur.
- **Süre bütçeli tek paket** (işçi, serileştirme süresinin 1,2 katı kadar çalışıp tek paket gönderir): tarayıcıda işçi modelin yalnız %38'ini (113 664 nesne) hazırlayabiliyordu; yerine parçalı akış kondu.
- **Ana taraf ile işçinin modeli iki uçtan bölüşmesi**: tahmini ek kazanç ≈0,2 sn, karmaşıklık ve risk yüksek; yapılmadı.

<!-- /geliştirici -->

## Sınırlar ve kabuller
- Yalnız DWG/DXF açılışı (`openBuffer`) kapsanır (işçiden geometriyi yalnız o ister; XATTACH dış başvuru ayrıştırması istemez); `.vcad` açılışı, pafta belgeleri (`paperDoc`), düzenleme sonrası yeniden kurma ve `rebuildAll` eskisi gibi ana iş parçacığında.
- Bellek: aktarılan tipli diziler (300 bin nesnede ≈173 MB) `doc.load` bitene kadar tutulur, sonra bırakılır; işçinin kendi çizim kopyası iş bitince çöp toplanır.
- <!-- geliştirici -->Eklentilerin ana tarafta `tess`'i etkileyen kancaları olursa işçi onları görmez; bugün `geometry.js` eklenti kaydı okumaz.<!-- /geliştirici --> İleride eklenirse GEOMWORKER=0 ile kapatılabilir ya da işçi yolu bu nesneleri atlamalıdır.
- Yazı genişliği farkı (işçide yazı tipi yok) yalnız hız kaybıdır, yanlış çizim değil.
- Sayılar makineye ve yüke göre değişir; yalnız aynı makinedeki karşılaştırma anlamlıdır.

<!-- geliştirici -->

## Ölçüm araçları
- `node tools/make_big_dxf.mjs <çıktı.dxf> 300000 [tohum]` — Python gerektirmeyen karma sentetik DXF üreteci (`make_big_dxf.py` ile aynı karışım; VoltCAD'in DXF 2004 yazıcısıyla).
- `PERF_CACHE=1 node --expose-gc tools/perf-bench.mjs <dosya.dxf>` — ayrıştırma önbelleği (`.v8`) ve tek iş parçacıklı `doc.load` ölçümü (Windows yol düzeltmesi: `fileURLToPath`).
- `node --max-old-space-size=8000 --expose-gc tools/perf-geomworker.mjs <dosya.dxf.v8> [tekrar]` — gerçek iş parçacığıyla GEOMWORKER 0/1/2 karşılaştırması ve parmak izi eşitliği (fark varsa çıkış kodu 2).

<!-- /geliştirici -->
