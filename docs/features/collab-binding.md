# Belge ↔ CRDT çift yönlü bağlama (collab-binding, Dalga 4B)

<!-- geliştirici -->

Bu birim açık çizimi (CadDocument) ortak çalışma modelinin CRDT belgesine bağlar. Yerel her adım CRDT'ye yazılır. Başka bir eşten gelen her değişiklik çizime uygulanır. Arayüz, ağ ve rıza diyaloğu bu birimde yoktur. Onlar collab-transport-core (4B) ve collab-session-ui (4D) birimlerindedir. Bu birim ağa hiçbir şey göndermez. Çizim verisi makineden çıkmaz.

## Dosyalar

| Dosya | Görev |
|---|---|
| `src/collab/binding.js` | `bindDocument(doc, crdtDoc, opts)`, `compareDocToCrdt(doc, crdtDoc)` |
| `src/document.js` | `commit(etiket, değişiklikler, kancalar, {remote: true, peer})` seçeneği, `newItemId()` |
| `src/journal.js` | `kind: 'remote'` girdisi, `peer` alanı, "Uzak: …" metni, `JOURNAL_KINDS` |
| `tests/collab-binding.test.js` | Kabul testleri |

## Kullanım

```js
import { createCrdtDoc } from './src/collab/crdt-adapter.js';
import { bindDocument } from './src/collab/binding.js';

const y = createCrdtDoc();
// oturumu açan eş: yerel çizim CRDT'ye yazılır
const b = bindDocument(doc, y, { mode: 'publish', project: () => ({ panels: host.project() }) });
// katılan eş: önce karşı tarafın durumu y'ye uygulanır, sonra
// bindDocument(doc, y, { mode: 'join', onProject: (k, v) => … });
// aktarım: crdt.onUpdate(y, u => gönder(u)); gelen: crdt.applyUpdate(y, u, 'net')
b.destroy(); // bağlantıyı kopar (belge ve CRDT olduğu gibi kalır)
```

Seçenekler: `mode` (`publish` | `join` | `none`), `fields` (`registerCollabField` tanımları, varsayılan kayıtlı alanlar), `project` / `onProject` (proje düzeyi alanlar), `remoteLabel` (uzak adım etiketi), `remotePeer` (uzak adımın eş etiketi; kimlik belirtmeyen oturum takma adı olmalıdır, görünen ad verilmemelidir; günlük yine de etiketi olduğu gibi yazmaz, takma ada çevirir), `onLocalLoad` (oturum sürerken yerel olarak yeni dosya açılırsa çağrılır; varsayılan: bağlama kopar, `stats.detached = true`, ortak belgenin üstüne yazılmaz).

`b.resync()` yerel belgenin tamamını CRDT'ye fark olarak yazar (yerel kazanır). `b.reload()` CRDT'yi belgeye baştan yükler. `b.stats` sayaçları verir: yerel/uzak işlem, uzak değişiklik, yansıma yazımı (`echoWrites`, 0 olmalı), eksik blob, eksik kayıt, yinelenen UID onarımı.

## Yön 1: yerel → CRDT

- Her yerel `commit`, `undo` ve `redo` adımı **tek CRDT işlemi**dir (tek güncelleme). İşlem günlüğü ve API ile aynı kancayı (`registerCommitHook`) kullanır.
- Yalnız adımda geçen nesnelerin kayıtları yazılır. Kayıtta da yalnız değişen alan grupları yazılır (`g` geometri, `s` görünüm, `x` metin, `f:` eklenti). Kayıt biçimi `model.js` ile birebir aynıdır. Tam dönüştürme (`vcadToCrdt`) ile artımlı yazım aynı kaydı üretir.
- Nesne dışı veri de aynı işlemde yazılır: katman, çizgi tipi, yazı stili, blok, pafta başlığı, kısıt, grup, kayıtlı eklenti verisi. Bu veri bölümlere ayrılır, her bölümün JSON imzası tutulur. Değişmeyen bölüm (çoğu adımda bloklar) yeniden kopyalanmaz ve özetlenmez.
- Commit dışı değişiklikler belgenin `change` olayında yazılır. Bunlar çizim sırası (REORDER) ve katman aç/kapa gibi doğrudan değişikliklerdir. Bu durumda sıra ve nesne dışı veri karşılaştırılır.
- Pafta: açık pafta belgesinin (`paperDoc`) adımları da yazılır. Nesnenin `sp` alanı pafta adıdır.

## Yön 2: CRDT → yerel

- Uzak işlem bitince değişen kayıtlar okunur ve `doc.commit(etiket, değişiklikler, null, {remote: true})` ile uygulanır.
- Uzak commit şunları **yapmaz**: UID damgası, tutamaç düzeltmesi, kısıt çözümü, eklenti işlem kancaları (`txHooks`). Yazan eş bunları zaten yaptı, sonuçları değişikliklerin içindedir. Burada yeniden çalışsalardı eşler ayrışırdı ("yazar çözer").
- Geri al / yinele yığınları değişmez. Plan §6 K-C5 "yalnız kendi adımlarım" kuralı geçerlidir. Çok kullanıcılı seçici geri alma collab-undo biriminde gelir.
- Kancalar `kind: 'remote'` görür. İşlem günlüğü bu adımları "Uzak: …" olarak, ileri yönde kaydeder. `ext-api` `onChange` dinleyicileri de `kind: 'remote'` alır.
- Uygulama sırası: önce yapı (meta, katman, çizgi tipi, stil, blok, pafta), sonra nesneler, en son başvurulu veri (kısıt, grup, eklenti verisi). Kısıt ve grup başvuruları UID'den yerel oturum kimliğine çevrilir.
- Blok, çizgi tipi ya da yazı stili değişince bütün nesneler yeniden çizilir.
- Açılmamış pafta: nesne paftanın ham listesine (k, uid) sırasıyla yazılır. Pafta açılınca normal belge olarak devam eder.

## Yansıma döngüsü olmaması

Bağlama kendi yazımlarını kendine özgü bir köken (origin) belirteciyle yapar. Gözlemci bu kökeni atlar. Uzak uygulama sırasında belgenin kancaları (`remote`) ve olayları (`change`, `load`) yok sayılır. Uzak değişiklik CRDT'ye geri yazılmaz. Testte uzak uygulama sırasında üretilen güncelleme sayısı 0'dır. Teslimden sonra ağ sessiz kalır.

## UID devreden işlemler (TRIM, PEDIT …)

Aynı adımda silinen nesnenin UID'sini devralan yeni nesne CRDT'de aynı kaydın değişikliğidir (`src/uid.js` kuralı). Tür değişirse (daire → yay, çizgi → polyline) kayıt **bütün olarak** yenilenir. Bunun nedeni şudur: tür (`t`) ve geometri (`g`) ayrı alanlardır. Alan alan yazılsaydı, eşzamanlı bir taşıma eski türün geometrisini yeni türün üstüne yazabilirdi (ör. `t = LWPOLYLINE`, `g` = çizgi uçları). Kayıt yenilenince eski kayda yapılan eşzamanlı düzenleme belirlenimci olarak düşer. Karşı eşte aynı UID'li nesne yerinde değişir. Devralan nesnenin çizim sırasındaki yeri de korunur ya da onarılır.

## Eşzamanlılık

- Kazanan CRDT'nin belirlenimci kuralıyla seçilir: alan grubu başına son yazan kazanır, eşitlikte istemci kimliği belirler. Silme düzenlemeyi yener. Testte istemci kimlikleri yer değiştirince kazanan da değişir. Sonuç rastlantı değildir.
- Biri rengi, öbürü konumu değiştirirse ikisi de korunur (farklı alan grupları).
- Aynı yere eşzamanlı ekleme: kesirli anahtar eşit çıkabilir. Sıra her yerde (k, uid) çiftiyle belirlenir.
- **Sırasız teslim:** Yjs bir güncellemenin silme kümesini hemen uygular. Yerine geçen alan değeri ise önceki güncelleme gelene dek bekleyebilir. Bu geçici durumda kayıtta tür, geometri ya da sıra anahtarı eksik olabilir. Bağlama böyle bir kaydı belgeye yazmaz (`stats.incomplete`). Eksik alan gelince kayıt yeniden uygulanır ve sıradaki yeri yeniden hesaplanır. Komşu bir nesnenin anahtarı geçici olarak eksikse son bilinen anahtarı kullanılır.
- **Yinelenen UID:** Yerel geri al eski bir öğeyi diriltebilir. Aynı UID'yi uzak eş de yeniden eklemiş olabilir. Bu durumda yerel adım kazanır. Eski kopya geri al yığınına girmeden kaldırılır. UID belgede tekil kalır (`stats.duplicates`).

## Ölçülen maliyet

Yerel adım ve aynı süreçteki karşı eşte uygulama birlikte ölçüldü. Ortam: Node 24, Windows 11, tek iş parçacığı, 50 blok × 20 nesne. Değerler iki koşunun aralığıdır ve makineye göre değişir.

| Nesne sayısı | Oturum açma (publish) | Katılma (join) | Tek nesne ekleme adımı | Tek nesne taşıma adımı | 5000 nesne taşıma adımı |
|---|---|---|---|---|---|
| 20 000 | 0,4–0,8 s | 0,3–0,4 s | ≈ 2 ms | 1,5–3 ms | 0,6–0,8 s |
| 100 000 | 1,8–2,4 s | 1,7–1,9 s | 2,5–3,5 ms | 1,2–1,8 ms | ≈ 0,8 s |

Ayrıntılı başarım tezgâhı ve 300 bin nesne ölçümü collab-sim-tests biriminde yapılır.

## Sınırlar

- Commit dışında nesneyi yerinde değiştiren eklenti kodu fark edilmez. Bu durumda `resync()` çağrılmalıdır. Commit dışında eklenen nesne ise sıra denetiminde yakalanır ve yazılır.
- Uzak eklemede DXF tanıtıcısı (handle) çakışması düzeltilmez. Düzeltilseydi eşler ayrışırdı. DXF yazımı kendi tanıtıcı denetimini yapar.
- Uzak adım, bir komut sürerken (ör. tutamaçla sürükleme) gelebilir. Komutun kendi önizlemesiyle çakışmayı oturum arayüzü (collab-session-ui) yönetir.
- `src/ext/actrec.js` (eylem kaydı) uzak adımda oluşturulan nesneleri kayda almaz. `src/ext/devices.js` uzak adımı yok sayar. Diğer kancalar yalnız önbellek temizler.
- İşlem günlüğünde uzak adımın kullanıcı ve `peer` alanları kaynak eşin takma adıdır (`peer-1`, `peer-2` …; `remotePeer` etiketinden günlük örneği başına bellekte üretilir), komut alanı boştur. Yerel kullanıcının adı, o an açık olan aracı ve eşin etiketi uzak adıma yazılmaz.
- Uzak adım uygulanırken bir kanca ya da API dinleyicisi tepki olarak gerçek bir yerel adım (commit, geri al, yinele) yaparsa adım düşürülmez. Kuyruğa alınır ve uygulama bitince CRDT'ye yazılır; eşler yakınsar, yansıma sayacına girmez. Yine de dinleyiciler `kind: 'remote'` adımına türetilmiş veri yazarak tepki vermemelidir (bkz. journal.md, Kancalar).
- Yerel geri alma, başka eşin sonradan değiştirdiği nesneyi eski hâline döndürür. Seçici geri alma collab-undo birimindedir.
- Kısıt çözümü yalnız yazan eşte çalışır. Tek onarım kiracısı ve değişmezler collab-invariants birimindedir.

## KVKK

Bu birim ağ bağlantısı açmaz ve hiçbir yere veri göndermez. Güncellemeleri yalnız çağıran aktarım katmanı taşır. O katman da açık rıza ve şifreleme ister (collab-transport-core, collab-session-ui). Günlükteki `peer` ve `user` alanları eşin etiketini değil, günlüğün bellekte ürettiği takma adı taşır. Görünen ad (plan §6 K-C9) yalnız oturum içinde kalır ve kalıcı depoya ya da günlük dışa aktarımına girmez. `remotePeer` sözleşmesi: oturum arayüzü (collab-session-ui) buraya kimlik belirtmeyen bir oturum takma adı vermelidir.
