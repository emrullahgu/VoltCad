# Ortak çalışma aktarımı ve uçtan uca şifreleme (collab-transport-core, Dalga 4B)

<!-- geliştirici -->

Bu birim ortak çalışmanın **aktarım katmanıdır**. CRDT belgesini (collab-model) bir aktarıma bağlar, her iletiyi uçtan uca şifreler ve aynı makinedeki pencereler arasında BroadcastChannel ile taşır. Arayüz, komut ve KVKK rıza diyaloğu yoktur; bunlar collab-session-ui (4D) biriminde gelir. LAN aktarıcısı collab-lan-host (4E) biriminde aynı arayüzü uygular.

Bu birim ağa hiçbir şey göndermez. BroadcastChannel veriyi yalnız aynı tarayıcı profilindeki / aynı Electron uygulamasındaki aynı kökenli pencerelere iletir, makineden çıkarmaz. Bu yüzden çıkış kapısına (`src/privacy/egress.js`) kayıt gerekmez. Ağ kullanan aktarımlar (LAN) `registerEgressTarget` + `egressSend` ile kapıdan geçmek zorundadır ve varsayılan olarak kapalıdır.

## Dosyalar

| Dosya | Görev |
|---|---|
| `src/collab/crypto.js` | Oda sırrı, anahtar türetme (HKDF, isteğe bağlı PBKDF2), AES-256-GCM çerçeve, yeniden oynatma penceresi |
| `src/collab/protocol.js` | Tel protokolü (ileti türleri), 1 MiB parçalama / birleştirme, davet bağlantısı, günlük karartma |
| `src/collab/transport.js` | Aktarım arayüzü, eşitleme sağlayıcısı (`createSyncProvider`), bellek göbeği (sınama) |
| `src/collab/transport-bc.js` | Aynı makine aktarımı (HTML BroadcastChannel) |
| `tests/collab-crypto.test.js` | Şifreleme kabul testleri; node:crypto ile bağımsız çapraz doğrulama |
| `tests/collab-transport.test.js` | Protokol, sağlayıcı, BroadcastChannel üzerinden iki CadDocument yakınsaması |

Bağımlılık eklenmedi. Yalnız yerleşik WebCrypto kullanılır (tarayıcı, Electron, Node 22+). y-protocols kullanılmadı: eşitleme adımları (durum vektörü → eksik fark → güncelleme) aynı mantıkla ~60 satır kendi kodumuzdur.

## Güvenlik modeli

Plan §6 K-C6: **oda anahtarını bilen düzenleyicidir.** Roller ve imzalı güncellemeler Dalga 5'tedir. Anahtarı bilen her eş dürüst kabul edilir; şifreleme, anahtarı bilmeyenlere (aktarıcı, ağdaki dinleyici, başka odadaki sekme) karşı gizlilik ve bütünlük sağlar.

### Anahtarlar

```
oda sırrı (256 bit rastgele, base64url)
  └─ HKDF-SHA-256 (RFC 5869), tuz = "voltcad-collab/v1|" + oda kimliği
       ├─ info "voltcad-collab/v1/topic"                → 128 bit kanal konusu (onaltılık)
       └─ info "voltcad-collab/v1/enc|" + oturum tuzu    → oturum başına AES-256-GCM anahtarı (dışa aktarılamaz)
```

- Her şifreleyici (sekme / oturum) 128 bit rastgele bir **oturum tuzu** seçer ve kendi AES anahtarını türetir (RFC 5869 §3.2: `info` bağlamı ayırır). Oturum tuzu her çerçevenin başlığında açık taşınır; alıcı aynı anahtarı türetir.

- Oda kimliği 128 bit rastgeledir. Aynı sır farklı odada farklı anahtar verir.
- Kanal konusu sırdan türer ama sırrı açığa vurmaz. BroadcastChannel adı `voltcad-collab/v1/<konu>` olur; sırrı bilmeyen sekme kanala hiç katılamaz.
- `deriveRoomKeys` dönüşü sırrı tutmaz; `JSON.stringify` yalnız oda kimliği ve konuyu yazar.

### Parola kipi (isteğe bağlı)

Sır yerine parola paylaşılırsa: sır = PBKDF2-HMAC-SHA-256 (RFC 8018 §5.2), tuz = `"voltcad-collab/v1/pbkdf2|" + oda kimliği`, dkLen = 32 bayt. Parola Unicode NFC'ye normalleştirilir. Oda kimliği 128 bit rastgele olduğundan tuz NIST SP 800-132 §5.1'deki "en az 128 bit" şartını karşılar.

| Değer | Sabit | Kaynak |
|---|---|---|
| Varsayılan tur sayısı | 600 000 (`PBKDF2_ITERATIONS`) | OWASP Password Storage Cheat Sheet, PBKDF2-HMAC-SHA256 önerisi. **Doğrulanmalı**: OWASP önerisi zamanla artar, yayın öncesi güncel sayfayla karşılaştırılmalıdır. |
| Davette kabul edilen aralık | 100 000 – 10 000 000 | Düşürme saldırısına ve aşırı yüke karşı kendi sınırımız (standart değeri değildir). |

Parola kipinde davet bağlantısında sır yoktur, yalnız tur sayısı vardır. Parola bağlantıdan ayrı bir kanalla iletilmelidir.

> **Uyarı: parola kipi yalnız parola kadar güçlüdür.** Oda kimliği davette açıktır ve şifreli çerçeveler aktarımda görünür (4E LAN aktarımında ağdan geçer). Bir çerçeveyi yakalayan herkes çevrimdışı parola tahmini yapabilir: her tahmin için PBKDF2 + HKDF çalıştırıp çerçevenin AES-GCM etiketini dener, etiket tutunca parola bulunmuştur. PBKDF2 yalnız her tahmini yavaşlatır, zayıf parolayı korumaz. Öneri: LAN oturumlarında rastgele 256 bitlik anahtar kipi (varsayılan) kullanılsın; parola kipi seçilirse en az 16 karakterlik, sözlükte olmayan bir parola (ya da 5+ sözcüklük rastgele parola cümlesi) istensin. Bu eşik kendi önerimizdir, standart değeri değildir. collab-session-ui (4D) parola kipini seçtirirken bu uyarıyı göstermeli ve kısa parolayı reddetmelidir.

### Çerçeve

| Bayt | İçerik |
|---|---|
| 0–1 | `V` `C` sihirli bayt |
| 2 | sürüm (1) |
| 3 | ayrılmış (0) |
| 4–19 | oturum tuzu, 128 bit rastgele (oturum anahtarını seçer) |
| 20–23 | sayaç, 32 bit (büyük sonlu) |
| 24– | şifreli metin + 128 bit etiket |

- AES-256-GCM, NIST SP 800-38D. IV = 8 sıfır bayt + sayaç (96 bit). Belirlenimci yapı (§8.2.1): her oturum anahtarının tek kullanıcısı tek bir şifreleyicidir, sabit alan bu bağlam için benzersizdir ve sayaç her çağrıda artar. Sayaç 2^32 çağrıya varmadan yeni oturum tuzuna, dolayısıyla yeni anahtara geçilir (§8.3 çağrı sınırı).
- Neden oturum anahtarı: oda anahtarı döndürülmez (Dalga 5). Aynı sırla açılan bütün sekmeler tek bir AES anahtarını ve yalnız 64 bit rastgele bir IV alanını paylaşsaydı, iki oturumun aynı alanı çekmesi (doğum günü sınırı ≈ n²/2^65) IV yinelenmesi demek olurdu. Bu GHASH anahtarını sızdırır ve sahtecilik yolunu açar. Şimdi iki oturumun aynı anahtar + IV'yi kullanması için 128 bitlik oturum tuzlarının çakışması gerekir (≈ n²/2^129, n = aynı sırla açılan oturum sayısı). Bu olasılıksal bir sınırdır, mutlak bir "asla" değildir.
- AAD = başlık (ilk 24 bayt) + konu baytları. Çerçeve başka odaya ya da başka sürüme taşınamaz.
- Bir çerçevenin ek yükü 40 bayttır (`FRAME_OVERHEAD`).
- Alıcı oturum anahtarını yalnız kimliği doğrulanmış çerçeveden sonra önbelleğe alır (en çok 4096). Anahtarı bilmeyen biri rastgele oturum tuzlarıyla önbelleği şişiremez; yalnız her sahte çerçeve için bir HKDF türetmesi yaptırabilir.

### Reddedilen çerçeveler

| Kod | Durum |
|---|---|
| `FORMAT` | Sihirli bayt / sürüm yanlış, çerçeve etiketten kısa |
| `AUTH` | Yanlış anahtar, başka oda, değiştirilmiş başlık / şifreli metin / etiket |
| `REPLAY` | Aynı oturum + sayaç (IV) ikinci kez geldi ya da kayan pencerenin altında kaldı |

Yeniden oynatma koruması IPsec ESP'deki kayan pencereye benzer (RFC 4303 §3.4.3). Pencere 4096 çerçevedir. Pencere yalnız kimliği doğrulanmış çerçeveyle ilerler; sahte yüksek sayaçlı çerçeve pencereyi kaydıramaz. Aynı IV'yi farklı içerikle yeniden kullanan (anahtarı bilen ama hatalı) istemcinin ikinci çerçevesi de reddedilir.

Sağlayıcı reddedilen çerçeveyi sessizce atar, `stats.rejected[kod]` sayacını artırır ve `rejected` olayını yayınlar. Belge ve aktarım bozulmaz.

Bilinen sınır: izlenen gönderen sayısı 4096 ile sınırlıdır. Sınır aşılırsa en eski gönderenin penceresi unutulur ve o gönderenin eski çerçeveleri yeniden oynatılabilir. Bunu yalnız anahtarı bilen biri yapabilir (K-C6 modelinde zaten düzenleyicidir). CRDT güncellemeleri eş güçlü (idempotent) olduğundan yeniden uygulanan eski güncelleme belgeyi değiştirmez.

## Tel protokolü

Şifrelemeden önceki ileti:

| Bayt | İçerik |
|---|---|
| 0 | tür: `HELLO` 0, `STEP1` 1, `STEP2` 2, `UPDATE` 3, `CHUNK` 4, `AWARENESS` 5, `BYE` 6, `PING` 7 |
| 1–8 | gönderen eş kimliği (oturum başına rastgele 64 bit) |
| 9–16 | alıcı eş kimliği (hepsi 0 → herkese) |
| 17– | yük |

Eşitleme:

1. Katılan eş `HELLO` + durum vektörünü yayınlar.
2. Her eş, katılana eksik farkı (`STEP2`) ve kendi durum vektörünü (`STEP1`) gönderir.
3. Katılan eş her `STEP1`'e eksik farkla (`STEP2`) yanıt verir.
4. Sonraki yerel değişiklikler `UPDATE` olarak yayınlanır. Uzaktan uygulanan güncelleme sağlayıcının `origin` etiketini taşır ve geri yayınlanmaz (yansıma döngüsü yok).

`AWARENESS` collab-presence (4C) içindir: opak baytlar taşınır, sağlayıcı bunları saklamaz. `BYE` ayrılmayı bildirir.

### Eş listesi ve canlılık

`BYE` tek başına güvenilmez: sekme kapanırken (`pagehide`) ya da çökünce eşzamansız şifreleme bitmeyebilir ve `BYE` hiç gitmez. Bu yüzden her eş `heartbeat` aralığında (varsayılan 15 s) yüksüz bir `PING` yayınlar. `peerTimeout` (varsayılan 6 × `heartbeat` = 90 s; tarayıcılar arka plandaki sekmenin zamanlayıcılarını dakikada bire kadar seyreltebildiği için geniş tutuldu, **doğrulanmalı**) boyunca kimliği doğrulanmış hiçbir çerçeve göndermeyen eş `peers()` listesinden düşer ve `peer` olayı `{kind: 'leave'}` ile yayınlanır. Denetim her gelen çerçevede, her `peers()` çağrısında ve her zamanlayıcı adımında yapılır. Bu süreler kendi değerimizdir, standart değeri değildir. collab-presence (4C) kendi varlık zaman aşımını bunun üstüne kurabilir. `heartbeat: 0` zamanlayıcıyı kapatır (sınama).

### Parçalama

Kabul ölçütü: 1 MB'ı aşan güncellemeler parçalanır. Sağlayıcıda hiçbir şifreli çerçeve 1 MiB'ı (`MAX_CHUNK` = 1 048 576 bayt) aşmaz. Daha büyük ileti `CHUNK` iletilerine bölünür (yük: ileti no, sıra, adet, toplam bayt — varuint — ve parça). Alıcı parçaları sıra dışı gelse de birleştirir.

| Sınır | Değer | Neden |
|---|---|---|
| Birleştirilen ileti | 128 MiB (`MAX_MESSAGE`) | Bellek tüketmeye karşı. Kendi sınırımız; gerçek büyük projelerin ilk eşitleme boyuyla **doğrulanmalı** |
| Tamponlanan toplam bayt (bütün eşler) | 256 MiB (`MAX_BUFFERED` = 2 × `MAX_MESSAGE`) | Eş kimliğini gönderen yazar; eş başına sınır tek başına belleği korumaz |
| Yarım iletisi olan eş | 16 (`MAX_CHUNK_PEERS`) | Eş kimliği döndürerek tampon çoğaltmaya karşı |
| Eş başına yarım ileti | 8 | Aşılınca en eskisi atılır |
| Yarım ileti zaman aşımı | 120 s | Kopan eşin parçaları birikmesin |

Tutarsız parça (adet ya da toplam değişti, iç içe parça, başka eş adına ileti) `CHUNK` koduyla reddedilir. Genel bayt ya da eş sınırı aşılırsa en eski yarım ileti(ler) atılır ve gelen parça da `CHUNK` koduyla reddedilir. Anahtarı bilen biri (K-C6'da zaten düzenleyici) böylece eşitlemeyi yavaşlatabilir ama alıcının belleğini tüketemez.

## Davet bağlantısı

Kabul ölçütü: anahtar yalnız URL'nin `#` parçasında taşınır, sorgu dizesine ve günlüğe yazılmaz.

```
https://…/index.html#vcollab=v%3D1%26r%3D<oda>%26k%3D<sır>%26t%3Dbc
```

- Tarayıcı `#` parçasını sunucuya göndermez (RFC 3986 §3.5). Parça HTTP günlüklerine ve `Referer` başlığına düşmez.
- `buildInviteUrl` tabandaki eski `#` parçasını atar. Sorgu dizesinde sır benzeri parametre (`vcollab`, `key`, `secret`, `k`, `roomkey`, `room_key`) varsa siler.
- `parseInvite` sırrı yalnız `#` parçasından okur. Sorgu dizesinde sır bulunursa kullanmaz ve `keyInQuery: true` döner. Arayüz bu durumda uyarmalıdır: bağlantı sunucu günlüğüne düşmüş olabilir, oda anahtarı yenilenmelidir.
- `stripInvite` daveti bağlantıdan siler. Arayüz daveti okuduktan sonra `history.replaceState` ile adres çubuğundan ve geçmişten silmek için kullanır.
- `t` aktarım türüdür: `bc` (aynı makine) ya da `lan`; `h` LAN aktarıcısının adresidir (4E).
- `h` güvenilmeyen bir bağlantıdan gelir. `validLanHost` yalnız yerel ağ adresini kabul eder: IPv4 10/8, 172.16/12, 192.168/16 (RFC 1918 §3) ve 169.254/16 (RFC 3927); köşeli ayraçlı IPv6 fc00::/7 (RFC 4193) ve fe80::/10 (RFC 4291 §2.5.6); `*.local` mDNS adı (RFC 6762). Port isteğe bağlı, 1–65535. Döngü adresi, genel IP, başka alan adı, şema, yol ve kullanıcı bilgisi reddedilir. `parseInvite` böyle bir daveti `valid: false` döner, `buildInviteUrl` hata verir.

### Günlük karartma

`safeLogger(logger, sırlar)` her argümanı `redact` işlevinden geçirir. Bilinen sırlar, URL'lerin `#` parçası, `vcollab=` değeri ve 43 karakterlik (32 baytlık base64url) her bağımsız dizgi `‹gizli›` olur. Davet değeri öneksiz ve yüzde kodlu günlüğe yazılırsa (`…%26k%3D<sır>%26…`, iki kez kodlanmışsa `%253D`) sırdan önceki karakter bir onaltılık hane olur; bu yüzden bir kaçış dizisinden hemen sonra gelen 43 karakterlik dizgi de ayrıca karartılır. Sağlayıcı yalnız bu sarmalayıcı üzerinden günlük yazar. Oda kimliği ve kanal konusu sır değildir.

## API

```js
import { generateRoomSecret, generateRoomId, deriveRoomKeys } from './collab/crypto.js';
import { buildInviteUrl, parseInvite } from './collab/protocol.js';
import { createSyncProvider } from './collab/transport.js';
import { createBroadcastTransport } from './collab/transport-bc.js';

const secret = generateRoomSecret(), room = generateRoomId();
const keys = await deriveRoomKeys(secret, room);
const link = buildInviteUrl(location.href, { room, secret });       // davet
const provider = createSyncProvider({ doc: ydoc, transport: createBroadcastTransport(keys), keys, logger: console, secrets: [secret] });
provider.on('synced', () => …);
provider.on('rejected', ({ code }) => …);
await provider.destroy();                                            // BYE + kanal kapanır
```

Aktarım arayüzü (`isTransport`): `send(bytes)`, `onMessage(cb) → kaldır`, `onStatus?(cb) → kaldır` (`open` | `closed` | `error`), `close()`, `kind`. Aktarım kendi gönderdiği çerçeveyi geri vermez ve yalnız opak baytları görür.

`createMemoryHub()` sınama ve benzetici (collab-sim-tests) içindir. `tap(cb)` telden geçen her çerçeveyi gösterir (dinleyici benzetimi), `inject(bytes)` dışarıdan çerçeve sokar (saldırgan benzetimi).

## Doğrulanmamış / sınırlar

- PBKDF2 tur sayısı (600 000) OWASP'ın güncel önerisiyle **doğrulanmalı**.
- Electron'da `app://` kökenli pencereler arasında BroadcastChannel teslimi elle denenmedi. Node 24'te testler geçer; tarayıcıda aynı kökenli sekmeler HTML standardına göre çalışmalıdır (**doğrulanmalı**).
- WebCrypto yalnız güvenli bağlamda vardır (HTTPS, `localhost`, Electron `app://`). Düz HTTP ile açılan web yapısında şifreli oturum açılamaz ve `NO_CRYPTO` hatası verilir.
- Anahtar döndürme, roller ve imzalı güncellemeler yoktur (Dalga 5, collab-permissions).
- `MAX_MESSAGE` (128 MiB), canlılık aralığı (15 s) ve eş zaman aşımı (90 s) kendi mühendislik değerlerimizdir; gerçek projelerle **doğrulanmalı**.
