# Ortak çalışma veri modeli ve CRDT adaptörü (collab-model, Dalga 4A)

<!-- geliştirici -->

Bu birim gerçek zamanlı ortak çalışmanın **veri katmanıdır**. Arayüz, ağ ve belge bağlama yoktur. Bunlar sonraki birimlerde gelir: collab-binding (4B), collab-transport-core (4B), collab-session-ui (4D). Bu birim ağa hiçbir şey göndermez ve dosya yazmaz. Çizim verisi makineden çıkmaz.

## Dosyalar

| Dosya | Görev |
|---|---|
| `src/collab/model.js` | .vcad ↔ anlık görüntü ↔ CRDT dönüşümü, alan grupları, eklenti alanları, fark yazımı |
| `src/collab/crdt-adapter.js` | CRDT kütüphanesine (Yjs 13) dokunan tek dosya. Motor değişirse yalnız bu dosya değişir. |
| `src/collab/fracindex.js` | Kesirli sıra anahtarı (kendi kodumuz) |
| `src/collab/blobs.js` | İçerik adresli blob deposu (SHA-256, FIPS 180-4) |
| `src/collab/fields.js` | Eklenti alanı kuralları (`normalizeCollabField`). `model.js` ve `ext-api.js` aynı kuralı buradan alır. |
| `src/ext-api.js` | `registerCollabField`, `collabFields` (dosya sonunda "Dalga 4: collab-model" bloğu) |
| `tests/collab-model.test.js` | Kabul testleri |

## Model

Veri üç katmanda durur:

1. **vcad**: bugünkü proje biçimi, yani `CadDocument.toNative()` çıktısı (.vcad v2).
2. **Anlık görüntü (snapshot)**: CRDT'nin düz JSON karşılığı. Yapısı koleksiyon → anahtar → kayıt → alan biçimindedir.
3. **CRDT belgesi**: adaptörün arkasında durur. Bugün Yjs 13 kullanılır.

CRDT belgesinin kökleri:

| Kök | Kayıt anahtarı | Alanlar |
|---|---|---|
| `meta` | (kökün kendisi) | `schema`, `uid`, `units`, `ltscale`, `psltscale`, `header` |
| `layers` | katman UID'si | `k` sıra, `n` ad, `p` diğer özellikler |
| `ltypes` | çizgi tipi anahtarı | `k`, `d` tanım |
| `styles` | yazı stili adı (büyük harf) | `k`, `d` |
| `blocks` | blok UID'si | `k`, `h` başlık (ad, taban noktası …), `b` blok içeriği (tek değer) |
| `layouts` | pafta adı | `k`, `h` başlık, `v` görüntü pencereleri |
| `entities` | nesne UID'si | `k` sıra, `sp` alan (`''` model, aksi pafta adı), `t` tür, `g`, `s`, `x`, `f:<anahtar>` |
| `constraints` | kısıt UID'si ya da yapı özeti (tür + başvurular) | `k`, `c` yapı (tür, başvurular UID ile), `v` değişebilen alanlar (değer, ifade, ad …) |
| `groups` | grup adı (büyük harf) | `k`, `d` (ad, açıklama, seçilebilir), `m` üye UID'leri |
| `ext` | `doc:<anahtar>` / `prj:<anahtar>` | `v` eklenti verisi |
| `blobs` | `sha256-<hex>` | ikili (UTF-8 kanonik JSON) |

Oturum kimlikleri (`idMap`, kısıt ve grup başvuruları) modele girmez. Bu başvurular UID'ye çevrilir. Geri dönüşte yeniden numaralanır (`idMap = 0..n-1`).

### Alan grubu kuralı (son yazan kazanır, plan §6 K-C3)

Nesnenin alanları gruplara ayrılır. Her grup CRDT'ye **tek değer** olarak yazılır:

- `g` geometri. Bilinmeyen alanlar da buraya girer, böylece geometriyle birlikte bütün kalırlar.
- `s` görünüm: `layer`, `colorIndex`, `color`, `trueColor`, `colorName`, `lineType`, `lineTypeScale`, `lineweight`, `transparency`, `isVisible`.
- `x` metin: `text`, `styleName`.
- `f:<anahtar>` alanı, `registerCollabField({scope:'entity'})` ile katılan eklenti alanıdır. Her biri kendi grubunu oluşturur.

Sonuçlar:

- İki eş aynı polyline'ın farklı köşelerini aynı anda değiştirirse geometri **bir eşinkine eşit olur, asla karışmaz**. Kazanan belirlenimcidir (Yjs istemci kimliği), yani bütün eşlerde aynıdır.
- Bir eş rengi, öbürü konumu değiştirirse ikisi de korunur.
- Eşzamanlı silme düzenlemeyi yener. Ezilen değişikliğin günlüğe ve çatışma listesine yazılması collab-binding'in işidir.
- Blok içeriği (`b`) tek değerdir. Aynı bloğu aynı anda düzenleyen iki kişiden birinin değişikliği ezilir.
- Kısıtın anahtarı değerini içermez. İki eş aynı kısıtın değerini aynı anda değiştirirse `v` alanında biri kazanır. Tek kısıt kalır, çelişkili ikinci kısıt oluşmaz.

### Sıra (kesirli indeks)

Sıralı her koleksiyonda kayıt, `k` alanında kesirli bir anahtar taşır. Sıra `(k, kayıt anahtarı)` çiftine göre belirlenir. Eşit anahtar (iki eşin aynı yere aynı anda eklemesi) kayıt anahtarıyla ayrışır. Biçim, D. Greenspan'ın "fractional-indexing" düzeninin kendi uygulamasıdır: base62 rakamlar, uzunluk bildiren tamsayı başı ve `0` ile bitmeyen kesir. Ardışık sona ekleme anahtarı log62(n) uzatır. 100 000 nesnede anahtar en çok 5 karakterdir.

`stableOrderKeys` bir vcad'i var olan CRDT'nin üstüne yazarken önceki anahtarları korur. Önceki anahtarı sırayla uyumlu olan en uzun alt dizi (LIS) aynen kalır. Böylece tek nesneyi taşımak, silmek ya da eklemek yalnız o nesnenin anahtarını yazar.

### Bloblar

64 KiB'ı aşan alan değerleri (gömülü resim data: URL'leri, büyük katı ağları, binlerce köşeli polyline) `blobs` köküne taşınır. Alanda yalnız `{ "$vcblob": "sha256-…", "n": bayt }` başvurusu kalır. Anahtar, kanonik JSON'un SHA-256 özetidir. Bunun üç sonucu vardır:

- Aynı içerik bir kez taşınır.
- Blob değişmezdir, bu yüzden eşzamanlı yazma çakışması olmaz.
- Okurken özet yeniden hesaplanır. Tutmayan blob reddedilir ve `report.missingBlobs` içinde raporlanır.

Blob deposu bir CRDT haritasıdır. Bozuk ya da kötü niyetli bir eş var olan anahtarın üstüne başka bayt yazabilir. Model buna iki yolla karşı koyar:

- **Onarım**: `writeSnapshot` her blobun saklanan baytlarını kendi baytlarıyla karşılaştırır. Tutmuyorsa doğru baytı yeniden yazar (`stats.repairedBlobs`). Doğru içeriği tutan dürüst bir eşin sonraki yazımı blobu herkes için onarır.
- **Koruma**: Blobu okuyamayan eş o özelliği hiç görmez. Geri yazarken özellik yeni değerde yoksa ve eski başvurunun blobu okunamıyorsa başvuru korunur. Böylece geri yazım veriyi herkes için silmez.

Başvurusu kalmamış blobları silmek yalnız tek kullanıcılı sıkıştırmada güvenlidir. Bu yüzden model blobları kendiliğinden silmez, `unreferencedBlobs()` yalnız listeler.

### Eklenti verisi

Eklenti verisi ortak oturuma **yalnız kayıtla** katılır:

```js
import { registerCollabField } from '../ext-api.js';
registerCollabField({ key: 'boq' });                         // .vcad docExt.boq (registerNativeHook verisi)
registerCollabField({ key: 'panels', scope: 'project' });    // .vcad üst düzey alanı
registerCollabField({ key: '_circuit', scope: 'entity' });   // nesne özelliği, kendi alan grubu
```

- Kayıtsız `docExt` anahtarları ve proje alanları yerelde kalır. `unsyncedKeys(vcad, fields)` bunları listeler ve oturum arayüzü (4D) bu listeyi gösterir.
- `view`, `ucs`, `saved` ve `app` kullanıcıya özgüdür ve hiçbir zaman senkronize edilmez.
- Yerleşik alanlar kaydedilemez: `uid`, `type`, görünüm ve metin alanları ve vcad'in üst düzey alanları.
- `entity` kapsamındaki anahtar eklenti ad alanında olmalıdır: `_` ile başlar (`_circuit`) ya da `eklenti.alan` biçimindedir. `vertices`, `start`, `points` gibi geometri anahtarları ve çekirdeğin geometriye bağlı `_` alanları (`_xf`, `_ml`, `_native` …) reddedilir. Böylece bir polyline'ın geometrisi iki gruba bölünmez. CRDT'den gelen geçersiz adlı `f:` alanı (ör. `f:vertices`) okumada yok sayılır, yazımda düşürülür.

#### Farklı eklenti kümeleri (plan §6 K-C7)

Eşlerin eklenti kümesi farklı olabilir. Bir eklenti yükleme sırasında geç de kaydolabilir. Model şu kuralları uygular:

- Bir eş, **kendi kaydetmediği** alanın senkronize verisini silmez. `ext` içindeki `doc:`/`prj:` kaydını yalnız o alanı kaydetmiş eş siler. Nesnenin bilinmeyen `f:` alanı yazımda korunur.
- CRDT'de nesnede `f:<anahtar>` olarak duran alan, yerelde kayıtlı olmasa da yazımda `f:` grubuna gider ve `g`'ye karışmaz (`orderKeysOf().entityFields`).
- `crdtToVcad(…, { local, fields })`: kayıtlı alanların yerel kopyası alınmaz, değer yalnız CRDT'den gelir. Başka eşin sildiği senkronize alan yerel kopyadan geri dirilmez. Kayıtsız yerel veri aynen korunur.

## API özeti

```js
import { crdt, createCrdtDoc } from './collab/crdt-adapter.js';
import { vcadToCrdt, crdtToVcad, vcadToSnapshot, snapshotToVcad, readSnapshot, writeSnapshot, unsyncedKeys, canonicalVcad } from './collab/model.js';

const y = createCrdtDoc();
vcadToCrdt(crdt, y, doc.toNative(), { fields: collabFields() });  // fark yazımı, tek güncelleme
const update = crdt.encodeState(y);                               // ikili güncelleme (aktarım birimi taşır)
crdt.applyUpdate(y2, update);                                     // bozuk veri: Error, belge değişmez
const { vcad, report } = crdtToVcad(crdt, y2, { local: doc.toNative(), fields: collabFields() });
```

`report` şu alanları içerir:

- `duplicateLayers` ve `duplicateBlocks`: eşzamanlı aynı adla oluşturulan kayıtlar. Sırada ilk gelen kalır.
- `orphanEntities`: eşzamanlı silinen paftanın nesneleri. Pafta yeniden kurulur, nesne kaybolmaz.
- `droppedConstraints` ve `droppedMembers`: başvurusu silinmiş kısıtlar ve grup üyeleri.
- `missingBlobs`: eksik ya da bozuk bloblar.

## Ölçülen sınırlar

Ölçüm ortamı: Windows 11, Node 24.18, tek iş parçacığı. Test `tests/collab-model.test.js` "ölçüm" testidir. Nesne karışımı: ¼ LINE, ¼ CIRCLE, ¼ dört köşeli LWPOLYLINE, ¼ TEXT. Değerler birkaç çalıştırmanın aralığıdır.

| Nesne | .vcad JSON | CRDT tam güncelleme | Bayt/nesne | vcad → anlık görüntü | CRDT yazımı | Kodlama | Uygulama (alan eş) | Okuma → vcad | Y.Doc yığın belleği | Tek alan düzenlemesi |
|---|---|---|---|---|---|---|---|---|---|---|
| 10 000 | ≈ 1,7 MB | 1,89 MB | ≈ 190 B | — | — | — | ≈ 150 ms | — | ≈ 33 MB | 45 B |
| 100 000 | 16,8 MB | 19,2 MB (× 1,14) | 192 B | 0,7–0,8 s | 0,7–1,2 s | 0,4 s | 1,3–1,5 s | 1,1–1,3 s | ≈ 325 MB | 45 B |

Testteki bütçeler şunlardır: güncelleme ≤ 1,5 × JSON. Kodlama (anlık görüntü + yazım + kodlama) ≤ 15 s. Çözme (uygulama + okuma) ≤ 15 s. Süreler `VC_TEST_TIME_FACTOR` ile ölçeklenir. Gerçek çizim örnekleri:

- `example_2000.dxf` (63 nesne, 16 blok): 0,59 MB güncelleme, 0,74 MB JSON.
- `test3d.dxf`: 11,9 KB güncelleme.
- `layout_test.dxf`: 20,1 KB güncelleme.

Bellek, 100 bin nesnede yalnız CRDT için yaklaşık 325 MB'tır. CadDocument'ın kendi belleği buna eklenir. 300 bin nesnelik çizimler ortak oturumda pratikte açılmayabilir (plan §4). Bu birim 300 bini ölçmedi. Ölçüm collab-sim-tests (4D) biriminde yapılacak.

## Lisans

| Paket | Sürüm | Lisans |
|---|---|---|
| yjs | 13.6.33 | MIT |
| lib0 (yjs bağımlılığı) | 0.2.121 | MIT |
| isomorphic.js (lib0 bağımlılığı) | 0.2.5 | MIT |

Üçü de GPL-3.0-or-later ile uyumludur. Lisanslar 2026-12-14'te npm kayıt bilgisinden ve paket içindeki LICENSE dosyasından doğrulandı. Kesirli indeks kendi kodumuzdur. fractional-indexing paketinden (CC0) kod alınmadı, yalnız düzen benimsendi. SHA-256 için mevcut saf JS uygulama (`src/plugin-host.js`) kullanıldı.

## KVKK

Bu birim ağ erişimi yapmaz, dosya yazmaz ve kalıcı depolama kullanmaz. CRDT belgesi yalnız bellekte durur. Çizim verisinin makineden çıkması, aktarım ve oturum birimlerinde egress-gate açık rızasına bağlıdır. Varlık bilgisi (ad, imleç) bu modelde yoktur. O bilgi collab-presence'ta yalnız oturum süresince tutulur.

## Bilinen sınırlar

- Yjs 14 (`@y/y`) güncelleme biçiminin v13 ile uyumu **doğrulanmalı**. Geçiş adaptörün arkasında yapılır.
- Katman, blok ve pafta adı değişikliği:
  - Katman ve blok UID ile tutulur. Ad değişikliği tek bir alan yazımıdır.
  - Pafta ad ile tutulur. Pafta adını değiştirmek silme + ekleme olur.
- UID'si olmayan kısıtlar yapı özetiyle (tür + başvurular) anahtarlanır. Aynı belgede yapısı aynı iki kısıt sırayla `#2` son ekini alır. İki eşin aynı anda eklediği yapısı aynı kısıt tek kayıtta birleşir.
- Bir eklenti alanının verisini yalnız o alanı kaydetmiş eş silebilir. Eklentisi olmayan eş bu veriyi koruyarak taşır.
- Blobu okunamayan bir özelliği silmek, blob onarılana kadar etkisizdir (başvuru korunur).
- Kısıt çözücü (planegcs) eşler arasında bit düzeyinde belirlenimci değildir. Model çözümü değil sonucu taşır. Onarım kiracısı collab-invariants'tadır.
- `ltypes` ve `styles` tek değerli kayıtlardır. Aynı çizgi tipini aynı anda değiştirenlerden biri kazanır.
