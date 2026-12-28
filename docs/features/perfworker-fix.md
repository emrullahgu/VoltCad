# İşçide geometri (GEOMWORKER) — inceleme düzeltmeleri

<!-- geliştirici -->

Ana belge: `perfworker.md`. Bu belge Dalga 2 incelemesinde bulunan sorunların düzeltmelerini özetler. Yeni komut ya da sistem değişkeni yoktur; `GEOMWORKER` (0/1/2, varsayılan 2) ve `PERFWORKER` aynen kalır.

## 1. XATTACH işçiye tüm çizimi tesselasyon yaptırıyordu (bellek/CPU gerilemesi)
- **Sorun**: `src/main.js` `parse()` her çağrıda `geom: geomWorkerEnabled()` gönderiyordu. XATTACH (dış başvuru ekleme) da `parse()` kullanır ama işçi geometrisini hiç bağlamaz (`adoptWorkerGeometry` çağırmaz). GEOMWORKER=2'de akış durdurulamaz olduğundan işçi başvurulan çizimin tamamını tesselasyonla işliyor, ana taraf da her parçayı (Float64Array/Uint32Array) `streams` tablosunda bir sonraki DWG/DXF açılışına kadar tutuyordu (300 bin nesnede ≈173 MB / XATTACH).
- **Düzeltme**: `parse(name, buffer, geom = 0)` — varsayılan geometri yok; yalnız `openBuffer` `geomWorkerEnabled()` geçer. Ek güvenlik ağı (`src/perfworker.js` `onGeometryMessage`): işçi aynı anda tek akış yürüttüğünden (yeni ayrıştırma eskisini keser) daha yeni kimlikli bir akışın parçası geldiğinde eski kimliklerin bağlanmamış parçaları bırakılır; bekleyen eski bağlama varsa geometrisiz (yedek yol) hemen sürer; eski kimliğin geç parçası yeni kayıt açmaz. Ana tarafta en çok bir bağlanmamış akış tutulur (`geomStreamCount()`).

## 2. Parça süresi 512 nesnede bir denetleniyordu
- **Sorun**: `GeomPacker.step` süre bütçesini (40 ms) 512 nesnede bir denetliyordu. Ağır blok başvurusu (INSERT) dizisinde 512 nesne GEOMWORKER=2'nin 10 sn'lik parça arası bekleme sınırını aşabilir; ana taraf yedek yola geçip her şeyi yeniden hesaplar (toplam ≈10 sn + ana taraf süresi, GEOMWORKER=0'dan kötü) ve işçi bırakılan akışı arka planda sürdürürdü.
- **Düzeltme**: süre **her nesneden sonra** denetlenir (parça en az bir nesne içerir; süresiz çağrılarda — `packGeometry` — denetim yapılmaz). `performance.now()` çağrısının maliyeti nesne başına onlarca ns düzeyindedir, tesselasyonun yanında ihmal edilir. Bekleme süresi dolarsa ana taraf işçiye **zorlamalı "dur"** (`{geomStop: id, force: true}`) gönderir; `stopGeometry(id, force)` GEOMWORKER=2 (`wait`) akışını da durdurur, bırakılan iş arka planda sürmez.
- **Kalan sınır**: tek bir nesnenin tesselasyonu 10 sn'den uzun sürerse (çok büyük iç içe blok) yedek yola yine geçilir; bu durumda ana iş parçacığı da aynı nesne için en az o kadar zaman harcar.

## 3. Belge tutarsızlıkları
- `perfworker.md` Node tablosunda "1 (varsayılan)" etiketi düzeltildi (varsayılan 2).
- Yedek yol bekleme süreleri kodla eşitlendi: GEOMWORKER=1'de "dur"dan sonra 5 sn (`WAIT_STOP_MS`), 2'de iki parça arası 10 sn sessizlik (`WAIT_IDLE_MS`).

## Sınamalar
`tests/perfworker.test.js` sonundaki "d2/perfworker-fix" bölümü: XATTACH ayrıştırmasının geometri istemediği (kaynak denetimi), bağlanmamış akışların birikmediği (3 ardışık kimlikte tek akış), yavaş INSERT dizisinde parçanın 512 nesneye ulaşmadan kesildiği ve bekleme süresi dolunca zorlamalı "dur"un gönderilip `wait` akışını durdurduğu sınanır. Bu dört sınamanın üçü eski `perfworker.js` ile başarısız olur.
