# Gizlilik ve veri çıkış kapısı (egress-gate)

Dalga 4, 4A birimi: "Çizim verisi çıkış kapısı + açık rıza + Electron IPC kayıt düzeni"
(bkz. `docs/arastirma/2026-12-13-dalga-4-plani.md` §2.0 madde 4–5, §2.1, §3.1, §6 K-P1, K-P2, K-P4).

**İlke.** Çizimler ve proje verileri makinede kalır. Bir özellik veri göndermek isterse:

1. Hedef önceden kayıtlıdır (kimlik, ad, amaç, izinli kökenler).
2. Hedef başına açık rıza istenir. Rızanın varsayılanı **kapalı**dır.
3. Her gönderimden önce önizleme gösterilir: hedef, adres, yöntem, boyut, SHA-256 özeti, istek başlıkları ve içeriğin başı (uygulamanın kendi anahtarı yazılmaz, eklentinin başlıkları olduğu gibi gösterilir). Kullanıcı vazgeçebilir.
4. Her deneme yerel denetim kaydına yazılır. Kayıtta içerik tutulmaz.

Telemetri ve hata raporu gönderimi yoktur. Kapıdan geçmeyen ağ çağrısı (`fetch`, `WebSocket` …) kod incelemesinde reddedilir.

Hukuki dayanak: KVKK 6698 md. 4 (ölçülülük, amaçla sınırlılık), 5 (açık rıza), 7 (silme), 9 (yurt dışına aktarım), 10 (aydınlatma),
11 (ilgili kişinin hakları), 12 (veri güvenliği); GDPR md. 5(1)(c) (veri en aza indirme), 25 (tasarımda ve varsayılan olarak gizlilik).
Rıza ve aydınlatma metinleri geliştirici şablonudur ve hukukçu onayı bekler (§6 K-P3).

## Dosyalar

| Dosya | Görev |
|---|---|
| `src/privacy/egress.js` | Saf mantık (DOM yok): hedef kaydı, köken eşleme, CSP listesi, rıza deposu, kapı (`createEgressGate`), azaltma dönüşümleri (`redactDrawing`, `redactGltf`) |
| `src/privacy/auditlog.js` | Yerel denetim kaydı: satır biçimi, saklama süresi, budama, silme, CSV |
| `src/ext/privacy.js` | Arayüz: kapı örneği, rıza diyaloğu, gönderim önizlemesi, "Gizlilik" sekmesi, `GIZLILIK` komutu, masaüstü izin listesi eşitlemesi |
| `src/ext-api.js` (`Dalga 4: egress-gate` bloğu) | `registerEgressTarget`, `egressSend`, `setEgressGate`, `getEgressGate` |
| `electron/ipc/_hub.cjs` | Ad alanlı IPC kayıt düzeni (tek kanal `vc:call`, şema denetimi) |
| `electron/ipc/egress.cjs` | Ana süreç: izin listesi, `webRequest` süzgeci, ana süreçten istek, CSP sabiti |
| `electron/main.cjs` | Düzeni yükler; `webRequest` süzgecini kurar; `app://` HTML yanıtına CSP başlığı ekler |
| `electron/preload.cjs` | Dar köprü: `desktop.call(ns, yöntem, yük)`, `desktop.on(ns, olay, cb)` |
| `index.html` | CSP `connect-src` adlı listeye daraltıldı |
| `src/ext/pluginhost.js` | Eklenti ağ vekili (`net.fetch`) kapıdan geçer (tek çağrı) |
| `tests/egress.test.js`, `tests/ipc-hub.test.js` | Testler |

## Komut ve arayüz

| Komut | İşlev |
|---|---|
| `GIZLILIK` (`GİZLİLİK`, `PRIVACY`, `EGRESS`) | Gizlilik görünümü: çıkış hedefleri ve izin durumu, "İzni geri al", "Bütün izinleri geri al", denetim kaydı tablosu, saklama süresi (gün), "Denetim kaydını sil", "CSV olarak dışa aktar" |

Aynı görünüm sağ paneldeki **Gizlilik** sekmesinde de vardır. Menü: **Yardım → Gizlilik ve veri çıkışı…**.

**Rıza diyaloğu** bir hedef ilk kez veri göndermek istediğinde açılır. Diyalog hedefin adını, amacını, izinli adreslerini ve ilk gönderimin
boyutunu gösterir. Varsayılan düğme "İzin verme"dir. Proje kapsamlı hedeflerde (`scope: 'project'`) izin yalnız o proje için geçerlidir.

Rıza, verildiği andaki **köken kümesine** bağlıdır (kayıt `{at, origins}`). Hedefin kökenleri sonradan genişlerse (ör. eklenti güncellemesi
`manifest.network`'e yeni adres ekler) eski rıza yeni kökenleri kapsamaz: diyalog yeniden açılır ve yeni kökenler o zamana kadar masaüstü izin
listesine de girmez. Köken kümesi daralırsa rıza geçerli kalır. Gizlilik sekmesi böyle bir hedefi "Adresler değişti" diye gösterir.

**Önizleme** her gönderimde açılır, rıza verilmiş olsa da. Gövde UTF-8 ise ilk 4000 karakteri, değilse onaltılık dökümü gösterilir.
Varsayılan düğme "Vazgeç"tir. Rıza gerektirmeyen yerel hedeflerde (aşağıya bakın) önizleme gösterilmez.

Rıza ve denetim kaydı bu cihazda (`localStorage`: `voltcad.privacy.consent`, `voltcad.privacy.audit`) tutulur. Çizime yazılmaz.

## Geliştirici API'si (`src/ext-api.js`)

```js
import { registerEgressTarget, egressSend } from '../ext-api.js';

registerEgressTarget({
  id: 'llm:anthropic',                    // [a-z0-9:._@-], en çok 120
  label: 'Anthropic Claude',
  purpose: 'Yapay zekâ ajanına çizim özeti gönderme',
  origins: ['https://api.anthropic.com'],  // tam köken ya da https://*.alan.com (yalnız alt alanlar)
  scope: 'project',                        // 'global' (varsayılan) | 'project'
  // lan: true                             // ws:// / http:// özel ağ (RFC 1918) adresleri için
  // consent: 'none'                       // YALNIZ bütün kökenler loopback ise geçerli (ör. yerel Ollama)
});

const res = await egressSend({
  target: 'llm:anthropic', scope: projeUid,
  url: 'https://api.anthropic.com/v1/messages', method: 'POST',
  headers: { 'content-type': 'application/json' }, body: JSON.stringify(istek),
  summary: '12 nesnelik seçim, katman adları kaldırıldı',  // önizlemede gösterilir
  // redirect: 'follow' | 'error' | 'manual'
});
const json = await res.json();   // {ok, status, url, headers.get(), arrayBuffer(), text(), json()}
```

Sıra: hedef → köken denetimi → (web) CSP denetimi → rıza (yoksa diyalog) → önizleme → ağ → denetim kaydı.
Gövde ya da kimlik başlığı (`authorization`, `x-api-key` …) taşıyan istek yönlendirme izlemez: veri ve anahtar onaylanan kökenin dışına taşınmaz.
Rıza ya da önizleme onayı yoksa ağ katmanı **hiç çağrılmaz**. Arayüz yoksa (ör. birim testi, `ui` verilmemiş) kapı kapalı başarısız olur.

Hata kodları (`err.code`): `ORIGIN` (adres hedefin kökenlerinde değil), `NO_TARGET`, `BAD_TARGET`, `NO_CONSENT`, `CANCELLED`,
`CSP` (web sürümünde CSP dışı köken), `NET` (ağ hatası), `NO_GATE` (kapı kurulmamış).

### Köken desenleri (RFC 6454 köken üçlüsü)

| Desen | Eşleşir | Eşleşmez |
|---|---|---|
| `https://api.ornek.com` | `https://api.ornek.com/…`, `:443` | `:8443`, `http://…`, `kotu.api.ornek.com`, `api.ornek.com.kotu.net` |
| `https://*.ornek.com` | `a.ornek.com`, `a.b.ornek.com` | `ornek.com` (apeks), `kotuornek.com` |
| `http://127.0.0.1:11434` | yalnız o port | `localhost:11434` (ayrı köken) |
| `http://localhost:*` | yerel her port | — |
| `ws://192.168.1.5:8787` (`lan: true`) | o adres | `lan` olmadan reddedilir |

Reddedilen desenler: genel internete düz `http:` / `ws:`, `https://*.com` (tek etiketli joker), IP jokeri, loopback dışında port jokeri,
yol içeren desen, kullanıcı bilgisi içeren adres.

### Azaltma dönüşümleri (veri en aza indirme)

`redactDrawing(data, opts)` `.vcad` (`toNative`) biçimindeki veriyi kopyalayıp azaltır. Girdi değişmez.

| Seçenek | Etki |
|---|---|
| `selection` | Yalnız bu kimlikli (`uid` / `id` / `handle`) nesneler ve kullandıkları bloklar kalır. Paftalar düşer. |
| `stripLayerNames` | Katmanlar `L1, L2 …` olur (`0` kalır). Bloklar `B1, B2 …` olur (`*` ile başlayan sistem blokları kalır). |
| `stripText` | `TEXT`, `MTEXT`, `ATTRIB`, `ATTDEF`, `TABLE`, `MLEADER` … nesneleri ve diğer nesnelerdeki metin alanları silinir. Paftalar düşer. |
| `stripMeta` | Yalnız geometri anahtarları kalır (`docExt`, gruplar, kısıtlar, paftalar, belge `uid`'si düşer). Başlıkta yalnız birim / ölçü değişkenleri kalır. Yazar, kullanıcı, şirket, yorum, köprü alanları her düzeyde silinir. |
| `toOrigin` | Model uzayı noktaları sınır kutusunun sol alt köşesi (0, 0, 0) olacak biçimde kaydırılır. Göreli vektörler (`majorAxisEndPoint`, `normal`, `extrusionDirection` …) ve blok içerikleri kaydırılmaz. Coğrafi / kapsam başlık değişkenleri ve nokta değerli bütün başlık değişkenleri silinir. |

`toOrigin`, `stripText` ve `stripMeta` üçü de belge düzeyinde yalnız geometri anahtarlarını bırakır (`format`, `version`, `units`, `ltscale`,
`psltscale`, `header`, `layers`, `ltypes`, `textStyles`, `blocks`, `entities`). `ucs` (UCS orijini), `view` (görünüm merkezi), `constraints`,
`panels` / `panel`, `docExt` (eklenti verisi: devre, etiket adları), `layouts`, `groups`, `idMap` mutlak koordinat ya da serbest metin taşıdığı
için atılır. `stripText` ayrıca başlıktaki metin değerli değişkenleri (birim / ölçü değişkenleri dışında) ve katman açıklamalarını siler.

`redactGltf(gltf, opts)` glTF 2.0 JSON'unu azaltır. `stripLayerNames` / `stripText` bütün `name` alanlarını siler. `stripMeta` bütün `extras`
alanlarını ve `asset.copyright`'ı siler. `toOrigin`, her sahnenin köklerini, sahne sınır kutusunun min köşesini orijine taşıyan yeni bir kök düğümün
altına alır. Sınır kutusu `POSITION` erişimcilerinin `min` / `max` değerleri düğüm matrisleriyle dönüştürülerek bulunur.

`src/ext/privacy.js` `redactionControls(h, init)` sonraki birimlerin dışa aktarma / gönderim diyalogları için ortak onay kutularını verir.

## Denetim kaydı

Satır: `{at, target, origin, method, size, sha256, result, status?, reason?}`. `origin` yalnız şema + ana makine + porttur. Yol, sorgu, başlıklar ve
gövde **saklanmaz**. `result`: `sent` (gönderildi), `denied` (rıza yok), `cancelled` (önizlemede vazgeçildi), `blocked` (izin listesi / CSP / ana süreç
süzgeci), `error` (ağ hatası).

- Saklama süresi varsayılan **90 gün**dür (K-P4). 1–3650 gün arasında ayarlanır. Süresi dolan satırlar her ekleme ve okumada silinir.
  Süre kısaltılınca eski satırlar hemen silinir.
- "Denetim kaydını sil" bütün kaydı onayla siler (saklama ayarı korunur).
- En çok 5000 satır tutulur.
- "CSV olarak dışa aktar" kişinin kendi kaydını verir (KVKK md. 11).

<!-- geliştirici -->

## Electron IPC düzeni (`electron/ipc/`)

`electron/main.cjs` açılışta `electron/ipc/*.cjs` modüllerini yükler. Alt çizgiyle başlayan dosyalar (`_hub.cjs`) yüklenmez. Her modül şunu verir:

```js
// electron/ipc/ornek.cjs
module.exports = {
  ns: 'ornek',                                   // [a-z][a-z0-9-]{0,31}
  register(ipc, ctx) {                           // ctx: {app, net, dialog, shell, t, getWin(), userData()}
    ipc.handle('topla', {                        // yöntem adı [a-zA-Z][a-zA-Z0-9_]{0,47}
      type: 'object', required: ['a', 'b'],
      props: { a: { type: 'number' }, b: { type: 'number' } },
    }, async (yuk, olay) => yuk.a + yuk.b);
    ipc.emit('hazir', { surum: 1 });             // oluşturucuya olay
  },
};
```

Oluşturucu tarafı: `await window.desktop.call('ornek', 'topla', { a: 1, b: 2 })` ve `window.desktop.on('ornek', 'hazir', cb)`. `on` aboneliği bırakan işlev döndürür.

Ana süreç yalnız **kayıtlı** ad alanını ve yöntemi kabul eder. Yük, yöntemin şemasına uymalıdır. Kabul edilen şema türleri: `string` (`maxLength`, `enum`, `pattern`),
`number` / `integer` (`min`, `max`), `boolean`, `null`, `bytes` (`Uint8Array`), `array` (`items`, `maxItems`), `object` (`props`, `required`,
`additional`). Tür dizi olabilir (`['string', 'null']`). Bilinmeyen alan varsayılan olarak reddedilir. `__proto__` / `constructor` alanları her zaman reddedilir.
Yük boyutu varsayılan 1 MB'dir (`maxBytes` ile değişir). Gönderen çerçeve uygulamanın kendi sayfası (`app://local/`) olmalıdır.
Yanıt zarfı `{ok, value}` ya da `{ok: false, code, error}` biçimindedir. Köprü hatada `{name: 'IpcError', code, message}` düz nesnesiyle reddeder (contextBridge `Error` nesnesinin ek alanlarını taşımaz; `err.message` ve `err.code` kullanılabilir, `instanceof Error` yanlıştır).
Hata kodları: `SENDER`, `NO_NS`, `NO_METHOD`, `TOO_BIG`, `SCHEMA`, ya da işleyicinin kodu.

Mevcut düz kanallar (`open-file`, `save-file`, `lock-*`, `plugins-*`, `i18n:set`, `set-state` …) bu düzenden bağımsızdır ve değişmedi.
Sonraki birimler (ajan, anahtar kasası, MCP, mağaza, LAN aktarıcısı, yerel Blender) `main.cjs` / `preload.cjs`'e dokunmaz, yalnız yeni `electron/ipc/<ad>.cjs` ekler.

<!-- geliştirici -->

### `egress` ad alanı

| Yöntem | Yük | İşlev |
|---|---|---|
| `setAllow` | `{patterns: (desen \| {pattern, lan})[]}` | İzin listesini değiştirir (oluşturucu rıza / hedef değişince 50 ms gecikmeyle gönderir; her `fetch`'ten önce bekleyen gönderim hemen yapılır ve beklenir: `createAllowSync().flush()`) |
| `fetch` | `{url, method?, headers?, body?, target?, redirect?}` | İsteği ana süreçten (`net.request`) yapar: yalnız izin listesindeki kökene, çerezsiz (`useSessionCookies: false`, `credentials: 'omit'`), her yönlendirme `redirect` olayında ayrı denetlenerek; yanıt en çok 32 MB, süre 120 sn |
| `status` | `null` | `{patterns, blocked}` |
| olay `blocked` | `{origin, at}` | Süzgecin kestiği istek (aynı kökene 5 sn'de bir); denetim kaydına `blocked` olarak düşer |

**`webRequest` süzgeci.** `session.defaultSession.webRequest.onBeforeRequest` bütün istekleri görür. `http:`, `https:`, `ws:` ve `wss:` istekleri
yalnız izin listesindeki kökene gider. Liste, rızası verilmiş ya da rıza gerektirmeyen hedeflerin kökenlerinden oluşur. `app:`, `file:`, `data:`,
`blob:` ve `devtools:` gibi yerel şemalar etkilenmez.

Masaüstünde kapının ağ katmanı ana süreçtir. Böylece CSP listesinde olmayan, kullanıcının kendi tanımladığı kökenler de (ör. kendi render düğümü, kendi
OpenAI uyumlu sunucusu, eklenti manifestindeki adres) rızayla kullanılabilir.

<!-- /geliştirici -->

<!-- /geliştirici -->

<!-- geliştirici -->

## CSP (K-P2)

`connect-src` bugün şudur (`index.html` `<meta>` ve Electron `app://` başlığı aynı; `src/privacy/egress.js` `CSP_CONNECT`):

| Kaynak | Neden |
|---|---|
| `'self' data: blob:` | Uygulamanın kendi dosyaları |
| `http://127.0.0.1:* http://localhost:*` | Yerel sunucular (Ollama 11434, OpenAI uyumlu yerel sunucular). Veri makineden çıkmaz. IPv6 `[::1]` CSP kaynak sözdiziminde yazılamaz. |
| `ws:` | Electron LAN ortak çalışma (collab-lan-host). Web'de HTTPS sayfasından karışık içerik kuralıyla zaten engellenir. |
| `https://api.anthropic.com https://api.openai.com https://*.openai.azure.com` | Bulut LLM (varsayılan kapalı, rızayla) |
| `https://*.github.io https://raw.githubusercontent.com` | Eklenti mağazası kataloğu.<!-- geliştirici --> K-S1 kararı (katalog alan adı) verilince daraltılmalı.<!-- /geliştirici --> |

`form-action 'self'`: form gönderimiyle dış adrese veri çıkmaz (`connect-src` formları kapsamaz).

Chromium yazım denetimi sözlüğü (Google CDN) indirilmez: `spellcheck: false` + `setSpellCheckerEnabled(false)` (`electron/security.cjs`).

Önceki `https:` (her HTTPS kökeni) kaldırıldı. <!-- geliştirici -->Sonraki birimler CSP'ye dokunmaz, hedeflerini çalışma anında `registerEgressTarget` ile bildirir.
`tests/egress.test.js` üç kopyanın (meta, saf modül, Electron) aynı olduğunu denetler.<!-- /geliştirici -->

<!-- geliştirici -->

### Çıkış envanteri (daraltmadan önce, 2026-12-14)

`src/` ve `electron/` tarandı (`fetch(`, `WebSocket`, `XMLHttpRequest`, `sendBeacon`, `EventSource`).

| Çıkış | Durum |
|---|---|
| Eklenti ağ vekili (`src/ext/pluginhost.js`, `net.fetch`) | Kapıdan geçer. Hedef `plugin:<kimlik>`, kökenler manifestteki `network` listesi. İlk istekte rıza, her istekte önizleme. Masaüstünde ana süreçten gider. **Web sürümünde** CSP listesinde olmayan eklenti kökenleri artık kullanılamaz (açık hata: `CSP`). |
| `?file=https://…` ile uzaktan çizim açma (`src/main.js`) | İçeri veri alır, dışarı çizim göndermez. K-P2: **aynı köken ya da kullanıcı onayı**. Aynı köken `src/main.js`'in olağan yolundan açılır. Başka köken (CSP'de bulunan mağaza kökenleri `*.github.io`, `raw.githubusercontent.com` dahil) için `src/ext/privacy.js` parametreyi `main.js` okumadan adres çubuğundan kaldırır (`fileParamDecision`, `history.replaceState`; ext modülleri `main.js` gövdesinden önce yüklenir) ve onay ister. Onaylanırsa çizim çerezsiz, yönlendirensiz (`referrerPolicy: 'no-referrer'`) indirilip açılır ve kayda `sent` (HTTP durumuyla) düşer; reddedilirse `denied`; köken CSP'de yoksa `blocked` (`csp`). Masaüstünde (`app://`) bu yol kullanılmaz; kullanılırsa istek `webRequest` süzgecinde kesilir. |
| `src/dwgwriter.worker.js` WASM yüklemesi | Aynı köken (`'self'`) |
| `electron/main.cjs` `app://` işleyicisi (`net.fetch(file://…)`) | Yerel dosya; ağ değil |
| Dış bağlantılar (`shell.openExternal`, `<a target=_blank>`) | Gezinme; `connect-src` kapsamında değil, veri göndermez |

<!-- /geliştirici -->

<!-- /geliştirici -->

## Sınırlar ve doğrulanmamışlar

- **Web sürümünde** CSP listesi dışındaki kökenlere (eklenti manifestindeki adresler, kendi barındırılan sunucular) erişilemez. Bu bilinçli bir daraltmadır. Masaüstü sürümünde çalışır.
- Ana süreç isteği `net.request` ile yapılır, çünkü Electron 45'te `net.fetch` `redirect: 'manual'` ile yönlendirmede yanıt döndürmek yerine "Redirect was cancelled" hatası verir (Windows'ta denendi). Ana süreç `fetch` yöntemi izin listesini kendisi de denetler.
- Windows'ta Electron 45 ile yalnız loopback (127.0.0.1) test sunucusuna karşı denendi: ad alanı / şema retleri, `webRequest` kesmesi ve denetim kaydı, POST gövdesi, çerezsiz istek, izinli / izinsiz yönlendirme. Gerçek internet uç noktalarına karşı denenmedi.
- macOS ve Linux paketlerinde, gerçek ağda ve gerçek eklentilerle elle denenmedi.
- Rıza ve aydınlatma metinleri hukukçu onayı bekler. Bu belge hukuki görüş değildir.
- Denetim kaydı `localStorage`'dadır. Tarayıcı verisi silinince kayıt da silinir.
