# Ortak BVH ve ışın sorgu işçisi (Dalga 3, bvhcommon)

<!-- geliştirici -->

Dalga 3 planı §2.1 "bvhcommon"; diğer araçlar araştırması §8.2 "Ortak BVH worker"; DIALux/Relux araştırması §8 (BVH dersi);
genel yol haritası §4 Dalga 3 (FLATSHOT / kesit). Bu birim, ışın ve yakınlık sorgularını tek bir altyapıda toplar. Radyozite,
çakışma denetimi, FV yakın gölge, kesit / FLATSHOT ve IFC kat kesiti aynı altyapıyı kullanır.

| Dosya | Görev |
|---|---|
| `src/geom/bvh.js` | Saf BVH: kurulum, ışın (tekli / toplu), doğru parçası engeli, en yakın nokta, düzlem–ağ kesişimi, aktarım |
| `src/geom/bvhservice.js` | İşçi protokolü (`createBvhHandler`) ve istemci (`createBvhClient`, işçi yoksa satır içi) |
| `src/geom/bvhworker.js` | Modül işçisi giriş noktası (sahne → BVH önbelleği) |
| `src/light/radiosity.js` | `bvh: 'own' \| 'shared'` seçeneği (varsayılan `own`, sonuç aynı) |
| `src/ext/bvhcommon.js` | `RADBVH` sistem değişkeni, `BVHTEST` komutu, varsayılan hizmet kaydı |
| `src/ext-api.js` (`d3a/bvhcommon`) | `registerBvhService(factory)`, `bvhService()` |
| `tests/bvh.test.js` | Kabul testleri |

<!-- /geliştirici -->

## 1. Komutlar ve ayarlar

| Komut / değişken | Takma ad | İşlev |
|---|---|---|
| `BVHTEST` | `BVHSINA` | Kurgusal örnek sahnede (20 000 rastgele üçgen, 2000 ışın) işçi üzerinden kurulum ve ışın süresini ölçer. İlk 200 ışını kaba kuvvetle karşılaştırır ve farkı bildirir. Tanı amaçlıdır. |
| `RADBVH` (tamsayı, kayıt defteri) | — | `0` (varsayılan): radyozite kendi BVH'sini kullanır. `1`: radyozite ortak BVH'yi kullanır. Sonuç aynıdır. |

<!-- geliştirici -->

Çizime ya da DXF'e veri yazılmaz. `RADBVH` kayıt defteri kapsamındadır, bu yüzden .vcad dosyasında saklanmaz. Radyozite
çözümünün `opts.bvh` alanı .vcad'de çözümle birlikte saklanır (src/ext/radiosity.js kalıcılığı) ve final gather aynı BVH
türüyle yeniden kurulur.

## 2. Veri modeli

BVH düz tipli dizilerden oluşan bir nesnedir. Bu sayede `postMessage` ile kopyasız aktarılabilir.

```
{ kind: 'vcbvh', v: 1, m, nodes, depth, pad,
  tris:   Float64Array(9·m)   üçgen çorbası (köşe xyz × 3)
  ids:    Int32Array(m)|null  üçgen başına sahip no (ör. yama no); yoksa üçgen no'su döner
  order:  Int32Array(m)       yaprak sırası
  bounds: Float64Array(6·K)   düğüm kutusu [minx, miny, minz, maxx, maxy, maxz], her yöne pad kadar şişirilmiş
  left, right, start, count: Int32Array(K)   iç düğümde çocuklar; yaprakta left = −1, order[start … start+count) }
```

- Giriş üç biçimde olabilir: üçgen çorbası (`Float64Array`, `Float32Array` ya da dizi), ya da köşe konumları ile
  `{index}`. `toTriangleSoup` indeksli girişi çorbaya çevirir.
- `pad = 1e-9 · max(1, |koordinat|maks)`. Kutu testi tutucudur. Üçgen testindeki barisentrik toleransın (1e-12) kutu
  dışına taşırdığı isabetler bu payla kaçırılmaz.
- `bvhTransferables(B)` aktarılacak tamponları verir. `reviveBVH(o)` klonlanmış nesneyi doğrular.

## 3. Algoritmalar

### 3.1 Kurulum: kutulanmış SAH

Her düğümde, ağırlık merkezi kutusunun en uzun ekseni 16 kutuya bölünür. Her ayrım düzlemi için maliyet hesaplanır:

  C(b) = N_sol(b) · A(kutu_sol) + N_sağ(b) · A(kutu_sağ)    (A: kutu yüzey alanı)

En küçük maliyetli düzlem seçilir. Bu, yüzey alanı sezgiselidir (MacDonald ve Booth 1990; kutulanmış biçimi Wald 2007).
Üçgen sayısı `leafSize`'ı (varsayılan 4) aşmayan düğüm yaprak olur. Tüm ağırlık merkezleri çakışıyorsa ortadan bölünür.
Bölüntü yerinde yapılır (sıralama yok). Bu yüzden kurulum O(m log m) olur ve 10⁵ üçgende yaklaşık 0,1 s sürer
(Node 22, tek iş parçacığı; ölçüm testte yazdırılmaz, yalnız `BVHTEST` gösterir).

### 3.2 Işın sorgusu

- Işın–kutu testi slab yöntemiyle yapılır, ters yön önceden hesaplanır. Önce yakın çocuk ziyaret edilir (giriş t'sine göre).
  Yığın `Int32Array` olarak yeniden kullanılır.
- Işın–üçgen testi Möller–Trumbore (1997) ile çift yüzlü yapılır. Toleranslar `src/light/radiosity.js` ile aynıdır:
  |det| < 1e-18 reddedilir, u, v ∈ [−1e-12, 1 + 1e-12] kabul edilir.
- Eşit t'li iki isabette küçük üçgen no'su kazanır. Bu belirlenimci kural sayesinde sonuç, gezinme sırasından bağımsız olarak
  kaba kuvvetle bire bir aynıdır. Kutu testi de bu yüzden `t ≤ t_en iyi` ile yapılır.
- `side: 'front' | 'back'`: ön yüzün köşe sırası sağ el kuralına göredir (det > 0).
- `anyHit`: ilk isabette döner (gölge / görünürlük).
- `segmentBlocked(B, a, b)`: a → b parçası, uçlar hariç (t ∈ (1e-7, 1 − 1e-7)), herhangi bir üçgene çarpıyor mu.
- `raycastBatch(B, rays)`: `rays = Float64Array(6k)`, sonuç `{t: Float64Array, tri, id: Int32Array}`. İsabet yoksa
  t = ∞ ve tri = id = −1.

### 3.3 En yakın nokta

Noktaya üçgen üzerindeki en yakın nokta, barisentrik Voronoi bölgeleriyle bulunur (köşe A/B/C, kenar AB/AC/BC, iç). Yaklaşım
Ericson (2005) §5.1.5'e dayanır, kod yeniden türetilmiştir. BVH'de dal ve sınır yöntemi kullanılır: kutuya uzaklığın karesi
bulunan en iyi değeri aşan düğüm budanır, yakın çocuk önce gezilir. `maxDist` ile arama sınırlanabilir (sınır dahil: uzaklığı tam `maxDist` olan nokta bulunur).

### 3.4 Düzlem–ağ kesişimi (kesit, FLATSHOT, IFC kat kesiti)

Düzlem n·x = c olarak tanımlanır. Normal birime çevrilir, `{normal, point}` ya da `{normal, constant}` verilir. Her köşe için
işaretli uzaklık s = n·x − c hesaplanır.

1. **Simgesel pertürbasyon.** |s| ≤ ε olan köşeler düzlemde sayılır ve pozitif yana yazılır. Kesişim, ağın {s < 0}
   bölgesinin sınırıdır. Bu yüzden kapalı (2-manifold) ağda sonuç **her zaman kapalı halkalardır**. Bir köşeden geçen
   düzlem, köşe halkası ve kenar üstü kesitler ayrıca ele alınmaz. Varsayılan ε = 10⁻³ · pad'dir.
2. **Bir yanda kalan durumlar.** Düzlemde yatan yüzler ve yalnız değen dokunmalar çizgi üretmez. Örneğin döşemeye oturan
   kutunun alt yüzü z = 0'da kesilirse sonuç boştur. Üst yüzü z = H'de kesilirse kutunun üst çevresi çıkar.
3. **Kanonik noktalar.** Köşeler önce kaynaklanır (`weldVertices`: varsayılan tam bit eşitliği, `weldTol` ile uzamsal
   karma). Kesişim noktası kenar kimliğiyle adlandırılır (`e<küçük no>_<büyük no>`, düzlemdeki köşe için `v<no>`) ve küçük
   no'lu köşeden büyüğe doğru interpolasyonla hesaplanır. Böylece komşu üçgenler bit düzeyinde aynı noktayı üretir.
4. **Zincirleme.** Parçalar uç kimliklerinden komşuluk çizgesine eklenir, yinelenen parçalar ayıklanır. Önce tek dereceli
   uçlardan açık çizgiler, sonra halkalar yürünür.
5. **Aday seçimi.** Aday üçgenler, kutusu düzlemi kesen BVH yapraklarıdır. Kutunun işaretli uzaklık aralığı köşe izdüşümleriyle
   bulunur.

Sonuç `{segments: Float64Array(6s), polylines: [{points, closed, ids}], closed, open, basis, toPlane2D}` biçimindedir.
`planeBasis(n)` sağ el tabanı verir (u × v = n). Yatay düzlemde u = x ve v = y'dir. `toPlane2D` 2B'ye çevirir, `ringArea2D`
işaretli alanı verir. Açık ağ ya da kaynaklanmamış köşeler açık çizgi bırakabilir. Bu durumda `open > 0` olur ve çağıran
taraf uyarı vermelidir.

## 4. İşçi ve aktarım

`createBvhClient()` tarayıcıda ya da Electron'da `new Worker(new URL('./bvhworker.js', import.meta.url), {type: 'module'})`
açar. Vite bu kalıbı paketler. İşçi yoksa (Node testleri) aynı işleyici bir sonraki görevde satır içi çalışır. Satır içi kipte ileti işçideki gibi yapısal kopyayla verilir: önbellekteki BVH çağıranın tamponlarını paylaşmaz.

| İstek | Girdi (transfer) | Yanıt (transfer) |
|---|---|---|
| `build(key, positions, {index, ids, leafSize, transfer=true, returnBVH})` | positions / index / ids tamponları | `{key, stats, bvh?}` (bvh tamponları) |
| `load(key, bvh)` | BVH tamponları | `{key, stats}` |
| `raycast(key, rays, opts)` | rays | `{t, tri, id}` |
| `closest(key, points, {maxDist})` | points | `{point, dist, tri, id}` |
| `plane(key, plane, {eps, weldTol})` | — | `{segments, polylines[{points: Float64Array, closed, ids}], closed, open, basis}` |
| `stats`, `drop`, `keys`, `terminate` | — | — |

Büyük diziler transfer listesiyle taşınır, yani kopyasızdır. Gönderilen tamponun çağıran taraftaki `byteLength` değeri
0 olur. Bunu `tests/bvh.test.js` hem istek hem yanıt yönünde doğrular. Gönderdiğiniz diziyi sonra kullanacaksanız
`transfer: false` verin. İşçi çökerse bekleyen istekler "BVH işçisi durdu" hatasıyla reddedilir ve istemci satır içi kipe
geçer. İşçi önbelleği kaybolduğu için BVH'ler yeniden kurulmalıdır.

Diğer birimler hizmete `bvhService()` ile ulaşır (src/ext-api.js `d3a/bvhcommon` bloğu). Varsayılan tek örnek istemciyi
src/ext/bvhcommon.js kaydeder. Saf hesaplarda (testler, kendi işçisinde çalışan modüller) doğrudan `src/geom/bvh.js`
kullanılır.

## 5. Radyozite ile ilişki

`src/light/radiosity.js` kendi BVH'sini (ortanca bölme) korur ve varsayılan olarak onu kullanır. `bvh: 'shared'` seçeneği
(ya da `RADBVH = 1`) verilirse `makeBVH` üç yerde ortak BVH'yi kurar: engel üçgenleri (görünürlük), yama BVH'si (final
gather) ve kesin final gather. `bvhRaycast` / `segmentBlocked` iki BVH türünü de kabul eder. İki yol aynı Möller–Trumbore
testini kullanır, bu yüzden en yakın isabet ve t aynıdır. Fark yalnız tam eşit t'li isabetlerde seçilen üçgende doğabilir.
Bu, iki ayrı yamanın aynı noktadan çarpılmasıdır ve ölçüsü sıfır bir durumdur. Testler (kutu, içbükey L, engelli oda; çözüm,
biçim çarpanı satırları, MC ve kesin final gather) farkın ≤ 1e-9 göreli olduğunu doğrular. Gözlenen fark sıfırdır.

## 6. Doğrulama (`tests/bvh.test.js`)

- **10⁵ üçgen (kapalı küre + rastgele bulut), 10⁴ ışın.** İsabet eden üçgen ve t kaba kuvvetle bire bir aynıdır. Kaba
  kuvvet, paylaşımlı bellekte worker_threads ile paralel çalışır. Aynı aritmetik ve aynı eşitlik kuralı kullanılır.
- **Işın seçenekleri.** tmax, anyHit, ön / arka yüz, doğru parçası engeli, kimlikler ve indeksli giriş denetlenir.
- **En yakın nokta.** 400 noktada kaba kuvvetle aynı uzaklık bulunur. Köşe, kenar ve iç bölgeler ile `maxDist` denetlenir.
- **Düzlem kesişimi.**
  - Kutu: tek kapalı halka, alan tam. Üst yüzle çakışan düzlem üst çevreyi verir, alt yüze değen düzlem boş döner.
  - Küre: köşe halkasından geçen düzlem dahil tek kapalı halka.
  - Torus: yatay kesitte ve eksenden geçen dikey kesitte 2 halka.
  - İki ayrık kutu: 2 halka.
  - Açık şerit: açık çizgi verir.
  - Toleranslı kaynak: kaydırılmış köşelerde halkayı kapatır.
- **Aktarım ve işçi.** structuredClone transfer ile kopyasız taşıma ve sahte işçi protokolü (build, raycast, closest, plane,
  load, returnBVH, drop, stats) denetlenir. Satır içi kip, işçi çökmesi ve kapatma da sınanır.
- **Radyozite.** `radiosity.test.js`'teki BVH sınaması ortak BVH ile de geçer. Üç odada çözüm ve gather sonuçları ≤ 1e-9
  göreli aynıdır.

## 7. Varsayımlar, sınırlar ve sonraki adımlar

- **three-mesh-bvh.** Plan, three-mesh-bvh (MIT) sarmalayıcısı öngörür. Bu birim paralel birleştirme kuralı gereği
  `package.json`'a bağımlılık ekleyemediği için aynı kavramlar bağımsız olarak yazıldı. three-mesh-bvh kaynağı
  kopyalanmadı. NOTICE / LICENSE değişikliği gerekmez. Kütüphane eklendiğinde `registerBackend('three-mesh-bvh', {build,
  raycast, …})` ile `createBVH(…, {backend})` arka ucu olarak takılabilir. Bunun için sürüm `package.json`'da tam
  sabitlenmeli ve lisans NOTICE'a eklenmelidir.
- Yalnız üçgen ağlar desteklenir. Eğri yüzeyler önce üçgenlenmelidir (kernel3d / acis3d birimleri).
- Dinamik güncelleme (refit) yoktur. Sahne değişince BVH yeniden kurulur. 10⁵ üçgende bu yaklaşık 0,1 s sürer.
- Bellek: 10⁵ üçgen için yaklaşık 7,2 MB üçgen + 3,6 MB düğüm. Değerler Float64 olduğu için radyozite ile bit eşitliği
  korunur.
- `shapecast` genel API'si yoktur. Kutu / küre sorguları gerekince aynı düğüm dizileri üzerinde eklenir.
- Ölçü birimi çağırana aittir (radyozite metre kullanır). Toleranslar koordinat büyüklüğüyle ölçeklenir (`pad`).
