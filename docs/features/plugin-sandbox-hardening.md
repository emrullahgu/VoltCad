# Eklenti korumalı alanı sertleştirmesi ve manifest v2

Dalga 4D birimi `plugin-sandbox-hardening` (plan: `docs/arastirma/2026-12-13-dalga-4-plani.md` §2.4, kabul §3.6).
Dalga 2'deki eklenti barındırıcısının (`docs/features/pluginhost.md`) üstüne kurulur. iframe paneller ve QuickJS bu
birimin kapsamında değildir (Dalga 5).

Kullanıcı ne kazanır:

- Takılan eklenti uygulamayı sessizce meşgul etmez. Yanıt vermeyen eklenti uyarıyla durdurulur.
- Her eklentinin hangi adrese ne zaman istek gönderdiği bu bilgisayarda kaydedilir ve görülebilir.
- Bir eklentinin ağ erişimi izni geri almadan tek düğmeyle kapatılabilir.
- Çizimi değiştiren eklenti için "her seferinde sor" seçilebilir. Her değişiklikten önce özet gösterilir.
- Yeni (v2) manifestlerde yayımcı izin gerekçesini ve veri işleme bilgisini (KVKK md. 10) yazmak zorundadır. Bu bilgi
  izin onayında gösterilir.

| Dosya | Görev |
|---|---|
| `src/plugin/sandbox-policy.js` | Saf mantık (DOM yok): nabız bekçisi, manifest v2 alanları, "her seferinde sor" kararları, ağ günlüğü, ağ ilkesi |
| `src/plugin-host.js` | Manifest v2 doğrulaması (`validateManifest`), protokolde `ping` / `pong`, kanalda "her seferinde sor" kapısı, yanıt bekleyen çağrı sınırı, ağ denemesi bildirimi |
| `src/ext/pluginhost.js` | Bekçiyi her Worker'a bağlar, ağ günlüğünü tutar, izin onayında gerekçe ve aydınlatmayı gösterir, `PLUGINNETLOG` |
| `src/review/mode.js` | `pluginnetlog` inceleme modunda izinli (bilgi penceresi) |
| `tests/plugin-sandbox.test.js` | Kabul testleri (vm içinde birimin kendi sahte Worker yardımcısı) |

## Komut

| Komut (Türkçe kısa adlar) | İşlev |
|---|---|
| `PLUGINNETLOG` (`EKLENTIAG`, `EKLENTIAGGUNLUGU`) | Eklenti ağ günlüğü: zaman, eklenti, yöntem, adres (köken + yol), gövde boyutu, sonuç; eklenti başına sayılar; günlüğü temizle |

Eklenti yöneticisinde (`PLUGINS`) ağ izni isteyen her eklentinin satırında iki düğme daha vardır:
"Ağ: sor / Ağ: kapalı" (eklenti başına ağ ilkesi) ve "Ağ günlüğü" (yalnız o eklentinin kayıtları).
İnceleme modunda `PLUGINNETLOG` çalışır. Belgeyi değiştirmez ve ağa veri göndermez. `PLUGINS` yine yasaktır.

## Nabız (heartbeat)

Uygulama çalışan her eklentiyi düzenli aralıkla yoklar. Sonsuz döngüye giren ya da takılan eklenti yanıt veremez; 15 saniye yanıt
vermezse (açılışta 30 saniye) durdurulur, komutları ve panelleri kaldırılır, durumu "yanıt vermiyor" olur ve uyarı gösterilir. Neden, eklentinin günlüğüne yazılır; verdiğiniz izinler
silinmez. Eklentiyi yöneticideki ▶ ya da "Yenile" ile yeniden başlatabilirsiniz. Arka plandaki sekmede çalışan eklenti haksız yere durdurulmaz.

<!-- geliştirici -->
Uygulama her eklentiye düzenli aralıkla `{t:'ping', n}` iletisi yollar. `n` 128 bitlik rastgele bir sayıdır.
Worker'daki önyükleyici aynı sayıyla `{t:'pong', n}` döner. Önyükleyiciyi uygulama ürettiği için eski (v1)
eklentiler de nabzı yanıtlar, eklenti yazarının bir şey yapması gerekmez.

| Değer | Süre | Anlamı |
|---|---|---|
| `intervalMs` | 5 s | Denetim ve ping aralığı |
| `timeoutMs` | 15 s | Yanıtlanmamış ping'in en uzun bekleme süresi |
| `graceMs` | 30 s | Başlangıçta ilk ping için tanınan süre (büyük kodun ayrıştırılması, üst düzey kod) |

Bu süreler kendi değerlerimizdir, bir standarttan gelmez. Karar "son ping'den bu yana geçen süre"ye göre verilir.
Arka plandaki sekmede ana iş parçacığının zamanlayıcıları seyrekleşse de sağlıklı eklenti haksız yere durdurulmaz.
Chromium'un arka plan sekmesinde zamanlayıcıyı dakikada bire kadar seyrelttiği bilgisi **doğrulanmalı**.

Yanıt yalnız son ping'in sayısıyla kabul edilir. Senkron döngüde takılan eklenti gelen iletiyi okuyamaz. Bu yüzden
doğru sayıyı bilemez. Rastgele `pong` göndermek bekçiyi kandırmaz.

Süre dolunca Worker sonlandırılır (`terminate`) ve eklentinin komutları ile panelleri kaldırılır. Durum
"yanıt vermiyor" olur ve kullanıcıya uyarı gösterilir. Eklentinin günlüğüne neden yazılır. Onay kaydı silinmez.
Kullanıcı yöneticideki ▶ ya da "Yenile" ile eklentiyi yeniden başlatabilir. Güvenlik ayarı değiştiğinde nabzı kesilen
eklenti kendiliğinden yeniden başlatılmaz.
<!-- /geliştirici -->

## "Her seferinde sor"

İzin onayında `modify-drawing` (çizimi değiştirme) izninin altında "Her seferinde sor" kutusu vardır. İşaretliyken eklentinin her değişikliği
uygulanmadan önce sorulur: kaç nesnenin ekleneceği, değişeceği ve silineceği, hangi katman, değişken ve blokların değişeceği yazılır.
- Düğmeler: "Reddet" (varsayılan), "Uygula", "Bu oturumda sorma". Reddedilen değişiklik çizime hiç uygulanmaz.
- "Bu oturumda sorma" yalnız o çalışma için geçerlidir; eklenti yeniden başlayınca yine sorulur.
- Soru açıkken gelen ikinci değişiklik reddedilir. Bir reddin ardından 10 saniye boyunca aynı istek sorulmadan reddedilir.
- Seçim bu cihazda tutulur, çizime yazılmaz.
- Dosya izninde dosyayı her zaman siz seçersiniz; ağ izninde her gönderim önizlemeyle sorulur, "her zaman izin ver" yoktur.
- Eklenti hem çizimi okuma hem ağ iznine sahipse her ağ önizlemesinde "gönderilen içerik çizim verisi içerebilir" uyarısı çıkar.

<!-- geliştirici -->
İzin onayında `modify-drawing` izninin altında "Her seferinde sor" kutusu vardır. Seçilirse izin verilir ama
eklentinin her değişiklik çağrısından önce (`applyOps`, `entmod`, `setvar`) kullanıcıya sorulur:

- `applyOps` için çizimin kopyasında `dryRun` yapılır ve "eklenecek / değişecek / silinecek" nesne sayıları gösterilir.
  Katman, sistem değişkeni ya da blok değişiyorsa adları (ilk 5, kısaltılmış) ve çizim sırası değişikliği de yazılır;
  hiçbir şey değişmiyorsa "belgede değişiklik yok" denir. Belge bu sırada değişmez.
- Bağımsız değişkenler sorudan önce denetlenir: dizi olmayan ya da `LIMITS.opsPerCall` sınırını aşan `applyOps`,
  uid'siz `entmod`, adsız `setvar` soru açılmadan `EINVAL` alır.
- Eklentinin kendi `dryRun` çağrısı (`applyOps(ops, {dryRun: true})`, `entmod(uid, d, {dryRun: true})`) belgeyi
  değiştirmediği için sorulmaz.
- Düğmeler: "Reddet" (varsayılan), "Uygula", "Bu oturumda sorma".
- Reddedilen çağrı eklentiye `EPERM` hatasıyla döner ve belge değişmez.
- "Bu oturumda sorma" yalnız o çalışma için geçerlidir. Eklenti yeniden başlayınca yine sorulur.
- Aynı anda tek soru açılır. Soru açıkken gelen ikinci değişiklik `EBUSY` alır.
- Reddin ardından aynı izin `LIMITS.askDenyCooldownMs` (10 s) boyunca sorulmadan `EPERM` ile reddedilir. Ret
  işleyicisinde yeniden deneyen eklenti böylece arka arkaya diyalog açamaz.
- Arayüz yoksa (DOM'suz ortam) soru sorulamaz ve çağrı reddedilir.

Seçim onay kaydına (`voltcad.plugins` → `ask`) yazılır. Bu kayıt bu cihazda tutulur, çizime yazılmaz.

Diğer izinlerde ayrı bir "sor" kutusu yoktur:

- `files`: her dosya işleminde zaten sorulur ve dosyayı kullanıcı seçer.
- `network`: her istek çıkış kapısının (`docs/features/privacy.md`) önizlemesinden geçer. Önizleme her gönderimde
  sorulur; "her zaman izin ver" kipi yoktur. Bu yüzden ağ isteği her zaman "her seferinde sor" kipindedir.

**Okuma + ağ birleşimi (plan §6 K-S4).** Kullanıcı bu konuda karar vermedi. Bu birimde "her seferinde sor" yolu
uygulandı. `read-drawing` ve `network` izinleri birlikte verilmiş eklentinin her ağ önizlemesine şu uyarı eklenir:
"bu eklenti çizimi okuma iznine de sahip; gönderilen içerik çizim verisi içerebilir". Yasaklama ya da insan
incelemesi zorunluluğu mağaza tarafının (store-catalog-ci, "insan incelemesi zorunlu" etiketi) işidir.
Kullanıcı başka bir kural seçerse burada değiştirilir.
<!-- /geliştirici -->

## Ağ günlüğü ve ağ ilkesi

Eklentinin her ağ isteği sırayla denetlenir: izin verilmiş ve adresi paketinde bildirilmiş mi, yöneticide o eklenti için "Ağ: kapalı"
seçilmiş mi, siz gönderimi onayladınız mı. Engellenen denemeler de günlüğe yazılır.
- Sonuçlar: gönderildi, rıza yok, önizlemede vazgeçildi, engellendi, hata.
- En çok 500 kayıt tutulur; 90 günden eski kayıt silinir. Günlüğü istediğiniz an tümüyle ya da eklenti başına temizleyebilirsiniz.
- Saklanan: zaman, eklenti, yöntem, adres (sorgu kısmı olmadan, en çok 200 karakter), gövde boyutu, sonuç ve neden.
- Saklanmayan (KVKK md. 4 ölçülülük): istek içeriği, başlıklar, anahtarlar ve adresin sorgu kısmı.

<!-- geliştirici -->
Her eklenti ağ isteği şu sırayla geçer:

1. **Kanal denetimi** (`createHostChannel`): izin verilmemişse ya da adres manifestte yoksa istek reddedilir.
   Deneme günlüğe "engellendi" olarak yazılır (neden: `permission`, `undeclared` ya da `request`).
2. **Eklenti başına ilke**: yöneticide "Ağ: kapalı" seçildiyse istek kapıya hiç gitmez (neden: `policy`). Varsayılan
   "sor"dur. "Her zaman izin ver" kipi bilerek yoktur.
3. **Çıkış kapısı** (`egressSend`): hedef başına rıza, her istekte önizleme, yerel denetim kaydı. Önizlemede manifest
   v2'deki köken amacı (yoksa `privacy.purpose`) "Yayımcının beyanı: …" etiketiyle ve gerekirse okuma + ağ uyarısı
   gösterilir. Kapının rıza diyaloğundaki "Amaç" satırı uygulamanın sabit metnidir; yayımcı metni oraya yazılmaz,
   böylece yayımcı uygulamanın kendi beyanını taklit edemez.
4. **Sonuç günlüğe yazılır**: `sent` (HTTP durumu ile), `denied` (rıza yok), `cancelled` (önizlemede vazgeçildi),
   `blocked` (köken, CSP, kapı yok), `error`.

Günlük bu cihazın yerel deposunda (`localStorage` → `voltcad.plugins.netlog`) tutulur. En çok 500 kayıt saklanır.
90 günden eski kayıt düşer, bu süre denetim kaydının varsayılanıyla aynıdır. Kullanıcı günlüğü istediği an
temizleyebilir (tümü ya da eklenti başına).

KVKK md. 4 ölçülülük ilkesi gereği şunlar **saklanmaz**: istek gövdesi, başlıklar (anahtarlar dâhil), adresin sorgu
kısmı (`?…`) ve parçası (`#…`). Saklananlar şunlardır: zaman, eklenti kimliği, yöntem, köken, yol (en çok 200 karakter),
gövde boyutu, HTTP durumu, sonuç ve kısa neden. Neden dile bağlı olmayan bir koddur (`SP.NETLOG_REASONS`) ve
PLUGINNETLOG penceresinde etkin dile çevrilir; yalnız `error` sonucunun nedeni ağ katmanının serbest metnidir.

Bu günlük çıkış kapısının denetim kaydından ayrıdır. Denetim kaydı kapıdan geçen her gönderimi (hedef, boyut, SHA-256)
tutar. Ağ günlüğü kapıya ulaşmadan engellenen eklenti denemelerini de gösterir.
<!-- /geliştirici -->

## Manifest v2

Ağ izni isteyen yeni eklenti paketleri, bağlandıkları her adresin amacını ve KVKK md. 10 aydınlatma bilgisini (veri sorumlusu, amaç,
aktarılan taraf; isteğe bağlı saklama süresi ve iletişim) bildirmek zorundadır. İzin onayında bu bilgi "yayımcının beyanı" başlığıyla
gösterilir; VoltCAD doğruluğunu denetlemez. Bu bilgiyi bildirmeyen eski paketlerde kırmızı bir not çıkar.

<!-- geliştirici -->
`manifestVersion` yoksa manifest 1 sayılır ve eski kurallar aynen geçerlidir. `apiVersion` değişmedi: hâlâ yalnız
`1` (getApi() v1). Manifest sürümü ile API sürümü ayrı şeylerdir. Mağaza kataloğundaki `apiVersion` eşleşmesi
(`src/store/catalog.js`) etkilenmez.

```json
{
  "id": "tr.ornek.fiyat", "name": "Fiyat", "version": "1.0.0", "apiVersion": 1,
  "manifestVersion": 2,
  "permissions": ["read-drawing", "modify-drawing", "network"],
  "permissionReasons": {
    "modify-drawing": "Hesaplanan kesiti kabloya yazar",
    "network": "Üretici kataloğundan fiyat çeker"
  },
  "network": [{ "origin": "https://katalog.ornek.com", "purpose": "Fiyat sorgusu" }],
  "privacy": {
    "controller": "Örnek Ltd.",
    "purpose": "Fiyat sorgusu",
    "recipients": "katalog.ornek.com",
    "retention": "30 gün",
    "contact": "https://ornek.com/kvkk"
  }
}
```

| Alan | Kural (v2) |
|---|---|
| `manifestVersion` | `1` ya da `2`; başka değer hata |
| `permissionReasons` | `{izin: gerekçe}`, gerekçe 1–300 karakter, denetim / yön karakteri yok. `modify-drawing` ve `network` istenirse zorunlu. İstenmeyen izne yazılan gerekçe uyarıyla yok sayılır. |
| `network` | Öğe `{origin, purpose}` olmalı; `purpose` (1–200, denetim / yön karakteri yok) zorunlu; geçersiz ya da uzun metin kırpılmaz, hata verir (v1'de uyarı ve amaç boş sayılır). Dizgi öğe v2'de amaçsız sayılır ve hata verir. Köken kuralları aynıdır (yalnız `https://alan[:port]`). |
| `privacy` | KVKK 6698 md. 10 aydınlatma yükümlülüğünün başlıkları: `controller` (veri sorumlusu, ≤ 100), `purpose` (amaç, ≤ 500), `recipients` (aktarılan taraf, ≤ 300) zorunlu; `retention` (≤ 200) ve `contact` (≤ 200) isteğe bağlı. `network` izni istenirse zorunlu. Bilinmeyen alt alan uyarıdır. |

v1 manifestte `permissionReasons` ya da `privacy` varsa uyarı verilir ve alanlar yok sayılır. `network` dizgi dizisi
olarak kalır. Nesne biçimi v1'de de okunur, ama amaç zorunlu değildir.

Normalleştirilmiş manifestte (`validateManifest().manifest`) şu alanlar eklenir: `manifestVersion`, `networkPurposes`
(`[{origin, purpose}]`), `permissionReasons` ve `privacy` (`null` olabilir). `network` her iki sürümde de köken
dizgileri dizisidir. Mevcut kod ve katalog karşılaştırması (`checkManifestAgainstEntry`) bu yüzden değişmeden çalışır.

İmza iletisi ve paket özeti ham manifestten hesaplanır (`signingPayload`). v2 alanları imzaya girer. Bu birim mevcut
onay kayıtlarını ve imzaları geçersiz kılmaz.

İzin onayında gerekçe her iznin altında "Yayımcının gerekçesi" olarak gösterilir. `privacy` ayrı bir kutuda
"yayımcının beyanı" başlığıyla gösterilir ve VoltCAD tarafından denetlenmediği belirtilir. Ağ isteyip `privacy`
bildirmeyen (v1) eklentide kırmızı bir not çıkar.
<!-- /geliştirici -->

<!-- geliştirici -->

## Protokol ekleri (sürüm 1 içinde, geriye uyumlu)

- uygulama → eklenti: `{vc:1, t:'ping', n}`
- eklenti → uygulama: `{vc:1, t:'pong', n}`. `n` en çok 64 karakterlik dizgidir, değilse ileti reddedilir.
- Yanıt bekleyen çağrı sınırı (`LIMITS.pendingCalls` = 64): sınırı aşan çağrı `EBUSY` alır. Bekleyen diyaloglar, ağ
  istekleri ve depo işlemleri böylece sınırsız birikmez.
- `createHostChannel` yeni seçenekleri: `ask`, `confirm`, `onPong`, `onNetAttempt`. Yeni yöntemler: `ping(nonce)`,
  `allowSession(izin)`. Seçenekler verilmezse eski davranış aynen sürer.

<!-- /geliştirici -->

<!-- geliştirici -->

## Electron ve CSP

Bu birim `electron/main.cjs`, `electron/preload.cjs` ve `index.html` CSP'sine dokunmaz. Eklenti kodu oluşturucudaki
Worker'da çalışır. Pencere ayarları ürünleşme güvenlik düzeltmeleriyle zaten şöyledir: `contextIsolation: true`,
`nodeIntegration: false`, `sandbox: true`. Eklenti IPC'leri (`plugins-*`) ana süreçteki gönderen denetiminden geçer
(`electron/main.cjs` `sec.guardIpc`; ad alanlı kanallarda ipc hub `isTrustedSender`). Eklenti ağ isteği masaüstünde ana süreçten ve çıkış kapısının izin listesiyle gider
(Electron Security Checklist: bağlam yalıtımı, korumalı alan, IPC gönderen doğrulaması).

<!-- /geliştirici -->

## Sınırlar (bilerek)

- Eklentinin işlemci ve bellek kullanımı sınırlanamaz. Yanıt vermeye devam edip çok iş yapan eklentiyi yöneticideki "Durdur" ile kesin.
- Yayımcının verdiği gerekçe ve aydınlatma bilgisinin doğruluğunu VoltCAD denetleyemez.
- "Bu oturumda sorma" kalıcı değildir. Hiç sorulmasın isterseniz izin onayında kutunun işaretini kaldırın.
- Sonsuz döngülü eklentiyle gerçek tarayıcıda uçtan uca deneme yapılmadı.

<!-- geliştirici -->
- Worker'da gerçek CPU ve bellek kotası yoktur, tarayıcı böyle bir API sunmaz. Nabız yalnız yanıt veremeyen eklentiyi
  yakalar. Arada yanıt verip yine de çok iş yapan eklentiyi durdurmaz, bunun için yöneticide "Durdur" düğmesi vardır.
- Yapısal kopya (structured clone) maliyeti boyut denetiminden önce tarayıcıda oluşur (Dalga 2 notu, değişmedi).
- `privacy` ve `permissionReasons` yayımcının beyanıdır. Doğruluğunu VoltCAD denetleyemez. İnsan incelemesi mağaza
  tarafının işidir (plan §6 K-S2).
- "Bu oturumda sorma" kalıcı değildir. Kalıcı "her zaman uygula" isteyen kullanıcı izin onayında kutuyu kaldırır.
- Gerçek Worker ile nabız davranışı birim testinde vm üzerinden sınandı. Gerçek Chromium'da sonsuz döngülü eklentiyle
  uçtan uca deneme yapılmadı (**doğrulanmalı**).
<!-- /geliştirici -->

## Testler

`tests/plugin-sandbox.test.js`. Sahte Worker birimin kendi yardımcısıdır: `vm` bağlamında, iletiler zaman aşımıyla
teslim edilir ve senkron sonsuz döngüye giren "işçi" meşgul sayılır. `tests/pluginhost-protocol.test.js` değişmedi.

- Nabız: doğru ya da yanlış nonce, zaman aşımı, başlangıç payı, seyrek zamanlayıcı, sonsuz döngüde uçtan uca durdurma,
  uyarı ve durum.
- "Her seferinde sor": ret (`EPERM`), onay, "bu oturumda sorma", eşzamanlı soru (`EBUSY`), onaylayıcı yokken ret,
  eklenti tarafında hata, ret sonrası bekleme, geçersiz çağrının sorulmaması, `dryRun` çağrısının sorulmaması,
  özet metni (sayılar, katman / değişken / blok adları, sıra).
- Ağ günlüğü: sorgu dizgisinin saklanmaması, sınır, saklama süresi, temizleme, kanal denemeleri, kapı sonuçları,
  "ağ kapalı" ilkesi.
- Manifest v2: geçerli ve geçersiz örnekler. apiVersion 1 uyumu: v1 manifestler, örnek eklenti ve paket özeti.
