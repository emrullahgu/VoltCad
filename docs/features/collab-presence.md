# Ortak çalışma varlık bilgisi (collab-presence, Dalga 4C)

Bu birim ortak oturumda **kimin nerede ne yaptığını** gösterir: diğer katılımcıların imleci, seçimi, etkin komutu ve görünümü. Bir katılımcının görünümünü izleyebilirsiniz. Başkasının o anda düzenlediği nesneye dokunduğunuzda **yumuşak kilit** uyarısı çıkar.

Oturumu bu birim açmaz. Oturum arayüzü, KVKK rıza diyaloğu ve davet akışı collab-session-ui (4D) biriminde gelir. O birim eşitleme sağlayıcısını kurunca varlık görünümünü bağlar. Oturum yokken bu birim hiçbir şey yayınlamaz ve çizmez.

## Kullanıcı ne görür

- **Uzak imleç.** Her katılımcının imleci kendi renginde bir ok olarak görünür. Okun yanında katılımcının adı ve etkin komutu yazar (ör. `Katılımcı 1A2B · MOVE`). İmleç yalnız aynı alandaysanız çizilir: model alanı ya da aynı pafta.
- **Uzak seçim.** Katılımcının seçtiği nesneler onun renginde çerçevelenir. 64'ten çok nesne seçildiyse tek tek çerçeve yerine seçimin sınırlayıcı kutusu ve adedi görünür (ör. `5000 nesne seçili`).
- **Katılımcı çubuğu.** Tuvalin sağ üstünde renkli rozetler durur. İlk rozet sizsiniz. Bir rozete tıklayınca o katılımcının görünümünü izlersiniz, yeniden tıklayınca bırakırsınız. Rozetin ipucunda komut ve alan (model / pafta adı) yazar.
- **Görünüm takibi.** İzlediğiniz katılımcı kaydırdıkça ve yakınlaştırdıkça sizin görünümünüz de onunkine uyar. Kendiniz kaydırır ya da yakınlaştırırsanız takip biter. İzlenen katılımcı başka bir paftadaysa alanınız değiştirilmez.
- **Yumuşak kilit.** Bir komutla (taşı, döndür, …) ya da tutamaçla nesne düzenlerken o nesneler sizin adınıza kilitlenmiş olarak duyurulur. Başka biri aynı nesneyi düzenlemeye başlarsa ona bir kez uyarı çıkar: `Uyarı: 2 nesne şu anda Katılımcı 1A2B tarafından düzenleniyor (yumuşak kilit). Değişiklikleriniz çakışabilir.` Kilitli nesneler kilit sahibinin renginde kesikli çerçeveyle görünür. Kilit **düzenlemeyi engellemez**, yalnız uyarır (plan §6 K-C3: alan grubu LWW + yumuşak kilit).

## Komutlar

| Komut | Görev |
|---|---|
| `KATILIMCILAR` (`COLLABPEERS`, `PEERS`) | Oturumdaki katılımcıları numaralarıyla, komutlarıyla ve alanlarıyla listeler |
| `TAKIPET` (`COLLABFOLLOW`) | Numarası verilen katılımcının görünümünü izler. `B` takibi bırakır |
| `GORUNENAD` (`COLLABNAME`) | Diğerlerine gösterilecek adı girer. Boş bırakılırsa takma ad kullanılır |

Oturum yokken bu komutlar `Ortak çalışma oturumu yok` iletisi verir.

## Gizlilik (KVKK)

- **Görünen ad varsayılan olarak takma addır** (plan §6 K-C9). Takma ad eş kimliğinin ilk dört onaltılık hanesinden türer (`Katılımcı 1A2B`). Eş kimliği her oturumda rastgele seçilir ve kişiyi belirtmez. Her katılımcı aynı kişiyi aynı takma adla görür.
- **Gerçek ad yalnız siz `GORUNENAD` ile girerseniz gönderilir.** Ad yalnız bellekte durur. Ayarlara, tarayıcı deposuna (localStorage, IndexedDB) ya da dosyaya yazılmaz. Oturum bitince silinir; sonraki oturuma taşınmaz.
- **Varlık verisi hiçbir yerde kalıcı tutulmaz** (KVKK md. 4: amaçla sınırlı, ölçülü işleme). İmleç, seçim, komut, görünüm ve kilitler CRDT belgesine yazılmaz, işlem günlüğüne girmez. İşlem günlüğü uzak adımları yine yalnız oturum takma adıyla (`peer-1`, `peer-2`, …) yazar.
- Varlık iletileri diğer bütün ortak çalışma iletileri gibi **uçtan uca şifrelidir** (collab-transport-core, AES-256-GCM). Aktarıcı ya da ağdaki dinleyici adı ve imleci göremez. Varlık iletisi ağa ancak oturum (ve onun açık rızası) varsa çıkar. Aynı makinedeki BroadcastChannel veriyi makineden çıkarmaz.
- Sınama: `tests/collab-presence.test.js` depolama API'lerine erişimi tuzakla izler ve kaynakta depolama çağrısı olmadığını denetler.

## Teknik ayrıntı

### Dosyalar

| Dosya | Görev |
|---|---|
| `src/collab/presence.js` | Saf mantık (DOM yok): durum, kodlama, hız sınırı, zaman aşımı, yumuşak kilit tablosu, sağlayıcıya bağlama |
| `src/ext/collabview.js` | Arayüz: kaplama, katılımcı çubuğu, görünüm takibi, kilit uyarısı, komutlar, `attachPresence(provider)` |
| `tests/collab-presence.test.js` | Kabul testleri (saf modül + DOM'suz sahte ana makineyle arayüz) |

Bağımlılık eklenmedi. y-protocols/awareness kullanılmadı; aynı fikir (eş başına artan saat, zaman aşımı, yenileme) ~150 satır kendi kodumuzdur.

### İleti biçimi

Varlık iletisi sağlayıcının `AWARENESS` (5) türüyle taşınır (collab-transport). Yük UTF-8 JSON'dur:

```
{ "v": 1, "c": <eş saati>, "l": <Lamport saati>, "s": <durum> | null }
durum = { name, cursor: [x, y], space, sel: {uids: [...]} | {n, bbox: [x0, y0, x1, y1]}, cmd, view: [cx, cy, yarımG, yarımY],
          locks: [[uid, since], ...], follow: <eş kimliği> }
```

- Gönderen kimliği yükte yoktur. Sağlayıcı doğrulanmış çerçevenin eş kimliğini verir.
- `c` her yayında artar. Alıcı bildiği saatten büyük olmayan iletiyi atar. Böylece geç gelen eski ileti yeni durumu ezmez. Ayrılan eşin son saati bellekte tutulur, eski iletisi eşi geri getirmez.
- `s: null` ayrılma iletisidir (oturum kapanırken gönderilir).
- Her alan gelişte ve gidişte aynı kuralla temizlenir: bilinmeyen alanlar atılır, ad 40 ve komut 32 karakterde kırpılır, denetim ve yön karakterleri silinir, koordinatlar sonlu olmalıdır. Tek ileti en çok 32 KiB, izlenen uzak eş en çok 64'tür.
- Seçim nesne UID'leriyle gider (oturuma özel öğe kimlikleri eşler arasında anlamsızdır). 64'ten çok UID varsa yalnız birleşik sınırlayıcı kutu ve adet gider.

### Hız sınırı ve canlılık

| Değer | Varsayılan | Kaynak |
|---|---|---|
| Yayın hızı | 15 Hz, [10, 20] aralığına kıstırılır | Plan §3.5 kabul ölçütü (10–20 Hz) |
| Eş zaman aşımı | 30 s | y-protocols awareness `outdatedTimeout` ile aynı; kendi seçimimiz, standart değeri değildir |
| Yenileme | zaman aşımının yarısı (15 s) | aynı |

Sık güncellemeler (imleç her fare olayında) birleştirilir. Aralık dolmadıysa son durum aralık sonunda tek ileti olarak gider, ara durumlar atlanır. Değişmeyen durum yeniden gönderilmez; yalnız yenileme aralığında bir kez gider. Zaman aşımı boyunca sesi çıkmayan eş (BYE göndermeden kapanan sekme) listeden düşer. Sağlayıcı eşin ayrıldığını bildirirse eş hemen düşer. Yeni eş katılınca durumumuz hız sınırına uyarak yeniden duyurulur.

Arka plandaki sekmelerde tarayıcı zamanlayıcıları seyreltebilir. Bu durumda arka plandaki katılımcının imleci 30 saniye sonra kaybolabilir ve sekme öne gelince yeniden görünür. Eşitleme sağlayıcısının kendi zaman aşımı daha geniştir (90 s), belge eşitlemesi bundan etkilenmez.

### Yumuşak kilit tablosu

- Komut etkin ve seçim boş değilken seçimdeki nesneler, tutamaç sürüklenirken o nesne kilitlenir. Komut bitince kilit bırakılır. 256'dan çok nesnelik seçim hiç kilit oluşturmaz (yarım kilitlenmesin diye).
- Her talep `[uid, since]` çiftidir. `since` talep anındaki Lamport saatidir: her eş gördüğü en büyük saati izler ve yeni talepte bir artırır. Zaten tutulan nesnenin `since` değeri değişmez.
- Aynı nesneyi birden çok eş isterse kazanan **en küçük `since`**, eşitlikte sözlük sırasıyla **küçük eş kimliğidir**. Aynı iletileri gören her eş aynı tabloyu hesaplar (belirlenimci).
- Kilit sahibi ayrılır ya da düşerse kilitleri de düşer; tablo kalan talepleri yeniden sıralar.

### Oturum arayüzünün bağlanması (4D için)

```js
import { attachPresence } from './collabview.js';
const pv = attachPresence(provider);   // createSyncProvider çıktısı
pv.follow(peerId); pv.unfollow(); pv.setName('…');
pv.detach();                           // ayrılma iletisi + bellekteki bütün varlık verisi silinir
```

Aynı anda tek oturum etkindir. İkinci `attachPresence` öncekini kapatır.

## Sınamalar

`node --test tests/collab-presence.test.js`

- zaman aşımında eş düşer, yenileme yapan eş kalır; ayrılma iletisi ve sağlayıcı ayrılması eşi hemen düşürür;
- 1000 Hz imleç güncellemesinde gönderim 10–20 Hz sınırında kalır, son durum kaybolmaz;
- yumuşak kilit tablosu: önce talep eden kazanır, eşitlikte belirlenimci, bırakınca sıradakine geçer, her eşte aynı;
- 5000 UID'lik seçimde ileti 512 baytın altında kalır, UID taşımaz;
- görünen ad varsayılan olarak gönderilmez; ad oturum bitince silinir; depolama API'lerine dokunulmaz;
- şifreli sağlayıcı (bellek göbeği) üzerinden imleç ve ad iletilir; göbekte ad düz metin olarak görünmez;
- arayüz: uzak imleç/seçim/kilit çizimi, kilit uyarısı bir kez, görünüm takibi ve kullanıcı kaydırınca bitişi.

**Elle denetim (doğrulanmalı):** plan iki pencere ekran görüntüsüyle elle denetim istiyor. Bu, oturumu açan arayüz (collab-session-ui, 4D) birleşince yapılacak.
